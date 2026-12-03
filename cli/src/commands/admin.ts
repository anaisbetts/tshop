import { DEFAULT_ADMIN_PORT, startAdminBffServer } from "../admin/server";
import { parseCommandArgs, parsePositiveIntegerValue } from "../args";
import type { CliContext } from "../args";
import { DEFAULT_LOCAL_ADMIN_URL, normalizeBaseUrl } from "../config";
import type { GlobalCliOptions } from "../config";

export function resolveAdminTargetUrl(
  globalOpts: Pick<GlobalCliOptions, "url">,
  env: Record<string, string | undefined>,
): string {
  const explicitRawUrl = globalOpts.url?.trim() || env.TSHOP_URL?.trim();
  return normalizeBaseUrl(explicitRawUrl || DEFAULT_LOCAL_ADMIN_URL);
}

export async function handleAdmin(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    port: { type: "string" },
    "no-open": { type: "boolean" },
    "key-file": { type: "string" },
    "key-id": { type: "string" },
    "op-vault": { type: "string" },
    "op-account": { type: "string" },
  });

  const port = parsed.strings.port
    ? parsePositiveIntegerValue(parsed.strings.port, "--port")
    : DEFAULT_ADMIN_PORT;

  const targetUrl = resolveAdminTargetUrl(ctx.globalOpts, ctx.env);
  const explicitToken =
    ctx.globalOpts.token?.trim() || ctx.env.TSHOP_TOKEN?.trim() || null;

  const handle = startAdminBffServer({
    targetUrl,
    port,
    configDir: ctx.configDir,
    cwd: ctx.cwd,
    env: ctx.env,
    explicitToken,
    keyFile: parsed.strings["key-file"]?.trim(),
    keyId: parsed.strings["key-id"]?.trim(),
    opVault: parsed.strings["op-vault"]?.trim(),
    opAccount: parsed.strings["op-account"]?.trim(),
    fetchFn: ctx.fetchFn,
    runCommand: ctx.runCommand,
    now: ctx.now,
  });

  const envLabel = handle.environment.toUpperCase();
  ctx.output.stdout(
    `tShop Local Admin Console [${envLabel}] running at ${handle.url}`,
  );
  ctx.output.stdout(`Target Worker: ${handle.targetUrl}`);
  ctx.output.stdout("Press Ctrl+C to stop.");

  if (!parsed.booleans["no-open"]) {
    try {
      await ctx.openBrowser(handle.url);
    } catch {
      ctx.output.stderr(
        `Could not automatically open a browser; open ${handle.url} manually.`,
      );
    }
  }

  await new Promise<void>((resolve) => {
    const shutdown = (): void => {
      process.off("SIGINT", shutdown);
      process.off("SIGTERM", shutdown);
      handle.stop();
      resolve();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}
