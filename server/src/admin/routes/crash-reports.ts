import type {
  CrashKind,
  DeleteCrashReportResponse,
  GetCrashReportResponse,
  ListCrashReportsResponse,
} from "@tshop/shared";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  nowIso,
  parseLimitParam,
  parsePositiveIntParam,
  queryAll,
  queryOne,
} from "../http";
import type { ParseResult } from "../http";
import { mapCrashReportRow, mapCrashReportSummaryRow } from "../mappers";
import type { CrashReportDbRow, CrashReportSummaryDbRow } from "../mappers";

const DEFAULT_CRASH_REPORTS_LIMIT = 50;
const MAX_CRASH_REPORTS_LIMIT = 200;
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const SELECT_CRASH_REPORT_BY_ID_SQL = `SELECT *
FROM crash_reports
WHERE id = ?
LIMIT 1`;

const DELETE_CRASH_REPORT_BY_ID_SQL = `DELETE FROM crash_reports
WHERE id = ?`;

const SUMMARY_SELECT_COLUMNS = `id,
  crash_kind,
  error_summary,
  error_message,
  CASE WHEN stack_trace IS NOT NULL AND length(stack_trace) > 0 THEN 1 ELSE 0 END AS has_stack_trace,
  CASE WHEN logcat IS NOT NULL AND length(logcat) > 0 THEN 1 ELSE 0 END AS has_logcat,
  COALESCE(length(CAST(logcat AS BLOB)), 0) AS logcat_bytes,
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
  created_at`;

/**
 * Lists voluntary crash reports with filtering and cursor pagination (`GET /api/admin/crash-reports`).
 */
export async function handleCrashReportsCollection(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const url = new URL(request.url);
  const limitResult = parseLimitParam(
    url.searchParams.get("limit"),
    DEFAULT_CRASH_REPORTS_LIMIT,
    MAX_CRASH_REPORTS_LIMIT,
  );
  if (!limitResult.ok) {
    return limitResult.response;
  }

  const cursorResult = parseOptionalCursorParam(url.searchParams.get("cursor"));
  if (!cursorResult.ok) {
    return cursorResult.response;
  }

  const crashKindParam = url.searchParams.get("crashKind")?.trim() ?? "";
  const channelParam = url.searchParams.get("channel")?.trim() ?? "";
  const versionCodeParam = url.searchParams.get("appVersionCode")?.trim() ?? "";
  const searchParam = url.searchParams.get("search")?.trim() ?? "";
  const sinceParam = url.searchParams.get("since")?.trim() ?? "";
  const untilParam = url.searchParams.get("until")?.trim() ?? "";

  const sinceResult = parseOptionalTimestampBound(sinceParam, "since", "start");
  if (!sinceResult.ok) {
    return sinceResult.response;
  }
  const untilResult = parseOptionalTimestampBound(untilParam, "until", "end");
  if (!untilResult.ok) {
    return untilResult.response;
  }
  if (
    sinceResult.value !== null &&
    untilResult.value !== null &&
    sinceResult.value > untilResult.value
  ) {
    return adminError(
      "bad_request",
      `Invalid time range: since (${sinceResult.value}) must be <= until (${untilResult.value}).`,
      400,
    );
  }

  const filterConditions: Array<string> = [];
  const filterParams: Array<unknown> = [];

  if (crashKindParam.length > 0) {
    const parsedKind = parseCrashKindFilter(crashKindParam);
    if (!parsedKind.ok) {
      return parsedKind.response;
    }
    filterConditions.push("crash_kind = ?");
    filterParams.push(parsedKind.value);
  }

  if (channelParam.length > 0) {
    filterConditions.push("channel = ?");
    filterParams.push(channelParam);
  }

  if (versionCodeParam.length > 0) {
    const parsedVersionCode = parsePositiveIntParam(versionCodeParam);
    if (parsedVersionCode === null) {
      return adminError(
        "bad_request",
        `Invalid appVersionCode "${versionCodeParam}". Expected a positive integer.`,
        400,
      );
    }
    filterConditions.push("app_version_code = ?");
    filterParams.push(parsedVersionCode);
  }

  if (searchParam.length > 0) {
    const likePattern = `%${escapeLikePattern(searchParam)}%`;
    filterConditions.push(
      String.raw`(error_summary LIKE ? ESCAPE '\' OR error_message LIKE ? ESCAPE '\' OR COALESCE(device_model, '') LIKE ? ESCAPE '\' OR COALESCE(app_package_name, '') LIKE ? ESCAPE '\')`,
    );
    filterParams.push(likePattern, likePattern, likePattern, likePattern);
  }

  if (sinceResult.value !== null) {
    filterConditions.push("created_at >= ?");
    filterParams.push(sinceResult.value);
  }

  if (untilResult.value !== null) {
    filterConditions.push("created_at <= ?");
    filterParams.push(untilResult.value);
  }

  const countWhereClause =
    filterConditions.length > 0
      ? `WHERE ${filterConditions.join(" AND ")}`
      : "";

  const pageConditions = [...filterConditions];
  const pageParams = [...filterParams];

  if (cursorResult.value !== null) {
    const cursorRow = await queryOne<{ created_at: string; id: number }>(
      env.CATALOG_DB,
      "SELECT created_at, id FROM crash_reports WHERE id = ? LIMIT 1",
      [cursorResult.value],
    );
    if (cursorRow !== null) {
      pageConditions.push("(created_at < ? OR (created_at = ? AND id < ?))");
      pageParams.push(cursorRow.created_at, cursorRow.created_at, cursorRow.id);
    } else {
      pageConditions.push("id < ?");
      pageParams.push(cursorResult.value);
    }
  }

  const pageWhereClause =
    pageConditions.length > 0 ? `WHERE ${pageConditions.join(" AND ")}` : "";
  pageParams.push(limitResult.value + 1);

  const [countRow, rows] = await Promise.all([
    queryOne<{ count: number }>(
      env.CATALOG_DB,
      `SELECT COUNT(*) AS count FROM crash_reports ${countWhereClause}`,
      filterParams,
    ),
    queryAll<CrashReportSummaryDbRow>(
      env.CATALOG_DB,
      `SELECT ${SUMMARY_SELECT_COLUMNS} FROM crash_reports ${pageWhereClause} ORDER BY created_at DESC, id DESC LIMIT ?`,
      pageParams,
    ),
  ]);

  const hasMore = rows.length > limitResult.value;
  const page = hasMore ? rows.slice(0, limitResult.value) : rows;
  const crashReports = page.map(mapCrashReportSummaryRow);
  const nextCursor = hasMore ? (crashReports.at(-1)?.id ?? null) : null;

  const payload: ListCrashReportsResponse = {
    crashReports,
    totalCount: Number(countRow?.count ?? 0),
    nextCursor,
  };
  return adminJson(payload, 200);
}

