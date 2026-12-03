import { randomBytes } from "node:crypto";
import { ADMIN_PATHS, AdminClient } from "@tshop/shared";
import { parseCommandArgs, parsePositiveIntegerValue } from "../args";
import type {
  CliContext,
  LoopbackCallbackResult,
  LoopbackServerHandle,
} from "../args";
import {
  DEFAULT_LOCAL_ADMIN_URL,
  deleteCredentials,
  loadCredentials,
  normalizeBaseUrl,
  saveCredentials,
} from "../config";
import { printResult } from "../output";

const DEFAULT_LOGIN_TIMEOUT_SECONDS = 300;
const STATE_RANDOM_BYTES = 24;
const CALLBACK_PATH = "/callback";

const LOGIN_SUCCESS_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>tShop CLI login complete</title></head>
<body style="font-family:system-ui,sans-serif;padding:32px;max-width:520px;margin:0 auto;">
  <h1>tShop CLI login complete</h1>
  <p>You can close this browser tab and return to your terminal.</p>
</body>
</html>`;

export function buildLoopbackLoginUrl(
  targetUrl: string,
  redirectUri: string,
  state: string,
): string {
  const loginUrl = new URL(
    `${normalizeBaseUrl(targetUrl)}${ADMIN_PATHS.AUTH_CLI}`,
  );
  loginUrl.searchParams.set("state", state);
  loginUrl.searchParams.set("redirect_uri", redirectUri);
  return loginUrl.toString();
}

export async function exchangeAndSaveCliAuthCode(options: {
  targetUrl: string;
  code: string;
  state: string;
  configDir: string;
  fetchFn?: typeof fetch;
}): Promise<{
  url: string;
  actor: string;
  tokenId: string;
  expiresAt: string;
  credentialsPath: string;
}> {
  const normalizedUrl = normalizeBaseUrl(options.targetUrl);
  const client = new AdminClient({
    baseUrl: normalizedUrl,
    token: null,
    fetchFn: options.fetchFn,
  });
  const exchanged = await client.exchangeAuthCode({
    code: options.code,
    state: options.state,
  });

  const credentialsPath = await saveCredentials(options.configDir, {
    url: normalizedUrl,
    token: exchanged.token,
    actor: exchanged.actor,
    expiresAt: exchanged.expiresAt,
  });

  return {
    url: normalizedUrl,
    actor: exchanged.actor,
    tokenId: exchanged.tokenId,
    expiresAt: exchanged.expiresAt,
    credentialsPath,
  };
}

export async function handleLogin(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    "no-open": { type: "boolean" },
    timeout: { type: "string" },
  });

  const stored = await loadCredentials(ctx.configDir);
  const targetUrl = normalizeBaseUrl(
    ctx.globalOpts.url?.trim() ||
      ctx.env.TSHOP_URL?.trim() ||
      stored?.url ||
      DEFAULT_LOCAL_ADMIN_URL,
  );

  const explicitToken =
    ctx.globalOpts.token?.trim() || ctx.env.TSHOP_TOKEN?.trim();
  if (explicitToken) {
    const client = await ctx.getClient({
      url: targetUrl,
      token: explicitToken,
    });
    const whoami = await client.whoami();
    const expiresAt = whoami.expiresAt ?? "";
    const credentialsPath = await saveCredentials(ctx.configDir, {
      url: targetUrl,
      token: explicitToken,
      actor: whoami.actor,
      expiresAt,
    });
    printResult(
      ctx.output,
      {
        url: targetUrl,
        actor: whoami.actor,
        authKind: whoami.authKind,
        expiresAt: whoami.expiresAt,
        credentialsPath,
      },
      (res) =>
        `Logged in to ${res.url} as ${res.actor} (${res.authKind}). Credentials saved to ${res.credentialsPath}.`,
    );
    return;
  }

  const timeoutSeconds = parsed.strings.timeout
    ? parsePositiveIntegerValue(parsed.strings.timeout, "--timeout")
    : DEFAULT_LOGIN_TIMEOUT_SECONDS;

  const state = randomBytes(STATE_RANDOM_BYTES).toString("hex");
  const server = ctx.serveLoopback
    ? await ctx.serveLoopback(state)
    : startBunLoopbackServer(state);

  try {
    const redirectUri = `http://127.0.0.1:${server.port}${CALLBACK_PATH}`;
    const loginUrlText = buildLoopbackLoginUrl(targetUrl, redirectUri, state);

    const promptWriter = ctx.output.json
      ? ctx.output.stderr
      : ctx.output.stdout;
    promptWriter(`Open this URL to sign in to tShop Admin:\n  ${loginUrlText}`);

    if (!parsed.booleans["no-open"]) {
      try {
        await ctx.openBrowser(loginUrlText);
      } catch {
        ctx.output.stderr(
          "Could not automatically open a browser; open the URL above manually.",
        );
      }
    }

    const callback = await server.waitForCallback(timeoutSeconds * 1000);
    if (callback.error) {
      throw new Error(`Authentication failed: ${callback.error}`);
    }
    if (callback.state !== state) {
      throw new Error(
        "Authentication callback state mismatch; login aborted for safety.",
      );
    }
    if (!callback.code) {
      throw new Error("Authentication callback did not include an auth code.");
    }

    const saved = await exchangeAndSaveCliAuthCode({
      targetUrl,
      code: callback.code,
      state,
      configDir: ctx.configDir,
      fetchFn: ctx.fetchFn,
    });

    printResult(
      ctx.output,
      saved,
      (res) =>
        `Logged in to ${res.url} as ${res.actor} (expires ${res.expiresAt}). Credentials saved to ${res.credentialsPath}.`,
    );
  } finally {
    server.stop();
  }
}

