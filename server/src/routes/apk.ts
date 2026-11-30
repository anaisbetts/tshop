import type { DownloadIntent } from "@tshop/shared";
import {
  applyCorsHeaders,
  corsPreflightResponse,
  jsonResponse,
  methodNotAllowedResponse,
} from "../http";
import type { AdminEnv, DlEnv, WaitUntilContext } from "../types";

export const CURRENT_CLIENT_APK_POINTER_KEY = "client/current.json";

const CURRENT_CLIENT_APK_PATHS = new Set(["/tshop.apk", "/apk/tshop.apk"]);
const APK_PATH_PATTERN = /^\/apk\/([a-f0-9]{64})\.apk$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const APK_CONTENT_TYPE = "application/vnd.android.package-archive";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const CURRENT_CLIENT_CACHE_CONTROL = "public, max-age=60";
const SELECT_CURRENT_CLIENT_RELEASE_SQL = `SELECT sha256, version_code, version_name
FROM client_releases
WHERE is_current = 1
LIMIT 1`;
const UPSERT_COMPLETION_SQL = `INSERT INTO completions (sha256, utc_day, intent, n)
VALUES (?, ?, ?, 1)
ON CONFLICT(sha256, utc_day, intent) DO UPDATE SET n = n + 1`;

export interface CurrentClientApkPointer {
  sha256: string;
  versionCode: number;
  versionName: string;
}

interface ByteSpan {
  start: number;
  length: number;
}

interface ApkServeOptions {
  filename: string;
  cacheControl: string;
  extraHeaders?: Record<string, string>;
}

interface CurrentClientDbRow {
  sha256: string;
  version_code: number;
  version_name: string;
}

export type { WaitUntilContext };

export async function handleApkRequest(
  request: Request,
  env: DlEnv | AdminEnv,
  ctx: WaitUntilContext,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return corsPreflightResponse();
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowedResponse();
  }

  const url = new URL(request.url);
  if (CURRENT_CLIENT_APK_PATHS.has(url.pathname)) {
    return handleCurrentClientApk(request, env, ctx, url);
  }

  const match = APK_PATH_PATTERN.exec(url.pathname);
  if (match === null) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const sha256 = match[1];
  const key = `${sha256}.apk`;
  const serveOptions: ApkServeOptions = {
    filename: `${sha256}.apk`,
    cacheControl: IMMUTABLE_CACHE_CONTROL,
  };

  if (request.method === "HEAD") {
    return headApk(env, key, serveOptions);
  }

  const intent = parseIntent(url.searchParams.get("r"));
  return serveApk(request, env, ctx, key, sha256, intent, serveOptions);
}

export async function writeCurrentClientApkPointer(
  bucket: R2Bucket,
  pointer: CurrentClientApkPointer,
): Promise<void> {
  await bucket.put(
    CURRENT_CLIENT_APK_POINTER_KEY,
    JSON.stringify({
      sha256: pointer.sha256.toLowerCase(),
      versionCode: pointer.versionCode,
      versionName: pointer.versionName,
    }),
    {
      httpMetadata: {
        contentType: JSON_CONTENT_TYPE,
      },
    },
  );
}

async function handleCurrentClientApk(
  request: Request,
  env: DlEnv | AdminEnv,
  ctx: WaitUntilContext,
  url: URL,
): Promise<Response> {
  const current = await resolveCurrentClientApk(env);
  if (current === null) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const key = `${current.sha256}.apk`;
  const serveOptions: ApkServeOptions = {
    filename: buildFriendlyClientFilename(current.versionName),
    cacheControl: CURRENT_CLIENT_CACHE_CONTROL,
    extraHeaders: {
      "X-Tshop-Client-Sha256": current.sha256,
      "X-Tshop-Client-Version-Code": String(current.versionCode),
    },
  };

  if (request.method === "HEAD") {
    return headApk(env, key, serveOptions);
  }

  const intent = parseIntent(url.searchParams.get("r"));
  return serveApk(request, env, ctx, key, current.sha256, intent, serveOptions);
}

async function resolveCurrentClientApk(
  env: DlEnv | AdminEnv,
): Promise<CurrentClientApkPointer | null> {
  const pointerObject = await env.APKS_BUCKET.get(
    CURRENT_CLIENT_APK_POINTER_KEY,
  );
  if (pointerObject !== null) {
    try {
      const parsed: unknown = JSON.parse(await pointerObject.text());
      const pointer = parseCurrentClientPointer(parsed);
      if (pointer !== null) {
        return pointer;
      }
    } catch {
      // Fall through to optional CATALOG_DB fallback when available.
    }
  }

  const catalogDb = getOptionalCatalogDb(env);
  if (catalogDb === null) {
    return null;
  }

  const result = await catalogDb
    .prepare(SELECT_CURRENT_CLIENT_RELEASE_SQL)
    .all<CurrentClientDbRow>();
  const row = result.results[0] ?? null;
  if (row === null || !SHA256_PATTERN.test(row.sha256.toLowerCase())) {
    return null;
  }

  return {
    sha256: row.sha256.toLowerCase(),
    versionCode: Number(row.version_code),
    versionName: String(row.version_name),
  };
}

