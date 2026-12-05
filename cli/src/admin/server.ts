import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { AdminApiError, AdminClient } from "@tshop/shared";
import type {
  AddCertRequest,
  AssetKind,
  CreateReleaseRequest,
  CreateReleaseVariantInput,
  JsonObject,
  Localized,
} from "@tshop/shared";
import { discoverAndroidBuildTools } from "../apk/tools";
import type { AndroidBuildTools } from "../apk/tools";
import { downloadUrlToTempFile, uploadApkFile } from "../apk/upload";
import { inspectApkFile, validateReleaseApks } from "../apk/validate";
import type { ApkCandidateInput } from "../apk/validate";
import {
  coerceLocalizedArrayValue,
  coerceLocalizedValue,
  isUnknownJsonObject,
} from "../args";
import type { CommandRunner } from "../args";
import { processArtwork } from "../art/process";
import {
  buildLoopbackLoginUrl,
  exchangeAndSaveCliAuthCode,
} from "../commands/auth";
import { preflightCatalog, runPublishWorkflow } from "../commands/publish";
import type { PublishTarget } from "../commands/publish";
import {
  deleteCredentials,
  isLoopbackUrl,
  loadCredentials,
  normalizeBaseUrl,
} from "../config";
import { AdminTaskRunner } from "./tasks";

export const DEFAULT_ADMIN_PORT = 4321;

const LOCAL_TOKEN_HEADER = "x-tshop-local-token";
const MAX_ARTWORK_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const LOGIN_STATE_TTL_MS = 10 * 60 * 1000;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const MIME_BY_EXT = new Map<string, string>([
  [".html", "text/html; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".mjs", "application/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".ico", "image/x-icon"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".map", "application/json; charset=utf-8"],
]);

export type TargetEnvironment = "dev" | "staging" | "prod";

export interface BuildToolsStatus {
  ok: boolean;
  major: number | null;
  aapt2Path: string | null;
  apksignerPath: string | null;
  error: string | null;
}

export interface LocalSessionInfo {
  targetUrl: string;
  environment: TargetEnvironment;
  authenticated: boolean;
  actor: string | null;
  authKind: string | null;
  expiresAt: string | null;
  localSessionToken: string;
  buildTools: BuildToolsStatus;
  hasKeyFileOverride: boolean;
}

export interface AdminBffServerOptions {
  targetUrl: string;
  port?: number;
  configDir: string;
  cwd: string;
  env: Record<string, string | undefined>;
  staticDir?: string;
  explicitToken?: string | null;
  keyFile?: string;
  keyId?: string;
  opVault?: string;
  opAccount?: string;
  fetchFn?: typeof fetch;
  runCommand: CommandRunner;
  now?: () => Date;
}

export interface AdminBffServerHandle {
  port: number;
  url: string;
  targetUrl: string;
  environment: TargetEnvironment;
  localSessionToken: string;
  stop: () => void;
}

interface PendingLoginState {
  state: string;
  createdAtMs: number;
}

interface RehostVariantSpec {
  apkUrl?: string;
  fileField?: string;
  upstreamUrl: string;
  label?: Localized | null;
  note?: Localized | null;
}

interface RehostReleaseBody {
  variants: Array<RehostVariantSpec>;
  changelog?: Localized<Array<string>> | null;
  variantsAreUserChoice?: boolean;
  versionName?: string;
  releasedAt?: string;
  promote?: boolean;
  overrideQuarantine?: boolean;
  allowAddCert?: boolean;
  certLabel?: string;
  reason?: string;
}

interface ClientReleaseAddBody {
  apkUrl?: string;
  upstreamUrl: string;
  minSupportedVersionCode: number;
  changelog?: Localized<Array<string>>;
  releasedAt?: string;
  setCurrent?: boolean;
}

interface PublishRunBody {
  target?: PublishTarget;
  pagesProject?: string;
  backup?: boolean;
  allowEntryDrop?: boolean;
  allowDevKey?: boolean;
  op?: boolean;
  opRef?: string;
  opItem?: string;
  opVault?: string;
  opAccount?: string;
}

interface FormFileLike {
  name?: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export function startAdminBffServer(
  options: AdminBffServerOptions,
): AdminBffServerHandle {
  const targetUrl = normalizeBaseUrl(options.targetUrl);
  const environment = classifyTargetEnvironment(targetUrl);
  const localSessionToken = randomBytes(32).toString("hex");
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => new Date());
  const staticDir = resolve(
    options.staticDir ?? join(import.meta.dir, "..", "..", "dist-admin"),
  );
  const tasks = new AdminTaskRunner();
  const pendingLogins = new Map<string, PendingLoginState>();
  let cachedBuildTools: BuildToolsStatus | null = null;
  let boundPort = options.port ?? DEFAULT_ADMIN_PORT;

  const getBuildToolsStatus = async (
    refresh = false,
  ): Promise<BuildToolsStatus> => {
    if (!refresh && cachedBuildTools !== null) {
      return cachedBuildTools;
    }
    try {
      const tools = await discoverAndroidBuildTools(
        options.env,
        options.runCommand,
      );
      cachedBuildTools = {
        ok: true,
        major: tools.buildToolsMajor,
        aapt2Path: tools.aapt2Path,
        apksignerPath: tools.apksignerPath,
        error: null,
      };
    } catch (error) {
      cachedBuildTools = {
        ok: false,
        major: null,
        aapt2Path: null,
        apksignerPath: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return cachedBuildTools;
  };

  const resolveActiveToken = async (): Promise<string | null> => {
    if (options.explicitToken && options.explicitToken.trim().length > 0) {
      return options.explicitToken.trim();
    }
    const stored = await loadCredentials(options.configDir, targetUrl);
    return stored?.token ?? null;
  };

  const createClient = async (): Promise<AdminClient> => {
    const token = await resolveActiveToken();
    return new AdminClient({
      baseUrl: targetUrl,
      token,
      fetchFn,
    });
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? DEFAULT_ADMIN_PORT,
    async fetch(request: Request): Promise<Response> {
      const hostCheck = validateLoopbackHost(request, boundPort);
      if (hostCheck !== null) {
        return hostCheck;
      }

      const url = new URL(request.url);
      const path = url.pathname;

      try {
        if (path === "/callback" && request.method === "GET") {
          return await handleAuthCallback(
            url,
            targetUrl,
            options.configDir,
            pendingLogins,
            fetchFn,
            now,
          );
        }

        if (path.startsWith("/local-api/")) {
          const securityError = validateLocalApiRequest(
            request,
            boundPort,
            localSessionToken,
          );
          if (securityError !== null) {
            return securityError;
          }

          return await handleLocalApiRoute({
            request,
            url,
            path,
            port: boundPort,
            targetUrl,
            environment,
            localSessionToken,
            options,
            fetchFn,
            now,
            tasks,
            pendingLogins,
            getBuildToolsStatus,
            resolveActiveToken,
            createClient,
          });
        }

        return await serveStaticSpa(staticDir, path, localSessionToken);
      } catch (error) {
        return errorToJsonResponse(error);
      }
    },
  });

  if (server.port === undefined) {
    void server.stop(true);
    throw new Error("Failed to bind local admin BFF loopback server.");
  }
  boundPort = server.port;

  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    targetUrl,
    environment,
    localSessionToken,
    stop(): void {
      void server.stop(true);
    },
  };
}

