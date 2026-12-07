import type {
  DownloadIntent,
  InstallFailureReason,
  JsonObject,
} from "@tshop/shared";
import {
  isValidInstallFailureReason,
  isValidPackageName,
  isValidSha256,
} from "@tshop/shared";
import {
  analyticsCorsPreflightResponse,
  jsonResponse,
  methodNotAllowedResponse,
} from "../http";
import type { AdminEnv, DlEnv, WaitUntilContext } from "../types";

const MAX_BODY_BYTES = 4096;
const MAX_PACKAGE_NAME_LENGTH = 128;
const MAX_ANDROID_RELEASE_LENGTH = 32;
const MAX_BUILD_INFO_LENGTH = 128;
const MAX_SDK_INT = 999;
const ANALYTICS_ALLOW_METHODS = "POST, OPTIONS";
const NO_STORE_CACHE_CONTROL = "no-store";
const WHITESPACE_RUN_PATTERN = /\s+/g;

const UPSERT_INSTALL_FAILURE_SQL = `INSERT INTO install_failures (
  package_name,
  sha256,
  utc_day,
  intent,
  reason,
  android_release,
  sdk_int,
  build_info,
  n
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
ON CONFLICT(
  package_name,
  sha256,
  utc_day,
  intent,
  reason,
  android_release,
  sdk_int,
  build_info
) DO UPDATE SET n = n + 1`;

interface SanitizedInstallFailure {
  packageName: string;
  sha256: string;
  intent: DownloadIntent;
  reason: InstallFailureReason;
  androidRelease: string;
  sdkInt: number;
  buildInfo: string;
}

type ParseFailureResult =
  | { ok: true; value: SanitizedInstallFailure }
  | { ok: false; message: string };

export async function handleInstallFailureRequest(
  request: Request,
  env: DlEnv | AdminEnv,
  _ctx?: WaitUntilContext,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return analyticsCorsPreflightResponse();
  }
  if (request.method !== "POST") {
    return methodNotAllowedResponse(ANALYTICS_ALLOW_METHODS);
  }

  const rawBody = await readBoundedText(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return jsonResponse(
      { error: "payload_too_large", message: "Request body exceeds limit." },
      413,
      { "Cache-Control": NO_STORE_CACHE_CONTROL },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonResponse(
      { error: "bad_request", message: "Request body must be valid JSON." },
      400,
      { "Cache-Control": NO_STORE_CACHE_CONTROL },
    );
  }

  const parsed = parseInstallFailurePayload(parsedJson);
  if (!parsed.ok) {
    return jsonResponse(
      { error: "validation_failed", message: parsed.message },
      400,
      { "Cache-Control": NO_STORE_CACHE_CONTROL },
    );
  }

  await recordInstallFailure(env.ANALYTICS_DB, parsed.value);

  return jsonResponse({ ok: true }, 202, {
    "Cache-Control": NO_STORE_CACHE_CONTROL,
  });
}

async function recordInstallFailure(
  db: D1Database,
  payload: SanitizedInstallFailure,
): Promise<void> {
  const utcDay = new Date().toISOString().slice(0, 10);
  await db
    .prepare(UPSERT_INSTALL_FAILURE_SQL)
    .bind(
      payload.packageName,
      payload.sha256,
      utcDay,
      payload.intent,
      payload.reason,
      payload.androidRelease,
      payload.sdkInt,
      payload.buildInfo,
    )
    .run();
}

function parseInstallFailurePayload(value: unknown): ParseFailureResult {
  if (!isPlainJsonObject(value)) {
    return { ok: false, message: "Request body must be a JSON object." };
  }
  const record = value;

  if (typeof record.packageName !== "string") {
    return { ok: false, message: 'Field "packageName" must be a string.' };
  }
  const packageName = record.packageName.trim();
  if (
    packageName.length === 0 ||
    packageName.length > MAX_PACKAGE_NAME_LENGTH ||
    !isValidPackageName(packageName)
  ) {
    return {
      ok: false,
      message: 'Field "packageName" must be a valid Android package name.',
    };
  }

  if (typeof record.reason !== "string") {
    return { ok: false, message: 'Field "reason" must be a string.' };
  }
  const reason = record.reason.trim();
  if (!isValidInstallFailureReason(reason)) {
    return {
      ok: false,
      message: `Field "reason" must be a supported install failure reason.`,
    };
  }

  let sha256 = "";
  if (record.sha256 !== undefined && record.sha256 !== null) {
    if (typeof record.sha256 !== "string") {
      return { ok: false, message: 'Field "sha256" must be a string.' };
    }
    const normalizedSha = record.sha256.trim().toLowerCase();
    if (normalizedSha.length > 0) {
      if (!isValidSha256(normalizedSha)) {
        return {
          ok: false,
          message: 'Field "sha256" must be a 64-character hex digest.',
        };
      }
      sha256 = normalizedSha;
    }
  }

  const intent = parseDownloadIntent(record.intent);
  if (intent === null) {
    return {
      ok: false,
      message: 'Field "intent" must be "install", "update", or "unknown".',
    };
  }

  let androidRelease = "";
  if (record.androidRelease !== undefined && record.androidRelease !== null) {
    if (typeof record.androidRelease !== "string") {
      return { ok: false, message: 'Field "androidRelease" must be a string.' };
    }
    androidRelease = sanitizeShortText(
      record.androidRelease,
      MAX_ANDROID_RELEASE_LENGTH,
    );
  }

  let sdkInt = 0;
  if (record.sdkInt !== undefined && record.sdkInt !== null) {
    if (
      typeof record.sdkInt !== "number" ||
      !Number.isInteger(record.sdkInt) ||
      record.sdkInt < 0 ||
      record.sdkInt > MAX_SDK_INT
    ) {
      return {
        ok: false,
        message: `Field "sdkInt" must be an integer between 0 and ${MAX_SDK_INT}.`,
      };
    }
    sdkInt = record.sdkInt;
  }

  let buildInfo = "";
  if (record.buildInfo !== undefined && record.buildInfo !== null) {
    if (typeof record.buildInfo !== "string") {
      return { ok: false, message: 'Field "buildInfo" must be a string.' };
    }
    buildInfo = sanitizeShortText(record.buildInfo, MAX_BUILD_INFO_LENGTH);
  }

  return {
    ok: true,
    value: {
      packageName,
      sha256,
      intent,
      reason,
      androidRelease,
      sdkInt,
      buildInfo,
    },
  };
}

function parseDownloadIntent(raw: unknown): DownloadIntent | null {
  if (raw === undefined || raw === null || raw === "") {
    return "unknown";
  }
  if (raw === "install" || raw === "update" || raw === "unknown") {
    return raw;
  }
  return null;
}

function isPlainJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeShortText(raw: string, maxLength: number): string {
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    cleaned += code < 0x20 || code === 0x7f ? " " : raw[i];
  }
  return cleaned
    .replaceAll(WHITESPACE_RUN_PATTERN, " ")
    .trim()
    .slice(0, maxLength);
}

async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const parsedLength = Number.parseInt(contentLength, 10);
    if (!Number.isNaN(parsedLength) && parsedLength > maxBytes) {
      return null;
    }
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    return null;
  }
  return new TextDecoder().decode(bytes);
}
