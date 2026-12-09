import type {
  AppSuggestionEmailStatus,
  JsonObject,
  SubmitAppSuggestionResponse,
} from "@tshop/shared";
import {
  APP_SUGGESTION_MAX_BODY_BYTES,
  APP_SUGGESTION_MAX_DESCRIPTION_CHARS,
  APP_SUGGESTION_MAX_NAME_CHARS,
  APP_SUGGESTION_MAX_URL_CHARS,
} from "@tshop/shared";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  isPlainObject,
  nowIso,
  queryOne,
} from "../admin/http";
import type { ParseResult } from "../admin/http";
import { analyticsCorsPreflightResponse } from "../http";
import type { AdminEnv } from "../types";

const DEFAULT_SUGGESTION_TO_EMAIL = "support@tshop.dev";
const DEFAULT_SUGGESTION_FROM_EMAIL = "suggestions@tshop.dev";
const DEFAULT_SUGGESTION_FROM_NAME = "tShop App Suggestions";
const MAX_EMAIL_ERROR_CHARS = 512;
const WHITESPACE_RUN_PATTERN = /\s+/g;

const INSERT_APP_SUGGESTION_SQL = `INSERT INTO app_suggestions (
  app_name,
  homepage_url,
  whats_cool,
  email_status,
  created_at
) VALUES (?, ?, ?, 'skipped', ?)
RETURNING id, created_at`;

const UPDATE_APP_SUGGESTION_EMAIL_STATUS_SQL = `UPDATE app_suggestions
SET email_status = ?, email_error = ?
WHERE id = ?`;

interface InsertedSuggestionRow {
  id: number;
  created_at: string;
}

interface ParsedBody {
  raw: JsonObject;
  isFormEncoded: boolean;
}

interface ValidatedSuggestion {
  honeypotTripped: boolean;
  appName: string;
  homepageUrl: string;
  whatsCool: string;
}

interface EmailNotificationOutcome {
  status: AppSuggestionEmailStatus;
  error: string | null;
}

/**
 * Handles public app suggestion submissions at `POST /api/app-suggestions`.
 * Persists every valid suggestion in D1 (`app_suggestions`) and, when an
 * `EMAIL` Cloudflare SendEmail binding is configured, forwards a copy to
 * `support@tshop.dev` (or `SUGGESTION_TO_EMAIL`).
 */