export function classifyTargetEnvironment(url: string): TargetEnvironment {
  if (isLoopbackUrl(url)) {
    return "dev";
  }
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (
      hostname.includes("staging") ||
      hostname.includes("stage") ||
      hostname.includes("dev.")
    ) {
      return "staging";
    }
  } catch {
    // Fall through to prod.
  }
  return "prod";
}

async function handleLocalApiRoute(ctx: {
  request: Request;
  url: URL;
  path: string;
  port: number;
  targetUrl: string;
  environment: TargetEnvironment;
  localSessionToken: string;
  options: AdminBffServerOptions;
  fetchFn: typeof fetch;
  now: () => Date;
  tasks: AdminTaskRunner;
  pendingLogins: Map<string, PendingLoginState>;
  getBuildToolsStatus: (refresh?: boolean) => Promise<BuildToolsStatus>;
  resolveActiveToken: () => Promise<string | null>;
  createClient: () => Promise<AdminClient>;
}): Promise<Response> {
  const { request, url, path } = ctx;
  const method = request.method.toUpperCase();

  if (path === "/local-api/session" && method === "GET") {
    const refreshTools = url.searchParams.get("refresh") === "1";
    const buildTools = await ctx.getBuildToolsStatus(refreshTools);
    const token = await ctx.resolveActiveToken();
    let authenticated = false;
    let actor: string | null = null;
    let authKind: string | null = null;
    let expiresAt: string | null = null;

    if (token !== null || isLoopbackUrl(ctx.targetUrl)) {
      try {
        const client = await ctx.createClient();
        const whoami = await client.whoami();
        authenticated = true;
        actor = whoami.actor;
        authKind = whoami.authKind;
        expiresAt = whoami.expiresAt;
      } catch {
        authenticated = false;
      }
    }

    const payload: LocalSessionInfo = {
      targetUrl: ctx.targetUrl,
      environment: ctx.environment,
      authenticated,
      actor,
      authKind,
      expiresAt,
      localSessionToken: ctx.localSessionToken,
      buildTools,
      hasKeyFileOverride: Boolean(ctx.options.keyFile),
    };
    return jsonResponse(payload);
  }

  if (path === "/local-api/auth/login" && method === "POST") {
    prunePendingLogins(ctx.pendingLogins, ctx.now().getTime());
    const state = randomBytes(24).toString("hex");
    ctx.pendingLogins.set(state, {
      state,
      createdAtMs: ctx.now().getTime(),
    });
    const redirectUri = `http://127.0.0.1:${ctx.port}/callback`;
    const loginUrl = buildLoopbackLoginUrl(ctx.targetUrl, redirectUri, state);
    return jsonResponse({ loginUrl, state });
  }

  if (path === "/local-api/auth/logout" && method === "POST") {
    const token = await ctx.resolveActiveToken();
    let remoteRevoked = false;
    if (token) {
      try {
        const client = await ctx.createClient();
        const res = await client.logout();
        remoteRevoked = res.ok;
      } catch {
        // Best-effort remote revocation.
      }
    }
    const removedLocal = await deleteCredentials(
      ctx.options.configDir,
      ctx.targetUrl,
    );
    return jsonResponse({ ok: true, remoteRevoked, removedLocal });
  }

  if (path.startsWith("/local-api/art/") && method === "GET") {
    const filename = decodeURIComponent(path.slice("/local-api/art/".length));
    if (
      filename.length === 0 ||
      filename.includes("/") ||
      filename.includes("..")
    ) {
      return jsonResponse(
        { error: "bad_request", message: "Invalid artwork filename." },
        400,
      );
    }
    const client = await ctx.createClient();
    const upstream = await client.downloadArtResponse(filename);
    const bytes = await upstream.arrayBuffer();
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") ?? "image/webp",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  if (path.startsWith("/local-api/proxy/")) {
    return await handleRemoteProxy(
      request,
      url,
      path,
      ctx.targetUrl,
      ctx.resolveActiveToken,
      ctx.fetchFn,
    );
  }

  const assetProcessMatch =
    /^\/local-api\/apps\/([^/]+)\/assets\/process$/.exec(path);
  if (assetProcessMatch && method === "POST") {
    const packageName = decodeURIComponent(assetProcessMatch[1]);
    return await handleLocalAssetProcess(
      request,
      packageName,
      await ctx.createClient(),
      ctx.fetchFn,
    );
  }

  if (path === "/local-api/apk/inspect" && method === "POST") {
    return await handleLocalApkInspect(request, ctx);
  }

  const rehostMatch = /^\/local-api\/apps\/([^/]+)\/releases\/rehost$/.exec(
    path,
  );
  if (rehostMatch && method === "POST") {
    const packageName = decodeURIComponent(rehostMatch[1]);
    return await handleStartRehostReleaseTask(request, packageName, ctx);
  }

  if (path === "/local-api/client-releases/add" && method === "POST") {
    return await handleStartClientReleaseTask(request, ctx);
  }

  if (path === "/local-api/publish/preflight" && method === "GET") {
    const allowEntryDrop = url.searchParams.get("allowEntryDrop") === "1";
    const client = await ctx.createClient();
    const result = await preflightCatalog(client, {
      allowEntryDrop,
      now: ctx.now,
    });
    return jsonResponse(result);
  }

  if (path === "/local-api/publish/run" && method === "POST") {
    const bodyObj = await readOptionalJsonObject(request);
    const body = parsePublishRunBody(bodyObj);
    const client = await ctx.createClient();
    const loopback = isLoopbackUrl(ctx.targetUrl);
    const task = ctx.tasks.startTask(
      "catalog_publish",
      `Publish catalog (${ctx.environment.toUpperCase()})`,
      async (emit): Promise<JsonObject> => {
        const result = await runPublishWorkflow({
          client,
          targetUrl: ctx.targetUrl,
          target: body.target,
          pagesProject: body.pagesProject,
          keyId: ctx.options.keyId,
          keyFile: ctx.options.keyFile,
          op: body.op ?? (!loopback && !ctx.options.keyFile),
          opRef: body.opRef,
          opItem: body.opItem,
          opVault: body.opVault ?? ctx.options.opVault,
          opAccount: body.opAccount ?? ctx.options.opAccount,
          allowEntryDrop: body.allowEntryDrop ?? false,
          allowDevKey: body.allowDevKey ?? false,
          includeBackup: body.backup ?? true,
          trigger: "admin",
          cwd: ctx.options.cwd,
          env: ctx.options.env,
          runCommand: ctx.options.runCommand,
          now: ctx.now,
          onProgress: (ev) => {
            emit.progress(ev.step, ev.message, { data: ev.detail });
          },
        });
        return {
          target: result.target,
          keyId: result.keyId,
          generatedAt: result.generatedAt,
          entryCount: result.entryCount,
          catalogSha256: result.catalogSha256,
          catalogSize: result.catalogSize,
          pagesDeploymentId: result.pagesDeploymentId,
          uploadedR2Keys: result.uploadedR2Keys,
          backupKeys: result.backupKeys,
          publishHistoryId: result.receipt?.publishHistory.id ?? null,
          alertsCreated: result.receipt?.alertsCreated ?? 0,
        };
      },
    );
    return jsonResponse({ taskId: task.id, task }, 202);
  }

  if (path === "/local-api/tasks" && method === "GET") {
    return jsonResponse({ tasks: ctx.tasks.listTasks() });
  }

  const taskEventsMatch = /^\/local-api\/tasks\/([^/]+)\/events$/.exec(path);
  if (taskEventsMatch && method === "GET") {
    const taskId = decodeURIComponent(taskEventsMatch[1]);
    return ctx.tasks.createSseResponse(taskId);
  }

  const taskGetMatch = /^\/local-api\/tasks\/([^/]+)$/.exec(path);
  if (taskGetMatch && method === "GET") {
    const taskId = decodeURIComponent(taskGetMatch[1]);
    const task = ctx.tasks.getTask(taskId);
    if (!task) {
      return jsonResponse(
        { error: "not_found", message: `Task "${taskId}" not found.` },
        404,
      );
    }
    return jsonResponse({ task });
  }

  return jsonResponse(
    {
      error: "not_found",
      message: `Unknown local API route: ${method} ${path}`,
    },
    404,
  );
}

