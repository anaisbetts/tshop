import type {
  CrashKind,
  JsonObject,
  LogcatSource,
  SubmitCrashReportResponse,
} from "@tshop/shared";
import {
  CRASH_REPORT_MAX_BODY_BYTES,
  CRASH_REPORT_MAX_LOGCAT_CHARS,
  CRASH_REPORT_MAX_MESSAGE_CHARS,
  CRASH_REPORT_MAX_STACK_CHARS,
  CRASH_REPORT_MAX_SUMMARY_CHARS,
} from "@tshop/shared";
import { compilePolicy } from "flare-redact/lite";
import type { Detector } from "flare-redact/lite";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  isPlainObject,
  nowIso,
  queryOne,
  readOptionalBoolean,
  readOptionalInt,
  readOptionalNullableString,
  readOptionalString,
  readStringArray,
} from "../admin/http";
import type { ParseResult } from "../admin/http";
import type { AdminEnv } from "../types";

const MAX_SHORT_FIELD_CHARS = 128;
const MAX_ABIS = 16;

const TSHOP_TOKEN_DETECTOR: Detector = {
  id: "tshop_token",
  label: "tShop token",
  why: "tShop authentication token or login code.",
  pattern: /\btshop_(?:cli|code|ci|catalog_sync)_[A-Za-z0-9_-]{8,}\b/g,
  mask: () => "tshop_***",
  default: true,
  risk: "critical",
  tags: ["secret"],
  prefilter: ["tshop_"],
};

const CRASH_REPORT_REDACTOR = compilePolicy({
  custom: [TSHOP_TOKEN_DETECTOR],
});

const INSERT_CRASH_REPORT_SQL = `INSERT INTO crash_reports (
  crash_kind,
  error_summary,
  error_message,
  stack_trace,
  logcat,
  logcat_source,
  app_version_name,
  app_version_code,
  app_package_name,
  channel,
  platform,
  android_sdk_int,
  device_manufacturer,
  device_model,
  device_board,
  supported_abis,
  has_pservice_bridge,
  occurred_at,
  created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING id, created_at`;

interface InsertedCrashRow {
  id: number;
  created_at: string;
}

/**
 * Handles voluntary user-approved crash report uploads at `POST /api/crash-reports`.
 */