export async function handlePublicAppSuggestion(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return analyticsCorsPreflightResponse();
  }
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > APP_SUGGESTION_MAX_BODY_BYTES
    ) {
      return adminError(
        "bad_request",
        `Suggestion payload exceeds ${APP_SUGGESTION_MAX_BODY_BYTES} bytes.`,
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
  if (rawBytes.byteLength > APP_SUGGESTION_MAX_BODY_BYTES) {
    return adminError(
      "bad_request",
      `Suggestion payload exceeds ${APP_SUGGESTION_MAX_BODY_BYTES} bytes.`,
      413,
    );
  }

  const bodyResult = parseSuggestionPayload(
    rawBytes,
    request.headers.get("Content-Type"),
  );
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const validatedResult = validateSuggestionFields(bodyResult.value.raw);
  if (!validatedResult.ok) {
    return validatedResult.response;
  }
  const suggestion = validatedResult.value;
  const now = nowIso();

  if (suggestion.honeypotTripped) {
    return respondCreated(request, bodyResult.value.isFormEncoded, {
      id: 0,
      createdAt: now,
    });
  }

  const inserted = await queryOne<InsertedSuggestionRow>(
    env.CATALOG_DB,
    INSERT_APP_SUGGESTION_SQL,
    [suggestion.appName, suggestion.homepageUrl, suggestion.whatsCool, now],
  );

  if (inserted === null) {
    return adminError(
      "internal_error",
      "Failed to save app suggestion. Please try again.",
      500,
    );
  }

  const suggestionId = Number(inserted.id);
  const createdAt = inserted.created_at;

  if (env.EMAIL !== undefined) {
    const outcome = await sendSuggestionEmail(env, {
      id: suggestionId,
      createdAt,
      appName: suggestion.appName,
      homepageUrl: suggestion.homepageUrl,
      whatsCool: suggestion.whatsCool,
    });
    try {
      await executeSql(env.CATALOG_DB, UPDATE_APP_SUGGESTION_EMAIL_STATUS_SQL, [
        outcome.status,
        outcome.error,
        suggestionId,
      ]);
    } catch {
      // Keep the saved suggestion response successful even if status update fails.
    }
  }

  return respondCreated(request, bodyResult.value.isFormEncoded, {
    id: suggestionId,
    createdAt,
  });
}

async function sendSuggestionEmail(
  env: AdminEnv,
  suggestion: {
    id: number;
    createdAt: string;
    appName: string;
    homepageUrl: string;
    whatsCool: string;
  },
): Promise<EmailNotificationOutcome> {
  if (env.EMAIL === undefined) {
    return { status: "skipped", error: null };
  }

  const toEmail =
    env.SUGGESTION_TO_EMAIL !== undefined &&
    env.SUGGESTION_TO_EMAIL.trim().length > 0
      ? env.SUGGESTION_TO_EMAIL.trim()
      : DEFAULT_SUGGESTION_TO_EMAIL;
  const fromEmail =
    env.SUGGESTION_FROM_EMAIL !== undefined &&
    env.SUGGESTION_FROM_EMAIL.trim().length > 0
      ? env.SUGGESTION_FROM_EMAIL.trim()
      : DEFAULT_SUGGESTION_FROM_EMAIL;

  const subject = `[tShop] New app suggestion: ${suggestion.appName}`;
  const text = [
    "New app suggestion submitted on tShop:",
    "",
    `App name: ${suggestion.appName}`,
    `Homepage: ${suggestion.homepageUrl}`,
    "",
    "What's cool about this app?",
    suggestion.whatsCool,
    "",
    `Suggestion #${suggestion.id} · ${suggestion.createdAt}`,
  ].join("\n");

  const escapedName = escapeHtml(suggestion.appName);
  const escapedUrl = escapeHtml(suggestion.homepageUrl);
  const escapedCool = escapeHtml(suggestion.whatsCool).replaceAll("\n", "<br>");
  const escapedMeta = escapeHtml(
    `Suggestion #${suggestion.id} · ${suggestion.createdAt}`,
  );
  const html = [
    "<h2>New app suggestion for tShop</h2>",
    `<p><strong>App name:</strong> ${escapedName}</p>`,
    `<p><strong>Homepage:</strong> <a href="${escapedUrl}">${escapedUrl}</a></p>`,
    "<p><strong>What's cool about this app?</strong></p>",
    `<blockquote>${escapedCool}</blockquote>`,
    `<p><small>${escapedMeta}</small></p>`,
  ].join("\n");

  try {
    await env.EMAIL.send({
      from: {
        name: DEFAULT_SUGGESTION_FROM_NAME,
        email: fromEmail,
      },
      to: toEmail,
      subject,
      text,
      html,
    });
    return { status: "sent", error: null };
  } catch (error) {
    return {
      status: "failed",
      error: truncate(formatErrorMessage(error), MAX_EMAIL_ERROR_CHARS),
    };
  }
}

function parseSuggestionPayload(
  rawBytes: Uint8Array,
  contentTypeHeader: string | null,
): ParseResult<ParsedBody> {
  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
  const mediaType = (contentTypeHeader ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();

  if (mediaType === "application/x-www-form-urlencoded") {
    const params = new URLSearchParams(rawText);
    const obj: JsonObject = {};
    for (const [key, value] of params.entries()) {
      obj[key] = value;
    }
    return { ok: true, value: { raw: obj, isFormEncoded: true } };
  }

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

  return { ok: true, value: { raw: parsed, isFormEncoded: false } };
}

function validateSuggestionFields(
  body: JsonObject,
): ParseResult<ValidatedSuggestion> {
  const rawHoneypot = body.website;
  if (typeof rawHoneypot === "string" && rawHoneypot.trim().length > 0) {
    return {
      ok: true,
      value: {
        honeypotTripped: true,
        appName: "",
        homepageUrl: "",
        whatsCool: "",
      },
    };
  }

  const rawAppName = body.appName;
  if (typeof rawAppName !== "string") {
    return {
      ok: false,
      response: adminError("bad_request", "Please enter the app's name.", 400),
    };
  }
  const appName = sanitizeSingleLine(rawAppName);
  if (appName.length === 0) {
    return {
      ok: false,
      response: adminError("bad_request", "Please enter the app's name.", 400),
    };
  }
  if (appName.length > APP_SUGGESTION_MAX_NAME_CHARS) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `App name must be ${APP_SUGGESTION_MAX_NAME_CHARS} characters or fewer.`,
        400,
      ),
    };
  }

  const rawHomepageUrl = body.homepageUrl;
  if (typeof rawHomepageUrl !== "string") {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Please enter the app's homepage or repository URL.",
        400,
      ),
    };
  }
  const trimmedUrl = rawHomepageUrl.trim();
  if (trimmedUrl.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Please enter the app's homepage or repository URL.",
        400,
      ),
    };
  }
  if (trimmedUrl.length > APP_SUGGESTION_MAX_URL_CHARS) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Homepage URL must be ${APP_SUGGESTION_MAX_URL_CHARS} characters or fewer.`,
        400,
      ),
    };
  }
  const homepageUrl = parseHttpUrl(trimmedUrl);
  if (homepageUrl === null) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Homepage URL must be a valid http:// or https:// link.",
        400,
      ),
    };
  }

  const rawWhatsCool = body.whatsCool;
  if (typeof rawWhatsCool !== "string") {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Please tell us what's cool about this app.",
        400,
      ),
    };
  }
  const whatsCool = sanitizeMultiline(rawWhatsCool);
  if (whatsCool.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Please tell us what's cool about this app.",
        400,
      ),
    };
  }
  if (whatsCool.length > APP_SUGGESTION_MAX_DESCRIPTION_CHARS) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Description must be ${APP_SUGGESTION_MAX_DESCRIPTION_CHARS} characters or fewer.`,
        400,
      ),
    };
  }

  return {
    ok: true,
    value: {
      honeypotTripped: false,
      appName,
      homepageUrl,
      whatsCool,
    },
  };
}