export async function handleLogout(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  parseCommandArgs(argv, {});
  const connection = await ctx.getConnection();
  let remoteRevoked = false;
  let revokedTokenId: string | null = null;

  if (connection.token) {
    try {
      const client = await ctx.getClient();
      const response = await client.logout();
      remoteRevoked = response.ok;
      revokedTokenId = response.revokedTokenId;
    } catch {
      // Best-effort revocation; local credentials are always removed.
    }
  }

  const removedLocal = await deleteCredentials(ctx.configDir, connection.url);

  printResult(
    ctx.output,
    {
      url: connection.url,
      remoteRevoked,
      revokedTokenId,
      removedLocal,
    },
    (res) => {
      if (!res.removedLocal && !res.remoteRevoked) {
        return "Not logged in.";
      }
      const status = res.remoteRevoked
        ? "token revoked on server and local credentials removed"
        : "local credentials removed";
      return `Logged out from ${res.url} (${status}).`;
    },
  );
}

export async function handleWhoami(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  parseCommandArgs(argv, {});
  const connection = await ctx.getConnection();
  const client = await ctx.getClient();
  const identity = await client.whoami();

  printResult(
    ctx.output,
    {
      url: connection.url,
      authSource: connection.authSource,
      ...identity,
    },
    (res) => {
      const lines = [
        `URL:       ${res.url}`,
        `Actor:     ${res.actor}`,
        `Auth kind: ${res.authKind} (via ${res.authSource})`,
        `Expires:   ${res.expiresAt ?? "n/a"}`,
      ];
      if (res.jobId) {
        lines.push(`Job ID:    ${res.jobId}`);
      }
      return lines;
    },
  );
}

function startBunLoopbackServer(expectedState: string): LoopbackServerHandle {
  let resolveCallback: ((result: LoopbackCallbackResult) => void) | null = null;
  let settled = false;

  const callbackPromise = new Promise<LoopbackCallbackResult>((resolve) => {
    resolveCallback = resolve;
  });

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request: Request): Response {
      const url = new URL(request.url);
      if (url.pathname !== CALLBACK_PATH) {
        return new Response("Not Found", { status: 404 });
      }

      const code = url.searchParams.get("code") ?? undefined;
      const state = url.searchParams.get("state") ?? undefined;
      const error = url.searchParams.get("error") ?? undefined;

      if (!settled && resolveCallback) {
        settled = true;
        resolveCallback({ code, state, error });
      }

      if (error || state !== expectedState || !code) {
        return new Response(
          "<h1>tShop CLI login failed</h1><p>Return to your terminal for details.</p>",
          {
            status: 400,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          },
        );
      }

      return new Response(LOGIN_SUCCESS_HTML, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  });

  const port = server.port;
  if (port === undefined) {
    void server.stop(true);
    throw new Error("Failed to bind ephemeral loopback port for CLI login.");
  }

  return {
    port,
    waitForCallback(timeoutMs: number): Promise<LoopbackCallbackResult> {
      return new Promise<LoopbackCallbackResult>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for browser login callback.`,
            ),
          );
        }, timeoutMs);

        callbackPromise.then(
          (result) => {
            clearTimeout(timer);
            resolve(result);
          },
          (error: unknown) => {
            clearTimeout(timer);
            reject(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
    },
    stop(): void {
      void server.stop(true);
    },
  };
}