export async function handlePublicCrashReport(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > CRASH_REPORT_MAX_BODY_BYTES
    ) {
      return adminError(
        "bad_request",
        `Crash report payload exceeds ${CRASH_REPORT_MAX_BODY_BYTES} bytes.`,
        413,
      );
    }
  }

  let rawBytes: Uint8Array;
  try {
    rawBytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return adminError("bad_request", "Failed to read request body.", 400);
  }

  if (rawBytes.byteLength === 0) {
    return adminError("bad_request", "Request body must not be empty.", 400);
  }
  if (rawBytes.byteLength > CRASH_REPORT_MAX_BODY_BYTES) {
    return adminError(
      "bad_request",
      `Crash report payload exceeds ${CRASH_REPORT_MAX_BODY_BYTES} bytes.`,
      413,
    );
  }

  const bodyResult = parseJsonObjectFromBytes(rawBytes);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const rawErrorMessage = body.errorMessage;
  if (
    typeof rawErrorMessage !== "string" ||
    rawErrorMessage.trim().length === 0
  ) {
    return adminError(
      "bad_request",
      'Field "errorMessage" must be a non-empty string.',
      400,
    );
  }
  const errorMessage = truncateHead(
    redactCrashReportText(rawErrorMessage.trim()),
    CRASH_REPORT_MAX_MESSAGE_CHARS,
  );

  const summaryResult = readOptionalNullableString(body, "errorSummary");
  if (!summaryResult.ok) {
    return summaryResult.response;
  }
  const errorSummary = resolveSummary(summaryResult.value, errorMessage);

  const crashKindResult = parseCrashKind(body.crashKind);
  if (!crashKindResult.ok) {
    return crashKindResult.response;
  }

  const stackTraceResult = readOptionalNullableString(body, "stackTrace");
  if (!stackTraceResult.ok) {
    return stackTraceResult.response;
  }
  const stackTrace = normalizeOptionalText(
    stackTraceResult.value,
    CRASH_REPORT_MAX_STACK_CHARS,
    false,
  );

  const logcatResult = readOptionalNullableString(body, "logcat");
  if (!logcatResult.ok) {
    return logcatResult.response;
  }
  const logcat = normalizeOptionalText(
    logcatResult.value,
    CRASH_REPORT_MAX_LOGCAT_CHARS,
    true,
  );

  const logcatSourceResult = parseLogcatSource(
    body.logcatSource,
    logcat !== null,
  );
  if (!logcatSourceResult.ok) {
    return logcatSourceResult.response;
  }

  const appVersionNameResult = readOptionalNullableString(
    body,
    "appVersionName",
  );
  if (!appVersionNameResult.ok) {
    return appVersionNameResult.response;
  }
  const appVersionCodeResult = readOptionalNullableInt(
    body,
    "appVersionCode",
    0,
  );
  if (!appVersionCodeResult.ok) {
    return appVersionCodeResult.response;
  }
  const appPackageNameResult = readOptionalNullableString(
    body,
    "appPackageName",
  );
  if (!appPackageNameResult.ok) {
    return appPackageNameResult.response;
  }
  const channelResult = readOptionalNullableString(body, "channel");
  if (!channelResult.ok) {
    return channelResult.response;
  }
  const platformResult = readOptionalString(body, "platform");
  if (!platformResult.ok) {
    return platformResult.response;
  }
  const sdkIntResult = readOptionalNullableInt(body, "androidSdkInt", 0);
  if (!sdkIntResult.ok) {
    return sdkIntResult.response;
  }
  const manufacturerResult = readOptionalNullableString(
    body,
    "deviceManufacturer",
  );
  if (!manufacturerResult.ok) {
    return manufacturerResult.response;
  }
  const modelResult = readOptionalNullableString(body, "deviceModel");
  if (!modelResult.ok) {
    return modelResult.response;
  }
  const boardResult = readOptionalNullableString(body, "deviceBoard");
  if (!boardResult.ok) {
    return boardResult.response;
  }
  const hasPServiceResult = readOptionalBoolean(body, "hasPServiceBridge");
  if (!hasPServiceResult.ok) {
    return hasPServiceResult.response;
  }

  let supportedAbis: Array<string> = [];
  if (body.supportedAbis !== undefined) {
    const abisResult = readStringArray(body.supportedAbis, "supportedAbis");
    if (!abisResult.ok) {
      return abisResult.response;
    }
    supportedAbis = abisResult.value
      .map((abi) => truncateHead(abi.trim(), 64))
      .filter((abi) => abi.length > 0)
      .slice(0, MAX_ABIS);
  }

  const occurredAtResult = readOptionalString(body, "occurredAt");
  if (!occurredAtResult.ok) {
    return occurredAtResult.response;
  }
  const now = nowIso();
  const occurredAt = resolveTimestamp(occurredAtResult.value, now);
  if (!occurredAt.ok) {
    return occurredAt.response;
  }

  const platform =
    platformResult.value !== undefined && platformResult.value.trim().length > 0
      ? truncateHead(platformResult.value.trim().toLowerCase(), 32)
      : "android";

  const inserted = await queryOne<InsertedCrashRow>(
    env.CATALOG_DB,
    INSERT_CRASH_REPORT_SQL,
    [
      crashKindResult.value,
      errorSummary,
      errorMessage,
      stackTrace,
      logcat,
      logcatSourceResult.value,
      normalizeShortField(appVersionNameResult.value),
      appVersionCodeResult.value,
      normalizeShortField(appPackageNameResult.value),
      normalizeShortField(channelResult.value),
      platform,
      sdkIntResult.value,
      normalizeShortField(manufacturerResult.value),
      normalizeShortField(modelResult.value),
      normalizeShortField(boardResult.value),
      JSON.stringify(supportedAbis),
      hasPServiceResult.value === true ? 1 : 0,
      occurredAt.value,
      now,
    ],
  );

  if (inserted === null) {
    return adminError("internal_error", "Failed to persist crash report.", 500);
  }

  const payload: SubmitCrashReportResponse = {
    id: Number(inserted.id),
    createdAt: inserted.created_at,
  };
  return adminJson(payload, 201);
}