async function handleAuthCallback(
  url: URL,
  targetUrl: string,
  configDir: string,
  pendingLogins: Map<string, PendingLoginState>,
  fetchFn: typeof fetch,
  now: () => Date,
): Promise<Response> {
  prunePendingLogins(pendingLogins, now().getTime());
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errorParam = url.searchParams.get("error");

  if (errorParam) {
    return htmlResponse(
      `<h1>Sign-in failed</h1><p>${escapeHtml(errorParam)}</p><p><a href="/">Return to tShop Admin</a></p>`,
      400,
    );
  }
  if (!state || !pendingLogins.has(state)) {
    return htmlResponse(
      `<h1>Invalid or expired login state</h1><p>Start sign-in again from tShop Admin.</p><p><a href="/">Return to tShop Admin</a></p>`,
      400,
    );
  }
  pendingLogins.delete(state);

  if (!code) {
    return htmlResponse(
      `<h1>Missing auth code</h1><p><a href="/">Return to tShop Admin</a></p>`,
      400,
    );
  }

  try {
    await exchangeAndSaveCliAuthCode({
      targetUrl,
      code,
      state,
      configDir,
      fetchFn,
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return htmlResponse(
      `<h1>Sign-in exchange failed</h1><p>${escapeHtml(message)}</p><p><a href="/">Return to tShop Admin</a></p>`,
      500,
    );
  }
}

async function handleRemoteProxy(
  request: Request,
  url: URL,
  path: string,
  targetUrl: string,
  resolveActiveToken: () => Promise<string | null>,
  fetchFn: typeof fetch,
): Promise<Response> {
  const rest = path.slice("/local-api/proxy/".length);
  if (rest.includes("..")) {
    return jsonResponse(
      { error: "bad_request", message: "Invalid proxy path." },
      400,
    );
  }

  const remotePath = rest.startsWith("api/")
    ? `/${rest}`
    : rest.startsWith("auth/")
      ? `/api/${rest}`
      : `/api/admin/${rest}`;
  const remoteUrl = new URL(`${targetUrl}${remotePath}`);
  remoteUrl.search = url.search;

  const headers = new Headers();
  const accept = request.headers.get("Accept");
  if (accept) {
    headers.set("Accept", accept);
  }
  const contentType = request.headers.get("Content-Type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }
  const token = await resolveActiveToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer() : undefined;

  const upstream = await fetchFn(remoteUrl.toString(), {
    method,
    headers,
    body,
  });

  const responseHeaders = new Headers();
  const upstreamType = upstream.headers.get("Content-Type");
  if (upstreamType) {
    responseHeaders.set("Content-Type", upstreamType);
  }
  responseHeaders.set("Cache-Control", "private, no-store");

  return new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: responseHeaders,
  });
}

async function handleLocalAssetProcess(
  request: Request,
  packageName: string,
  client: AdminClient,
  fetchFn: typeof fetch,
): Promise<Response> {
  const contentType = request.headers.get("Content-Type") ?? "";
  let kind: AssetKind;
  let sourceUrl: string;
  let rightsBasis: string;
  let sortOrder: number | undefined;
  let rawBytes: Uint8Array;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    kind = parseAssetKind(String(form.get("kind") ?? ""));
    sourceUrl = requireNonEmptyString(
      String(form.get("sourceUrl") ?? ""),
      "sourceUrl",
    );
    rightsBasis = requireNonEmptyString(
      String(form.get("rightsBasis") ?? ""),
      "rightsBasis",
    );
    const sortOrderRaw = form.get("sortOrder");
    if (
      typeof sortOrderRaw === "string" &&
      sortOrderRaw.trim().length > 0 &&
      /^-?\d+$/.test(sortOrderRaw.trim())
    ) {
      sortOrder = Number.parseInt(sortOrderRaw.trim(), 10);
    }
    const file = form.get("file");
    if (!isFormFile(file)) {
      return jsonResponse(
        { error: "bad_request", message: 'Missing "file" in multipart form.' },
        400,
      );
    }
    rawBytes = new Uint8Array(await file.arrayBuffer());
  } else {
    const body = await readJsonObject(request);
    kind = parseAssetKind(readStringField(body, "kind") ?? "");
    const sourceImageUrl = requireNonEmptyString(
      readStringField(body, "sourceImageUrl") ?? "",
      "sourceImageUrl",
    );
    sourceUrl = requireNonEmptyString(
      readStringField(body, "sourceUrl") ?? sourceImageUrl,
      "sourceUrl",
    );
    rightsBasis = requireNonEmptyString(
      readStringField(body, "rightsBasis") ?? "",
      "rightsBasis",
    );
    const orderNum = readNumberField(body, "sortOrder");
    if (orderNum !== undefined && Number.isInteger(orderNum)) {
      sortOrder = orderNum;
    }

    const downloaded = await downloadUrlToTempFile(sourceImageUrl, {
      fetchFn,
      maxBytes: MAX_ARTWORK_DOWNLOAD_BYTES,
      prefix: "tshop-art-",
    });
    try {
      rawBytes = new Uint8Array(await readFile(downloaded.filePath));
    } finally {
      await downloaded.cleanup();
    }
  }

  const processed = await processArtwork(rawBytes, kind);
  await client.uploadAssetBytes(
    processed.rawR2Key,
    processed.rawBytes,
    processed.rawContentType,
  );
  await client.uploadAssetBytes(
    processed.webpR2Key,
    processed.webpBytes,
    "image/webp",
  );
  if (processed.thumbBytes && processed.thumbR2Key) {
    await client.uploadAssetBytes(
      processed.thumbR2Key,
      processed.thumbBytes,
      "image/webp",
    );
  }

  const created = await client.createAsset(packageName, {
    kind,
    sortOrder,
    rawR2Key: processed.rawR2Key,
    webpSha256: processed.webpSha256,
    thumbWebpSha256: processed.thumbWebpSha256,
    width: processed.width,
    height: processed.height,
    sourceUrl,
    rightsBasis,
  });

  return jsonResponse(
    {
      asset: created.asset,
      processed: {
        sourceWidth: processed.sourceWidth,
        sourceHeight: processed.sourceHeight,
        sourceFormat: processed.sourceFormat,
        width: processed.width,
        height: processed.height,
        rawR2Key: processed.rawR2Key,
        webpR2Key: processed.webpR2Key,
        thumbR2Key: processed.thumbR2Key,
      },
    },
    201,
  );
}