/**
 * Reads or deletes a single crash report (`GET` / `DELETE /api/admin/crash-reports/:id`).
 */
export async function handleCrashReportItem(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  crashReportId: number,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return getCrashReportItem(env, crashReportId);
    case "DELETE":
      return deleteCrashReportItem(env, auth, crashReportId);
    default:
      return adminMethodNotAllowed("GET, DELETE");
  }
}

async function getCrashReportItem(
  env: AdminEnv,
  crashReportId: number,
): Promise<Response> {
  const row = await queryOne<CrashReportDbRow>(
    env.CATALOG_DB,
    SELECT_CRASH_REPORT_BY_ID_SQL,
    [crashReportId],
  );
  if (row === null) {
    return adminError(
      "not_found",
      `Crash report ${crashReportId} not found.`,
      404,
    );
  }

  const payload: GetCrashReportResponse = {
    crashReport: mapCrashReportRow(row),
  };
  return adminJson(payload, 200);
}

async function deleteCrashReportItem(
  env: AdminEnv,
  auth: AuthContext,
  crashReportId: number,
): Promise<Response> {
  const existing = await queryOne<CrashReportDbRow>(
    env.CATALOG_DB,
    SELECT_CRASH_REPORT_BY_ID_SQL,
    [crashReportId],
  );
  if (existing === null) {
    return adminError(
      "not_found",
      `Crash report ${crashReportId} not found.`,
      404,
    );
  }

  await executeSql(env.CATALOG_DB, DELETE_CRASH_REPORT_BY_ID_SQL, [
    crashReportId,
  ]);

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "crash_report.delete",
    targetType: "crash_report",
    targetId: String(crashReportId),
    diff: {
      crashKind: existing.crash_kind,
      errorSummary: existing.error_summary,
      appVersionCode: existing.app_version_code,
    },
    createdAt: nowIso(),
  });

  const payload: DeleteCrashReportResponse = {
    deleted: true,
    id: crashReportId,
  };
  return adminJson(payload, 200);
}

function parseCrashKindFilter(value: string): ParseResult<CrashKind> {
  switch (value) {
    case "flutter":
    case "dart":
    case "android":
    case "unknown":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Invalid crashKind "${value}". Expected one of: flutter, dart, android, unknown.`,
          400,
        ),
      };
  }
}

function parseOptionalCursorParam(
  raw: string | null,
): ParseResult<number | null> {
  if (raw === null || raw.trim().length === 0) {
    return { ok: true, value: null };
  }
  const parsed = parsePositiveIntParam(raw.trim());
  if (parsed === null) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Invalid cursor "${raw}". Expected a positive integer.`,
        400,
      ),
    };
  }
  return { ok: true, value: parsed };
}

function escapeLikePattern(value: string): string {
  return value
    .replaceAll("\\", String.raw`\\`)
    .replaceAll("%", String.raw`\%`)
    .replaceAll("_", String.raw`\_`);
}

function parseOptionalTimestampBound(
  raw: string,
  field: "since" | "until",
  boundary: "start" | "end",
): ParseResult<string | null> {
  if (raw.length === 0) {
    return { ok: true, value: null };
  }
  const normalizedInput = ISO_DATE_ONLY_PATTERN.test(raw)
    ? boundary === "start"
      ? `${raw}T00:00:00.000Z`
      : `${raw}T23:59:59.999Z`
    : raw;
  const parsedMs = Date.parse(normalizedInput);
  if (Number.isNaN(parsedMs)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Invalid ${field} timestamp "${raw}". Expected an ISO-8601 timestamp or YYYY-MM-DD date.`,
        400,
      ),
    };
  }
  return { ok: true, value: new Date(parsedMs).toISOString() };
}