async function serveApk(
  request: Request,
  env: DlEnv,
  ctx: WaitUntilContext,
  key: string,
  sha256: string,
  intent: DownloadIntent,
  options: ApkServeOptions,
): Promise<Response> {
  const rangeHeader = request.headers.get("Range");
  if (rangeHeader?.includes(",")) {
    return jsonResponse({ error: "multi_range_not_supported" }, 400);
  }

  const ranged = rangeHeader !== null;
  const object = await env.APKS_BUCKET.get(
    key,
    ranged ? { range: request.headers } : undefined,
  );
  if (object === null) {
    return jsonResponse({ error: "not_found" }, 404);
  }
  if (!("body" in object) || object.body === undefined) {
    return jsonResponse({ error: "precondition_failed" }, 412);
  }

  const size = Number(object.size);
  const length = ranged ? bodyLength(size, object.range) : size;
  const { readable, writable } = new FixedLengthStream(length);
  const headers = buildApkHeaders(object, options, ranged);
  const pipe = object.body.pipeTo(writable);

  if (!ranged) {
    ctx.waitUntil(
      pipe.then(() => recordCompletion(env, sha256, intent), ignore),
    );
  } else {
    ctx.waitUntil(pipe.then(undefined, ignore));
  }

  return new Response(readable, {
    status: ranged ? 206 : 200,
    headers,
  });
}

async function headApk(
  env: DlEnv,
  key: string,
  options: ApkServeOptions,
): Promise<Response> {
  const object = await env.APKS_BUCKET.head(key);
  if (object === null) {
    return jsonResponse({ error: "not_found" }, 404);
  }

  const headers = buildApkHeaders(object, options, false);
  return new Response(null, { status: 200, headers });
}

async function recordCompletion(
  env: DlEnv,
  sha256: string,
  intent: DownloadIntent,
): Promise<void> {
  const utcDay = new Date().toISOString().slice(0, 10);
  await env.ANALYTICS_DB.prepare(UPSERT_COMPLETION_SQL)
    .bind(sha256, utcDay, intent)
    .run();
}

function parseIntent(raw: string | null): DownloadIntent {
  if (raw === "install") {
    return "install";
  }
  if (raw === "update") {
    return "update";
  }
  return "unknown";
}

function buildApkHeaders(
  object: R2Object,
  options: ApkServeOptions,
  ranged: boolean,
): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", APK_CONTENT_TYPE);
  headers.set(
    "Content-Disposition",
    `attachment; filename="${options.filename}"`,
  );
  headers.set("Cache-Control", options.cacheControl);
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Length", String(bodyLength(object.size, object.range)));
  if (ranged && object.range) {
    headers.set("Content-Range", contentRangeHeader(object.size, object.range));
  }
  if (options.extraHeaders) {
    for (const [headerName, headerValue] of Object.entries(
      options.extraHeaders,
    )) {
      headers.set(headerName, headerValue);
    }
  }
  applyCorsHeaders(headers);
  return headers;
}

function parseCurrentClientPointer(
  value: unknown,
): CurrentClientApkPointer | null {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("sha256" in value) ||
    !("versionCode" in value) ||
    !("versionName" in value)
  ) {
    return null;
  }
  const { sha256, versionCode, versionName } = value;
  if (
    typeof sha256 !== "string" ||
    !SHA256_PATTERN.test(sha256.toLowerCase()) ||
    typeof versionCode !== "number" ||
    !Number.isInteger(versionCode) ||
    versionCode <= 0 ||
    typeof versionName !== "string"
  ) {
    return null;
  }
  return {
    sha256: sha256.toLowerCase(),
    versionCode,
    versionName,
  };
}

function buildFriendlyClientFilename(versionName: string): string {
  const sanitized = versionName
    .trim()
    .replaceAll(/[^a-zA-Z0-9._+-]/g, "-")
    .replaceAll(/-+/g, "-")
    .replaceAll(/^-|-$/g, "");
  return sanitized.length > 0 ? `tshop-${sanitized}.apk` : "tshop.apk";
}

function getOptionalCatalogDb(env: DlEnv | AdminEnv): D1Database | null {
  if ("CATALOG_DB" in env) {
    return env.CATALOG_DB;
  }
  return null;
}

function bodyLength(size: number, range: R2Range | undefined): number {
  if (!range) {
    return size;
  }
  return rangeSpan(size, range).length;
}

function contentRangeHeader(size: number, range: R2Range): string {
  const { start, length } = rangeSpan(size, range);
  return `bytes ${start}-${start + length - 1}/${size}`;
}

function rangeSpan(size: number, range: R2Range): ByteSpan {
  if (isSuffixRange(range)) {
    const length = Math.min(range.suffix, size);
    return { start: size - length, length };
  }
  const start = range.offset ?? 0;
  const remaining = Math.max(0, size - start);
  const length =
    range.length === undefined ? remaining : Math.min(range.length, remaining);
  return { start, length };
}

function isSuffixRange(range: R2Range): range is { suffix: number } {
  return "suffix" in range && typeof range.suffix === "number";
}

function ignore(_error: unknown): void {}