async function handleLocalApkInspect(
  request: Request,
  ctx: {
    options: AdminBffServerOptions;
    fetchFn: typeof fetch;
    createClient: () => Promise<AdminClient>;
  },
): Promise<Response> {
  const contentType = request.headers.get("Content-Type") ?? "";
  let packageName: string | null;
  let apkPath: string;
  let cleanup: () => Promise<void>;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const pkgVal = form.get("packageName");
    packageName =
      typeof pkgVal === "string" && pkgVal.trim().length > 0
        ? pkgVal.trim()
        : null;
    const file = form.get("file");
    if (!isFormFile(file)) {
      return jsonResponse(
        { error: "bad_request", message: 'Missing "file" in multipart form.' },
        400,
      );
    }
    const saved = await saveUploadedFileToTemp(file, "tshop-inspect-");
    apkPath = saved.filePath;
    cleanup = saved.cleanup;
  } else {
    const body = await readJsonObject(request);
    const apkUrl = requireNonEmptyString(
      readStringField(body, "apkUrl") ?? "",
      "apkUrl",
    );
    packageName = readStringField(body, "packageName")?.trim() || null;
    const downloaded = await downloadUrlToTempFile(apkUrl, {
      fetchFn: ctx.fetchFn,
      prefix: "tshop-inspect-",
      extension: ".apk",
    });
    apkPath = downloaded.filePath;
    cleanup = downloaded.cleanup;
  }

  try {
    const tools = await discoverAndroidBuildTools(
      ctx.options.env,
      ctx.options.runCommand,
    );
    const inspected = await inspectApkFile(
      apkPath,
      tools,
      ctx.options.runCommand,
    );

    let validation: {
      outcome: string;
      hardFailures: Array<string>;
      quarantineReasons: Array<string>;
      untrustedCertFingerprints: Array<string>;
      gates: unknown;
    } | null = null;

    if (packageName) {
      const client = await ctx.createClient();
      const appDetail = await client.getApp(packageName);
      const approvedRelease =
        appDetail.app.approvedReleaseId === null
          ? null
          : (appDetail.releases.find(
              (rel) => rel.id === appDetail.app.approvedReleaseId,
            ) ?? null);
      const report = await validateReleaseApks({
        packageName,
        candidates: [
          {
            filePath: apkPath,
            upstreamUrl: "https://inspect.local/preview.apk",
            label: null,
            note: null,
          },
        ],
        activeCerts: appDetail.certs,
        approvedRelease,
        variantsAreUserChoice: false,
        allowAddCert: false,
        changelog: null,
        tools,
        runCommand: ctx.options.runCommand,
      });
      validation = {
        outcome: report.outcome,
        hardFailures: report.hardFailures,
        quarantineReasons: report.quarantineReasons,
        untrustedCertFingerprints: report.untrustedCertFingerprints,
        gates: report.gates,
      };
    }

    return jsonResponse({
      sizeBytes: inspected.sizeBytes,
      sha256: inspected.sha256,
      packageName: inspected.badging.packageName,
      versionCode: inspected.badging.versionCode,
      versionName: inspected.badging.versionName,
      minSdk: inspected.badging.minSdk,
      targetSdk: inspected.badging.targetSdk,
      abis: inspected.abis,
      permissions: inspected.permissions,
      manifest: inspected.manifest,
      signature: {
        verified: inspected.signature.verified,
        schemes: inspected.signature.schemes,
        certFingerprints: inspected.signature.certFingerprints,
      },
      signingBlock: inspected.signingBlock,
      elfAlignment: inspected.elfAlignment,
      buildToolsMajor: tools.buildToolsMajor,
      validation,
    });
  } finally {
    await cleanup();
  }
}

