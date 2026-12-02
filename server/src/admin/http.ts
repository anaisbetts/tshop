import type {
  AdminApiErrorBody,
  AdminErrorCode,
  CategoryId,
  JsonObject,
  JsonValue,
  Localized,
} from "@tshop/shared";
import {
  isValidCategoryId,
  normalizeLocalizedString,
  normalizeLocalizedStringArray,
} from "@tshop/shared";
import { jsonResponse } from "../http";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const POSITIVE_INT_PATTERN = /^\d+$/;

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; response: Response };

export function adminJson(
  body: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(NO_STORE_HEADERS);
  if (extraHeaders !== undefined) {
    const merged = new Headers(extraHeaders);
    merged.forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return jsonResponse(body, status, headers);
}

export function adminError(
  error: AdminErrorCode,
  message: string,
  status: number,
  details?: JsonObject,
): Response {
  const body: AdminApiErrorBody =
    details === undefined ? { error, message } : { error, message, details };
  return adminJson(body, status);
}

export function adminMethodNotAllowed(allow: string): Response {
  const body: AdminApiErrorBody = {
    error: "method_not_allowed",
    message: `Method not allowed. Allowed: ${allow}.`,
  };
  return adminJson(body, 405, { Allow: allow });
}

export async function parseJsonObjectBody(
  request: Request,
): Promise<ParseResult<JsonObject>> {
  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: adminError("bad_request", "Failed to read request body.", 400),
    };
  }

  if (rawText.trim().length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        "Request body must not be empty.",
        400,
      ),
    };
  }

  return parseJsonObjectText(rawText);
}

export async function parseOptionalJsonObjectBody(
  request: Request,
): Promise<ParseResult<JsonObject>> {
  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: adminError("bad_request", "Failed to read request body.", 400),
    };
  }

  if (rawText.trim().length === 0) {
    return { ok: true, value: {} };
  }

  return parseJsonObjectText(rawText);
}

export async function queryAll<T>(
  db: D1Database,
  sql: string,
  params: ReadonlyArray<unknown> = [],
): Promise<Array<T>> {
  const statement = db.prepare(sql);
  const bound = params.length > 0 ? statement.bind(...params) : statement;
  const result = await bound.all<T>();
  return result.results;
}

export async function queryOne<T>(
  db: D1Database,
  sql: string,
  params: ReadonlyArray<unknown> = [],
): Promise<T | null> {
  const rows = await queryAll<T>(db, sql, params);
  return rows[0] ?? null;
}

export async function executeSql(
  db: D1Database,
  sql: string,
  params: ReadonlyArray<unknown> = [],
): Promise<void> {
  const statement = db.prepare(sql);
  const bound = params.length > 0 ? statement.bind(...params) : statement;
  await bound.run();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function addDaysIso(isoTimestamp: string, days: number): string {
  const ms = Date.parse(isoTimestamp);
  return new Date(ms + days * 24 * 60 * 60 * 1000).toISOString();
}

export function parsePositiveIntParam(raw: string): number | null {
  if (!POSITIVE_INT_PATTERN.test(raw)) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

export function parseLimitParam(
  raw: string | null,
  defaultLimit: number,
  maxLimit: number,
): ParseResult<number> {
  if (raw === null || raw.trim().length === 0) {
    return { ok: true, value: defaultLimit };
  }
  const parsed = parsePositiveIntParam(raw.trim());
  if (parsed === null) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Invalid limit parameter "${raw}".`,
        400,
      ),
    };
  }
  return { ok: true, value: Math.min(parsed, maxLimit) };
}

export function readRequiredString(
  obj: JsonObject,
  field: string,
): ParseResult<string> {
  const value = obj[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a non-empty string.`,
        400,
      ),
    };
  }
  return { ok: true, value: value.trim() };
}

export function readRequiredReason(
  obj: JsonObject,
  field = "reason",
): ParseResult<string> {
  const value = obj[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    return {
      ok: false,
      response: adminError(
        "reason_required",
        `A non-empty "${field}" is required for this operation.`,
        400,
      ),
    };
  }
  return { ok: true, value: value.trim() };
}