function respondCreated(
  request: Request,
  isFormEncoded: boolean,
  payload: SubmitAppSuggestionResponse,
): Response {
  const accept = (request.headers.get("Accept") ?? "").toLowerCase();
  if (
    isFormEncoded &&
    accept.includes("text/html") &&
    !accept.includes("application/json")
  ) {
    return new Response(null, {
      status: 303,
      headers: {
        Location: "/suggest?submitted=1",
        "Cache-Control": "no-store",
      },
    });
  }
  return adminJson(payload, 201);
}

function parseHttpUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.hostname.length === 0) {
    return null;
  }
  return parsed.toString();
}

function sanitizeSingleLine(raw: string): string {
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    cleaned += code < 0x20 || code === 0x7f ? " " : raw[i];
  }
  return cleaned.replaceAll(WHITESPACE_RUN_PATTERN, " ").trim();
}

function sanitizeMultiline(raw: string): string {
  const normalizedNewlines = raw
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n");
  let cleaned = "";
  for (let i = 0; i < normalizedNewlines.length; i += 1) {
    const code = normalizedNewlines.charCodeAt(i);
    if (code === 0x0a || code === 0x09 || (code >= 0x20 && code !== 0x7f)) {
      cleaned += normalizedNewlines[i];
    }
  }
  return cleaned.trim();
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return value.slice(0, maxChars);
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