async function handleStartRehostReleaseTask(
  request: Request,
  packageName: string,
  ctx: {
    options: AdminBffServerOptions;
    fetchFn: typeof fetch;
    now: () => Date;
    tasks: AdminTaskRunner;
    createClient: () => Promise<AdminClient>;
  },
): Promise<Response> {
  const contentType = request.headers.get("Content-Type") ?? "";
  let spec: RehostReleaseBody;
  const uploadedFiles = new Map<
    string,
    { filePath: string; cleanup: () => Promise<void> }
  >();

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const manifestRaw = form.get("manifest");
      if (typeof manifestRaw !== "string") {
        return jsonResponse(
          {
            error: "bad_request",
            message: 'Missing JSON "manifest" field in multipart upload.',
          },
          400,
        );
      }
      spec = parseRehostReleaseBody(parseJsonObjectFromText(manifestRaw));
      for (const [key, value] of form.entries()) {
        if (isFormFile(value)) {
          uploadedFiles.set(
            key,
            await saveUploadedFileToTemp(value, "tshop-rehost-"),
          );
        }
      }
    } else {
      spec = parseRehostReleaseBody(await readJsonObject(request));
    }
  } catch (error) {
    await cleanupAll(uploadedFiles.values());
    throw error;
  }

  if (spec.variants.length === 0) {
    await cleanupAll(uploadedFiles.values());
    return jsonResponse(
      {
        error: "bad_request",
        message: "Provide at least one APK variant to rehost.",
      },
      400,
    );
  }

  const client = await ctx.createClient();
  const task = ctx.tasks.startTask(
    "release_rehost",
    `Rehost APK release for ${packageName}`,
    async (emit): Promise<JsonObject> => {
      const tempCleanups: Array<() => Promise<void>> = [
        ...uploadedFiles.values(),
      ].map((item) => item.cleanup);

      try {
        emit.progress(
          "tools",
          "Checking Android build-tools (aapt2 + apksigner)…",
          {
            progress: 5,
          },
        );
        const tools: AndroidBuildTools = await discoverAndroidBuildTools(
          ctx.options.env,
          ctx.options.runCommand,
        );

        const candidates: Array<ApkCandidateInput> = [];
        for (let idx = 0; idx < spec.variants.length; idx++) {
          const item = spec.variants[idx];
          const uploadedMatch =
            (item.fileField ? uploadedFiles.get(item.fileField) : undefined) ??
            uploadedFiles.get(`file_${idx}`) ??
            (idx === 0 ? uploadedFiles.get("file") : undefined);

          let filePath: string;
          if (uploadedMatch) {
            filePath = uploadedMatch.filePath;
          } else if (item.apkUrl) {
            emit.progress(
              "download",
              `Downloading APK ${idx + 1}/${spec.variants.length} from ${item.apkUrl}…`,
              { progress: 10 },
            );
            const downloaded = await downloadUrlToTempFile(item.apkUrl, {
              fetchFn: ctx.fetchFn,
              prefix: "tshop-rehost-",
              extension: ".apk",
              onProgress: (bytes, total) => {
                const pct =
                  total && total > 0
                    ? Math.min(35, 10 + Math.round((bytes / total) * 25))
                    : 20;
                emit.progress(
                  "download",
                  `Downloading APK ${idx + 1}/${spec.variants.length} (${formatMb(bytes)}${total ? ` / ${formatMb(total)}` : ""})…`,
                  { progress: pct },
                );
              },
            });
            tempCleanups.push(downloaded.cleanup);
            filePath = downloaded.filePath;
          } else {
            throw new Error(
              `Variant #${idx + 1} is missing both an uploaded file and apkUrl.`,
            );
          }

          candidates.push({
            filePath,
            upstreamUrl: requireNonEmptyString(
              item.upstreamUrl || item.apkUrl || "",
              "upstreamUrl",
            ),
            label: item.label ?? null,
            note: item.note ?? null,
          });
        }

        emit.progress("validate", "Running 11-gate APK validation pipeline…", {
          progress: 40,
        });
        const appDetail = await client.getApp(packageName);
        const approvedRelease =
          appDetail.app.approvedReleaseId === null
            ? null
            : (appDetail.releases.find(
                (rel) => rel.id === appDetail.app.approvedReleaseId,
              ) ?? null);

        const validation = await validateReleaseApks({
          packageName,
          candidates,
          activeCerts: appDetail.certs,
          approvedRelease,
          variantsAreUserChoice: Boolean(spec.variantsAreUserChoice),
          allowAddCert: Boolean(spec.allowAddCert),
          changelog: spec.changelog ?? null,
          tools,
          runCommand: ctx.options.runCommand,
        });

        if (validation.outcome === "noop") {
          return {
            noop: true,
            packageName,
            versionCode: validation.versionCode,
            versionName: validation.versionName,
          };
        }

        if (validation.outcome === "reject") {
          throw new Error(
            `APK validation rejected release: ${validation.hardFailures.join("; ")}`,
          );
        }

        const shouldUploadApks =
          validation.outcome === "pass" || Boolean(spec.overrideQuarantine);
        if (shouldUploadApks) {
          for (let i = 0; i < validation.variants.length; i++) {
            const variant = validation.variants[i];
            emit.progress(
              "upload",
              `Uploading APK ${i + 1}/${validation.variants.length} (${formatMb(variant.sizeBytes)}) to R2…`,
              { progress: 55 },
            );
            await uploadApkFile(
              client,
              variant.filePath,
              variant.sha256,
              variant.sizeBytes,
              {
                onProgress: (prog) => {
                  const pct =
                    55 +
                    Math.round((prog.bytesUploaded / prog.totalBytes) * 35);
                  emit.progress(
                    "upload",
                    prog.multipart
                      ? `Uploading part ${prog.partNumber}/${prog.totalParts} (${formatMb(prog.bytesUploaded)} / ${formatMb(prog.totalBytes)})…`
                      : `Uploaded APK (${formatMb(prog.bytesUploaded)})…`,
                    { progress: Math.min(90, pct) },
                  );
                },
              },
            );
          }
        }

        let allowAddCert: AddCertRequest | undefined;
        if (
          spec.allowAddCert &&
          validation.untrustedCertFingerprints.length > 0
        ) {
          allowAddCert = {
            sha256Fingerprint: validation.untrustedCertFingerprints[0],
            label: requireNonEmptyString(spec.certLabel ?? "", "certLabel"),
            reason: requireNonEmptyString(spec.reason ?? "", "reason"),
          };
        }

        const isQuarantined =
          validation.outcome === "quarantine" && !spec.overrideQuarantine;
        const variantInputs: Array<CreateReleaseVariantInput> =
          validation.variants.map((variant) => ({
            sha256: variant.sha256,
            sizeBytes: variant.sizeBytes,
            abis: variant.abis,
            minSdk: variant.minSdk,
            targetSdk: variant.targetSdk,
            label: variant.label,
            note: variant.note,
            upstreamUrl: variant.upstreamUrl,
          }));

        emit.progress("register", "Registering release in D1…", {
          progress: 94,
        });
        const createRequest: CreateReleaseRequest = {
          versionCode: validation.versionCode,
          versionName: spec.versionName?.trim() || validation.versionName,
          releasedAt: spec.releasedAt?.trim() || ctx.now().toISOString(),
          changelog: validation.sanitizedChangelog,
          variantsAreUserChoice: Boolean(spec.variantsAreUserChoice),
          validationReport: validation.validationReport,
          quarantineReasons:
            validation.quarantineReasons.length > 0
              ? validation.quarantineReasons
              : null,
          state: isQuarantined ? "quarantined" : undefined,
          promote: isQuarantined ? false : Boolean(spec.promote),
          overrideQuarantine: Boolean(spec.overrideQuarantine),
          reason: spec.reason,
          allowAddCert,
          variants: variantInputs,
        };

        const response = await client.createRelease(packageName, createRequest);
        return {
          releaseId: response.release.id,
          state: response.release.state,
          versionCode: response.release.versionCode,
          versionName: response.release.versionName,
          promoted: response.promoted,
          quarantineReasons: validation.quarantineReasons,
        };
      } finally {
        for (const fn of tempCleanups) {
          await fn();
        }
      }
    },
  );

  return jsonResponse({ taskId: task.id, task }, 202);
}