export function readOptionalString(
  obj: JsonObject,
  field: string,
): ParseResult<string | undefined> {
  const value = obj[field];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a string.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function readOptionalNullableString(
  obj: JsonObject,
  field: string,
): ParseResult<string | null | undefined> {
  const value = obj[field];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a string or null.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function readRequiredInt(
  obj: JsonObject,
  field: string,
  min?: number,
): ParseResult<number> {
  const value = obj[field];
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    (min !== undefined && value < min)
  ) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be an integer${min !== undefined ? ` >= ${min}` : ""}.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function readOptionalInt(
  obj: JsonObject,
  field: string,
  min?: number,
): ParseResult<number | undefined> {
  const value = obj[field];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    (min !== undefined && value < min)
  ) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be an integer${min !== undefined ? ` >= ${min}` : ""}.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function readOptionalNumber(
  obj: JsonObject,
  field: string,
): ParseResult<number | undefined> {
  const value = obj[field];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a finite number.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function readOptionalBoolean(
  obj: JsonObject,
  field: string,
): ParseResult<boolean | undefined> {
  const value = obj[field];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "boolean") {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a boolean.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function readStringArray(
  value: unknown,
  field: string,
): ParseResult<Array<string>> {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be an array of strings.`,
        400,
      ),
    };
  }
  return { ok: true, value: [...value] };
}

export function readLocalizedString(
  value: unknown,
  field: string,
): ParseResult<Localized> {
  if (typeof value === "string") {
    if (value.trim().length === 0) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "${field}" must not be empty.`,
          400,
        ),
      };
    }
    return { ok: true, value: normalizeLocalizedString(value) };
  }

  if (!isPlainObject(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a localized object with a non-empty "en" string.`,
        400,
      ),
    };
  }

  const enValue = value.en;
  if (typeof enValue !== "string" || enValue.trim().length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}.en" must be a non-empty string.`,
        400,
      ),
    };
  }

  const normalized: Localized = { en: enValue };
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string") {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "${field}.${key}" must be a string.`,
          400,
        ),
      };
    }
    normalized[key] = entry;
  }
  return { ok: true, value: normalized };
}

export function readLocalizedStringArray(
  value: unknown,
  field: string,
  allowEmptyEn = false,
): ParseResult<Localized<Array<string>>> {
  if (Array.isArray(value)) {
    const parsedArr = readStringArray(value, field);
    if (!parsedArr.ok) {
      return parsedArr;
    }
    if (!allowEmptyEn && parsedArr.value.length === 0) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "${field}" must contain at least one entry.`,
          400,
        ),
      };
    }
    return { ok: true, value: normalizeLocalizedStringArray(parsedArr.value) };
  }

  if (!isPlainObject(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a localized string-array object with "en".`,
        400,
      ),
    };
  }

  const enParsed = readStringArray(value.en, `${field}.en`);
  if (!enParsed.ok) {
    return enParsed;
  }
  if (!allowEmptyEn && enParsed.value.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}.en" must contain at least one entry.`,
        400,
      ),
    };
  }

  const normalized: Localized<Array<string>> = { en: enParsed.value };
  for (const [key, entry] of Object.entries(value)) {
    const parsed = readStringArray(entry, `${field}.${key}`);
    if (!parsed.ok) {
      return parsed;
    }
    normalized[key] = parsed.value;
  }
  return { ok: true, value: normalized };
}

export function readBackdropColors(
  value: unknown,
  field = "backdropColors",
): ParseResult<[string] | [string, string]> {
  const parsed = readStringArray(value, field);
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.value.length === 1 && parsed.value[0].trim().length > 0) {
    return { ok: true, value: [parsed.value[0]] };
  }
  if (
    parsed.value.length === 2 &&
    parsed.value[0].trim().length > 0 &&
    parsed.value[1].trim().length > 0
  ) {
    return { ok: true, value: [parsed.value[0], parsed.value[1]] };
  }
  return {
    ok: false,
    response: adminError(
      "bad_request",
      `Field "${field}" must contain 1 or 2 non-empty color strings.`,
      400,
    ),
  };
}

export function readCategoryId(
  value: unknown,
  field = "primaryCategory",
): ParseResult<CategoryId> {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (isValidCategoryId(trimmed)) {
      return { ok: true, value: trimmed };
    }
  }
  return {
    ok: false,
    response: adminError(
      "bad_request",
      `Field "${field}" must be a lowercase slug category ID (e.g. "emulators", "pc-emulation").`,
      400,
    ),
  };
}

export function readJsonObjectField(
  value: unknown,
  field: string,
): ParseResult<JsonObject> {
  if (!isJsonObjectValue(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a JSON object.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

export function isPlainObject(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(isJsonValue)
  );
}

export function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }
  if (typeof value === "object") {
    return Object.values(value).every(isJsonValue);
  }
  return false;
}

export function isJsonObjectValue(value: unknown): value is JsonObject {
  return isPlainObject(value);
}

export function decodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function toJsonObject(value: unknown): JsonObject {
  const serialized = JSON.stringify(value);
  const parsed: unknown = JSON.parse(serialized);
  if (isJsonObjectValue(parsed)) {
    return parsed;
  }
  return { value: isJsonValue(parsed) ? parsed : String(value) };
}

function parseJsonObjectText(rawText: string): ParseResult<JsonObject> {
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