/**
 * Scrubs credentials, tokens, keys, cookies, and personal identifiers from
 * free-form crash report text before persisting it in D1.
 */
export function redactCrashReportText(text: string): string {
  return CRASH_REPORT_REDACTOR.redact(text);
}

function parseJsonObjectFromBytes(
  rawBytes: Uint8Array,
): ParseResult<JsonObject> {
  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: adminError("bad_request", "Invalid JSON request body.", 400),
    };
  }
  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Request body must be a JSON object.",
        400,
      ),
    };
  }
  return { ok: true, value: parsed };
}

function parseCrashKind(value: unknown): ParseResult<CrashKind> {
  if (value === undefined || value === null) {
    return { ok: true, value: "unknown" };
  }
  if (typeof value === "string") {
    switch (value) {
      case "flutter":
      case "dart":
      case "android":
      case "unknown":
        return { ok: true, value };
      default:
        break;
    }
  }
  return {
    ok: false,
    response: adminError(
      "bad_request",
      'Field "crashKind" must be one of: flutter, dart, android, unknown.',
      400,
    ),
  };
}

function parseLogcatSource(
  value: unknown,
  hasLogcat: boolean,
): ParseResult<LogcatSource> {
  if (value === undefined || value === null) {
    return { ok: true, value: hasLogcat ? "app_logcat" : "none" };
  }
  if (typeof value === "string") {
    switch (value) {
      case "pservice_root":
      case "app_logcat":
      case "talker":
      case "none":
        return { ok: true, value };
      default:
        break;
    }
  }
  return {
    ok: false,
    response: adminError(
      "bad_request",
      'Field "logcatSource" must be one of: pservice_root, app_logcat, talker, none.',
      400,
    ),
  };
}

function readOptionalNullableInt(
  obj: JsonObject,
  field: string,
  min?: number,
): ParseResult<number | null> {
  if (obj[field] === undefined || obj[field] === null) {
    return { ok: true, value: null };
  }
  const parsed = readOptionalInt(obj, field, min);
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, value: parsed.value ?? null };
}

function resolveSummary(
  explicit: string | null | undefined,
  errorMessage: string,
): string {
  const candidate =
    explicit !== undefined && explicit !== null && explicit.trim().length > 0
      ? redactCrashReportText(explicit.trim())
      : (errorMessage
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line.length > 0) ?? errorMessage);
  return truncateHead(candidate, CRASH_REPORT_MAX_SUMMARY_CHARS);
}

function resolveTimestamp(
  raw: string | undefined,
  fallbackIso: string,
): ParseResult<string> {
  if (raw === undefined || raw.trim().length === 0) {
    return { ok: true, value: fallbackIso };
  }
  const parsed = Date.parse(raw.trim());
  if (Number.isNaN(parsed)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Invalid occurredAt timestamp "${raw}".`,
        400,
      ),
    };
  }
  return { ok: true, value: new Date(parsed).toISOString() };
}

function normalizeOptionalText(
  value: string | null | undefined,
  maxChars: number,
  keepTail: boolean,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (value.trim().length === 0) {
    return null;
  }
  const redacted = redactCrashReportText(value);
  return keepTail
    ? truncateTail(redacted, maxChars)
    : truncateHead(redacted, maxChars);
}

function normalizeShortField(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return truncateHead(trimmed, MAX_SHORT_FIELD_CHARS);
}

function truncateHead(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return value.slice(0, maxChars);
}

function truncateTail(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return value.slice(value.length - maxChars);
}