async function handleStartClientReleaseTask(
  request: Request,
  ctx: {
    options: AdminBffServerOptions;
    fetchFn: typeof fetch;
    now: () => Date;
    tasks: AdminTaskRunner;
    createClient: () => Promise<AdminClient>;
  },
): Promise<Response> {
  const contentType = request.headers.get("Content-Type") ?? "";
  let spec: ClientReleaseAddBody;
  let uploadedFile: { filePath: string; cleanup: () => Promise<void> } | null =
    null;

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (isFormFile(file)) {
        uploadedFile = await saveUploadedFileToTemp(file, "tshop-client-");
      }
      const notesRaw = String(form.get("changelog") ?? "").trim();
      const notes =
        notesRaw.length > 0
          ? notesRaw
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean)
          : ["Client update."];
      spec = {
        apkUrl: String(form.get("apkUrl") ?? "").trim() || undefined,
        upstreamUrl: requireNonEmptyString(
          String(form.get("upstreamUrl") ?? ""),
          "upstreamUrl",
        ),
        minSupportedVersionCode: Number.parseInt(
          String(form.get("minSupportedVersionCode") ?? "1"),
          10,
        ),
        changelog: { en: notes },
        releasedAt: String(form.get("releasedAt") ?? "").trim() || undefined,
        setCurrent: String(form.get("setCurrent") ?? "") === "true",
      };
    } else {
      spec = parseClientReleaseAddBody(await readJsonObject(request));
    }
  } catch (error) {
    if (uploadedFile) {
      await uploadedFile.cleanup();
    }
    throw error;
  }

  const client = await ctx.createClient();
  const task = ctx.tasks.startTask(
    "client_release_add",
    "Add tShop client APK release",
    async (emit): Promise<JsonObject> => {
      const cleanups: Array<() => Promise<void>> = uploadedFile
        ? [uploadedFile.cleanup]
        : [];
      try {
        let apkPath: string;
        if (uploadedFile) {
          apkPath = uploadedFile.filePath;
        } else if (spec.apkUrl) {
          emit.progress(
            "download",
            `Downloading client APK from ${spec.apkUrl}…`,
            {
              progress: 15,
            },
          );
          const downloaded = await downloadUrlToTempFile(spec.apkUrl, {
            fetchFn: ctx.fetchFn,
            prefix: "tshop-client-",
            extension: ".apk",
          });
          cleanups.push(downloaded.cleanup);
          apkPath = downloaded.filePath;
        } else {
          throw new Error("Provide either an uploaded APK file or apkUrl.");
        }

        emit.progress(
          "inspect",
          "Inspecting client APK with Android build-tools…",
          {
            progress: 35,
          },
        );
        const tools = await discoverAndroidBuildTools(
          ctx.options.env,
          ctx.options.runCommand,
        );
        const inspected = await inspectApkFile(
          apkPath,
          tools,
          ctx.options.runCommand,
        );

        if (
          !inspected.zip.hasResourcesArsc ||
          !inspected.zip.hasAndroidManifest
        ) {
          throw new Error(
            "Client APK is missing resources.arsc or AndroidManifest.xml.",
          );
        }
        if (inspected.zip.nestedApks.length > 0) {
          throw new Error("Client APK contains nested APKs.");
        }
        if (inspected.badging.versionCode === null) {
          throw new Error("Client APK is missing an integer versionCode.");
        }
        if (!inspected.signature.verified) {
          throw new Error("Client APK failed apksigner verification.");
        }
        const hasV2Plus =
          inspected.signature.schemes.v2 ||
          inspected.signature.schemes.v3 ||
          inspected.signature.schemes.v3_1;
        if (!hasV2Plus) {
          throw new Error(
            "Client APK must be signed with APK Signature Scheme v2+.",
          );
        }
        if (
          inspected.manifest.debuggable ||
          inspected.manifest.testOnly ||
          inspected.manifest.usesCleartextTraffic
        ) {
          throw new Error(
            "Client APK failed manifest lint (debuggable/testOnly/usesCleartextTraffic).",
          );
        }

        emit.progress(
          "upload",
          `Uploading client APK (${formatMb(inspected.sizeBytes)})…`,
          {
            progress: 60,
          },
        );
        await uploadApkFile(
          client,
          apkPath,
          inspected.sha256,
          inspected.sizeBytes,
          {
            onProgress: (prog) => {
              const pct =
                60 + Math.round((prog.bytesUploaded / prog.totalBytes) * 30);
              emit.progress(
                "upload",
                `Uploaded ${formatMb(prog.bytesUploaded)} / ${formatMb(prog.totalBytes)}…`,
                { progress: Math.min(90, pct) },
              );
            },
          },
        );

        emit.progress("register", "Registering client release in D1…", {
          progress: 95,
        });
        const created = await client.createClientRelease({
          versionCode: inspected.badging.versionCode,
          versionName: inspected.badging.versionName,
          releasedAt: spec.releasedAt?.trim() || ctx.now().toISOString(),
          changelog: spec.changelog ?? { en: ["Client update."] },
          sha256: inspected.sha256,
          sizeBytes: inspected.sizeBytes,
          minSdk: inspected.badging.minSdk ?? 24,
          upstreamUrl: spec.upstreamUrl,
          minSupportedVersionCode: spec.minSupportedVersionCode,
          setCurrent: Boolean(spec.setCurrent),
        });

        return {
          versionCode: created.clientRelease.versionCode,
          versionName: created.clientRelease.versionName,
          isCurrent: created.clientRelease.isCurrent,
        };
      } finally {
        for (const fn of cleanups) {
          await fn();
        }
      }
    },
  );

  return jsonResponse({ taskId: task.id, task }, 202);
}

async function serveStaticSpa(
  staticDir: string,
  pathname: string,
  localSessionToken: string,
): Promise<Response> {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const candidate = resolve(staticDir, `.${normalize(safePath)}`);
  if (!candidate.startsWith(staticDir)) {
    return new Response("Forbidden", { status: 403 });
  }

  let filePath = candidate;
  let isIndex = safePath === "/index.html";
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = join(staticDir, "index.html");
      isIndex = true;
    }
  } catch {
    if (extname(safePath) === "") {
      filePath = join(staticDir, "index.html");
      isIndex = true;
    } else {
      return new Response("Not Found", { status: 404 });
    }
  }

  try {
    if (isIndex) {
      const html = await readFile(filePath, "utf8");
      const metaTag = `<meta name="tshop-local-token" content="${localSessionToken}" />`;
      const injected = html.includes("</head>")
        ? html.replace("</head>", `  ${metaTag}\n</head>`)
        : `${metaTag}\n${html}`;
      return new Response(injected, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const bytes = await readFile(filePath);
    const mime =
      MIME_BY_EXT.get(extname(filePath).toLowerCase()) ??
      "application/octet-stream";
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Cache-Control": pathname.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      },
    });
  } catch {
    if (isIndex) {
      return htmlResponse(
        `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="tshop-local-token" content="${localSessionToken}" /><title>tShop Admin Console</title></head><body style="font-family:system-ui,sans-serif;padding:32px;max-width:600px;margin:0 auto;"><h1>tShop Admin UI not built yet</h1><p>Run <code>bun run --cwd cli build:admin</code> to build the React admin bundle into <code>cli/dist-admin/</code>.</p></body></html>`,
        200,
      );
    }
    return new Response("Not Found", { status: 404 });
  }
}

function validateLoopbackHost(request: Request, port: number): Response | null {
  const host = request.headers.get("Host")?.trim().toLowerCase();
  if (!host) {
    return jsonResponse(
      { error: "forbidden", message: "Missing Host header." },
      403,
    );
  }
  const allowed = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!allowed.has(host)) {
    return jsonResponse(
      {
        error: "forbidden",
        message: `Rejected Host "${host}". Local admin server only accepts loopback requests.`,
      },
      403,
    );
  }
  return null;
}

function validateLocalApiRequest(
  request: Request,
  port: number,
  localSessionToken: string,
): Response | null {
  const allowedOrigins = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ]);
  const origin = request.headers.get("Origin")?.trim();
  if (origin && !allowedOrigins.has(origin)) {
    return jsonResponse(
      {
        error: "forbidden",
        message: `Cross-origin request from "${origin}" rejected.`,
      },
      403,
    );
  }

  const secFetchSite = request.headers
    .get("Sec-Fetch-Site")
    ?.trim()
    .toLowerCase();
  if (secFetchSite === "cross-site") {
    return jsonResponse(
      { error: "forbidden", message: "Cross-site fetch rejected." },
      403,
    );
  }

  if (MUTATING_METHODS.has(request.method.toUpperCase())) {
    const providedToken = request.headers.get(LOCAL_TOKEN_HEADER)?.trim();
    if (providedToken !== localSessionToken) {
      return jsonResponse(
        {
          error: "forbidden",
          message: "Missing or invalid X-Tshop-Local-Token header.",
        },
        403,
      );
    }
  }

  return null;
}

function isFormFile(value: unknown): value is FormFileLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "arrayBuffer" in value &&
    typeof value.arrayBuffer === "function"
  );
}

async function saveUploadedFileToTemp(
  file: FormFileLike,
  prefix: string,
): Promise<{ filePath: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  const safeName = (file.name || "upload.apk").replaceAll(
    /[^a-zA-Z0-9._-]/g,
    "_",
  );
  const filePath = join(dir, safeName);
  const bytes = new Uint8Array(await file.arrayBuffer());
  await writeFile(filePath, bytes);
  return {
    filePath,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function cleanupAll(
  items: Iterable<{ cleanup: () => Promise<void> }>,
): Promise<void> {
  for (const item of items) {
    await item.cleanup();
  }
}

async function readJsonObject(request: Request): Promise<JsonObject> {
  const parsed: unknown = await request.json();
  if (!isUnknownJsonObject(parsed)) {
    throw new Error("Expected a JSON object body.");
  }
  return parsed;
}

async function readOptionalJsonObject(request: Request): Promise<JsonObject> {
  const text = (await request.text()).trim();
  if (text.length === 0) {
    return {};
  }
  return parseJsonObjectFromText(text);
}

function parseJsonObjectFromText(text: string): JsonObject {
  const parsed: unknown = JSON.parse(text);
  if (!isUnknownJsonObject(parsed)) {
    throw new Error("Expected a JSON object.");
  }
  return parsed;
}

function readStringField(obj: JsonObject, key: string): string | undefined {
  const value = obj[key];
  return typeof value === "string" ? value : undefined;
}

function readBooleanField(obj: JsonObject, key: string): boolean | undefined {
  const value = obj[key];
  return typeof value === "boolean" ? value : undefined;
}

function readNumberField(obj: JsonObject, key: string): number | undefined {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function parsePublishRunBody(obj: JsonObject): PublishRunBody {
  const rawTarget = readStringField(obj, "target");
  let target: PublishTarget | undefined;
  if (rawTarget === "pages" || rawTarget === "admin-r2") {
    target = rawTarget;
  }
  return {
    target,
    pagesProject: readStringField(obj, "pagesProject"),
    backup: readBooleanField(obj, "backup"),
    allowEntryDrop: readBooleanField(obj, "allowEntryDrop"),
    allowDevKey: readBooleanField(obj, "allowDevKey"),
    op: readBooleanField(obj, "op"),
    opRef: readStringField(obj, "opRef"),
    opItem: readStringField(obj, "opItem"),
    opVault: readStringField(obj, "opVault"),
    opAccount: readStringField(obj, "opAccount"),
  };
}

function parseRehostReleaseBody(obj: JsonObject): RehostReleaseBody {
  const rawVariants = obj.variants;
  const variants: Array<RehostVariantSpec> = [];
  if (Array.isArray(rawVariants)) {
    for (const item of rawVariants) {
      if (!isUnknownJsonObject(item)) {
        continue;
      }
      variants.push({
        apkUrl: readStringField(item, "apkUrl"),
        fileField: readStringField(item, "fileField"),
        upstreamUrl: readStringField(item, "upstreamUrl") ?? "",
        label:
          item.label !== undefined && item.label !== null
            ? coerceLocalizedValue(item.label, "label")
            : null,
        note:
          item.note !== undefined && item.note !== null
            ? coerceLocalizedValue(item.note, "note")
            : null,
      });
    }
  }

  const changelog =
    obj.changelog !== undefined && obj.changelog !== null
      ? coerceLocalizedArrayValue(obj.changelog, "changelog")
      : null;

  return {
    variants,
    changelog,
    variantsAreUserChoice: readBooleanField(obj, "variantsAreUserChoice"),
    versionName: readStringField(obj, "versionName"),
    releasedAt: readStringField(obj, "releasedAt"),
    promote: readBooleanField(obj, "promote"),
    overrideQuarantine: readBooleanField(obj, "overrideQuarantine"),
    allowAddCert: readBooleanField(obj, "allowAddCert"),
    certLabel: readStringField(obj, "certLabel"),
    reason: readStringField(obj, "reason"),
  };
}

function parseClientReleaseAddBody(obj: JsonObject): ClientReleaseAddBody {
  const minSupported = readNumberField(obj, "minSupportedVersionCode");
  if (
    minSupported === undefined ||
    !Number.isInteger(minSupported) ||
    minSupported < 1
  ) {
    throw new Error('Missing positive integer "minSupportedVersionCode".');
  }
  const changelog =
    obj.changelog !== undefined && obj.changelog !== null
      ? coerceLocalizedArrayValue(obj.changelog, "changelog")
      : undefined;
  return {
    apkUrl: readStringField(obj, "apkUrl"),
    upstreamUrl: requireNonEmptyString(
      readStringField(obj, "upstreamUrl") ?? "",
      "upstreamUrl",
    ),
    minSupportedVersionCode: minSupported,
    changelog,
    releasedAt: readStringField(obj, "releasedAt"),
    setCurrent: readBooleanField(obj, "setCurrent"),
  };
}

function prunePendingLogins(
  pending: Map<string, PendingLoginState>,
  nowMs: number,
): void {
  for (const [key, entry] of pending.entries()) {
    if (nowMs - entry.createdAtMs > LOGIN_STATE_TTL_MS) {
      pending.delete(key);
    }
  }
}

function parseAssetKind(value: string): AssetKind {
  switch (value) {
    case "icon":
    case "feature":
    case "screenshot":
      return value;
    default:
      throw new Error(
        `Invalid asset kind "${value}". Expected icon, feature, or screenshot.`,
      );
  }
}

function requireNonEmptyString(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`Missing required field "${field}".`);
  }
  return trimmed;
}

function errorToJsonResponse(error: unknown): Response {
  if (error instanceof AdminApiError) {
    return jsonResponse(
      {
        error: error.code,
        message: error.message,
        details: error.details,
      },
      error.status,
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return jsonResponse({ error: "internal_error", message }, 500);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
