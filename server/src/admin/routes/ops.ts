import type {
  AdminCliToken,
  AdminOverviewResponse,
  AlertSeverity,
  AlertStatus,
  CliTokenStatus,
  CreateCapabilityTagResponse,
  CreateClientReleaseResponse,
  DegradeMode,
  DeleteCapabilityTagResponse,
  GcCandidate,
  GetDegradeSettingsResponse,
  ListAlertsResponse,
  ListAuditLogResponse,
  ListCapabilityTagsResponse,
  ListClientReleasesResponse,
  ListPublishHistoryResponse,
  ListTokensResponse,
  RevokeTokenResponse,
  RunGcResponse,
  SetCurrentClientReleaseResponse,
  StoreRuntimeSettings,
  UpdateAlertResponse,
  UpdateCapabilityTagResponse,
  UpdateDegradeSettingsResponse,
} from "@tshop/shared";
import { isValidSha256 } from "@tshop/shared";
import { writeCurrentClientApkPointer } from "../../routes/apk";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  nowIso,
  parseJsonObjectBody,
  parseLimitParam,
  parseOptionalJsonObjectBody,
  parsePositiveIntParam,
  queryAll,
  queryOne,
  readLocalizedString,
  readLocalizedStringArray,
  readOptionalBoolean,
  readOptionalNullableString,
  readOptionalString,
  readRequiredInt,
  readRequiredReason,
  readRequiredString,
  toJsonObject,
} from "../http";
import type { ParseResult } from "../http";
import {
  STORE_RUNTIME_SETTINGS_KEY,
  loadStoreRuntimeSettings,
  mapAuditLogRow,
  mapCapabilityTagRow,
  mapClientReleaseRow,
  mapOpsAlertRow,
  mapPublishHistoryRow,
  resolveActiveApkBaseUrl,
} from "../mappers";
import type {
  AuditLogDbRow,
  CapabilityTagDbRow,
  ClientReleaseDbRow,
  OpsAlertDbRow,
  PublishHistoryDbRow,
} from "../mappers";

const CAPABILITY_TAG_PATTERN = /^[a-z0-9][a-z0-9.:_-]{0,63}$/;
const DEFAULT_HISTORY_LIMIT = 20;
const DEFAULT_AUDIT_LIMIT = 50;
const DEFAULT_ALERTS_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

const SELECT_CAPABILITY_TAGS_SQL = `SELECT *
FROM capability_tags
ORDER BY tag ASC`;

const SELECT_CAPABILITY_TAG_BY_NAME_SQL = `SELECT *
FROM capability_tags
WHERE tag = ?
LIMIT 1`;

const INSERT_CAPABILITY_TAG_SQL = `INSERT INTO capability_tags (
  tag,
  label_i18n,
  min_client_version_code,
  created_at
) VALUES (?, ?, ?, ?)
RETURNING *`;

const SELECT_APP_CAPABILITIES_SQL = `SELECT package_name, capabilities
FROM apps`;

const SELECT_CLIENT_RELEASES_SQL = `SELECT *
FROM client_releases
ORDER BY version_code DESC`;

const SELECT_CLIENT_RELEASE_BY_VC_SQL = `SELECT *
FROM client_releases
WHERE version_code = ?
LIMIT 1`;

const INSERT_CLIENT_RELEASE_SQL = `INSERT INTO client_releases (
  version_code,
  version_name,
  released_at,
  changelog_i18n,
  sha256,
  size_bytes,
  min_sdk,
  upstream_url,
  r2_key,
  is_current,
  min_supported_version_code
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *`;

const UNSET_CURRENT_CLIENT_RELEASES_SQL = `UPDATE client_releases
SET is_current = 0
WHERE is_current = 1`;

const SET_CURRENT_CLIENT_RELEASE_SQL = `UPDATE client_releases
SET is_current = 1
WHERE version_code = ?
RETURNING *`;

const UPSERT_STORE_SETTINGS_SQL = `INSERT INTO store_settings (
  key,
  value_json,
  updated_by,
  updated_at
) VALUES (?, ?, ?, ?)
ON CONFLICT(key) DO UPDATE SET
  value_json = excluded.value_json,
  updated_by = excluded.updated_by,
  updated_at = excluded.updated_at`;

const SELECT_GC_CANDIDATES_SQL = `SELECT
  rv.id AS variant_id,
  rv.release_id,
  r.package_name,
  rv.sha256,
  rv.r2_key,
  rv.r2_gc_after
FROM release_variants rv
JOIN releases r ON r.id = rv.release_id
JOIN apps a ON a.package_name = r.package_name
WHERE rv.r2_present = 1
  AND rv.r2_gc_after IS NOT NULL
  AND rv.r2_gc_after <= ?
  AND (a.approved_release_id IS NULL OR rv.release_id != a.approved_release_id)
  AND (a.previous_release_id IS NULL OR rv.release_id != a.previous_release_id)
ORDER BY rv.r2_gc_after ASC, rv.id ASC`;

const SELECT_ALL_PRESENT_VARIANT_KEYS_SQL = `SELECT id, r2_key
FROM release_variants
WHERE r2_present = 1`;

const SELECT_ALL_CLIENT_RELEASE_KEYS_SQL = `SELECT r2_key
FROM client_releases`;

const MARK_VARIANT_GC_DELETED_SQL = `UPDATE release_variants
SET r2_present = 0
WHERE id = ?`;

const SELECT_ALERT_BY_ID_SQL = `SELECT *
FROM ops_alerts
WHERE id = ?
LIMIT 1`;

const UPDATE_ALERT_STATUS_SQL = `UPDATE ops_alerts
SET status = ?, resolved_at = ?
WHERE id = ?
RETURNING *`;

const SELECT_CLI_TOKENS_SQL = `SELECT id, actor, label, created_at, expires_at, last_used_at, revoked_at
FROM cli_tokens
ORDER BY created_at DESC`;

const SELECT_CLI_TOKEN_BY_ID_SQL = `SELECT id, actor, label, created_at, expires_at, last_used_at, revoked_at
FROM cli_tokens
WHERE id = ?
LIMIT 1`;

const REVOKE_CLI_TOKEN_BY_ID_SQL = `UPDATE cli_tokens
SET revoked_at = ?
WHERE id = ?
  AND revoked_at IS NULL
RETURNING id`;

const NON_PUBLISH_AUDIT_MUTATION_ACTIONS = new Set([
  "publish.receipt",
  "auth.cli_token_issued",
  "auth.cli_token_revoked",
  "gc.run",
  "alert.update",
]);

interface GcCandidateDbRow {
  variant_id: number;
  release_id: number;
  package_name: string;
  sha256: string;
  r2_key: string;
  r2_gc_after: string;
}

interface CliTokenListDbRow {
  id: string;
  actor: string;
  label: string | null;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export async function handleOverview(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const [
    appCounts,
    quarantinedRow,
    alertCounts,
    latestPublishRow,
    latestAuditRows,
  ] = await Promise.all([
    queryAll<{ status: string; count: number }>(
      env.CATALOG_DB,
      "SELECT status, COUNT(*) AS count FROM apps GROUP BY status",
    ),
    queryOne<{ count: number }>(
      env.CATALOG_DB,
      "SELECT COUNT(*) AS count FROM releases WHERE state = 'quarantined'",
    ),
    queryAll<{ severity: string; count: number }>(
      env.CATALOG_DB,
      "SELECT severity, COUNT(*) AS count FROM ops_alerts WHERE status != 'resolved' GROUP BY severity",
    ),
    queryOne<PublishHistoryDbRow>(
      env.CATALOG_DB,
      "SELECT * FROM publish_history ORDER BY generated_at DESC, id DESC LIMIT 1",
    ),
    queryAll<{ action: string; created_at: string }>(
      env.CATALOG_DB,
      "SELECT action, created_at FROM audit_log ORDER BY created_at DESC, id DESC LIMIT 50",
    ),
  ]);

  let published = 0;
  let draft = 0;
  let delisted = 0;
  for (const row of appCounts) {
    const count = Number(row.count);
    if (row.status === "published") {
      published = count;
    } else if (row.status === "draft") {
      draft = count;
    } else if (row.status === "delisted") {
      delisted = count;
    }
  }

  let critical = 0;
  let warning = 0;
  let info = 0;
  for (const row of alertCounts) {
    const count = Number(row.count);
    if (row.severity === "critical") {
      critical = count;
    } else if (row.severity === "warning") {
      warning = count;
    } else if (row.severity === "info") {
      info = count;
    }
  }

  const latestPublish =
    latestPublishRow === null ? null : mapPublishHistoryRow(latestPublishRow);
  const latestMutationRow = latestAuditRows.find(
    (row) => !NON_PUBLISH_AUDIT_MUTATION_ACTIONS.has(row.action),
  );
  const latestMutationAt = latestMutationRow?.created_at ?? null;
  const hasUnpublishedChanges =
    latestPublish === null
      ? published > 0 || latestMutationAt !== null
      : latestMutationAt !== null &&
        latestMutationAt > latestPublish.generatedAt;

  const payload: AdminOverviewResponse = {
    apps: {
      total: published + draft + delisted,
      published,
      draft,
      delisted,
    },
    quarantinedReleasesCount: Number(quarantinedRow?.count ?? 0),
    openAlerts: {
      total: critical + warning + info,
      critical,
      warning,
      info,
    },
    latestPublish,
    latestMutationAt,
    hasUnpublishedChanges,
  };
  return adminJson(payload, 200);
}

export async function handleTokensCollection(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const url = new URL(request.url);
  const includeRevokedParam = url.searchParams.get("includeRevoked");
  const includeRevoked =
    includeRevokedParam === "1" ||
    includeRevokedParam?.toLowerCase() === "true";

  const rows = await queryAll<CliTokenListDbRow>(
    env.CATALOG_DB,
    SELECT_CLI_TOKENS_SQL,
  );
  const now = nowIso();
  const tokens: Array<AdminCliToken> = [];
  for (const row of rows) {
    const status: CliTokenStatus =
      row.revoked_at !== null
        ? "revoked"
        : row.expires_at <= now
          ? "expired"
          : "active";
    if (!includeRevoked && status === "revoked") {
      continue;
    }
    tokens.push({
      id: row.id,
      actor: row.actor,
      label: row.label,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
      status,
    });
  }

  const payload: ListTokensResponse = { tokens };
  return adminJson(payload, 200);
}

export async function handleRevokeToken(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  tokenId: string,
): Promise<Response> {
  if (request.method !== "DELETE") {
    return adminMethodNotAllowed("DELETE");
  }

  const existing = await queryOne<CliTokenListDbRow>(
    env.CATALOG_DB,
    SELECT_CLI_TOKEN_BY_ID_SQL,
    [tokenId],
  );
  if (existing === null) {
    return adminError("not_found", `CLI token "${tokenId}" not found.`, 404);
  }

  const now = nowIso();
  if (existing.revoked_at === null) {
    await queryOne<{ id: string }>(env.CATALOG_DB, REVOKE_CLI_TOKEN_BY_ID_SQL, [
      now,
      tokenId,
    ]);
    await recordAuditLog(env.CATALOG_DB, {
      actor: auth.actor,
      action: "auth.cli_token_revoked",
      targetType: "cli_token",
      targetId: tokenId,
      diff: {
        revokedActor: existing.actor,
        label: existing.label,
      },
      createdAt: now,
    });
  }

  const payload: RevokeTokenResponse = { revoked: true, tokenId };
  return adminJson(payload, 200);
}

export async function handleCapabilityTagsCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listCapabilityTags(env);
    case "POST":
      return createCapabilityTag(request, env, auth);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handleCapabilityTagItem(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  tag: string,
): Promise<Response> {
  switch (request.method) {
    case "PATCH":
      return updateCapabilityTag(request, env, auth, tag);
    case "DELETE":
      return deleteCapabilityTag(env, auth, tag);
    default:
      return adminMethodNotAllowed("PATCH, DELETE");
  }
}

async function updateCapabilityTag(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  tag: string,
): Promise<Response> {
  const existing = await queryOne<CapabilityTagDbRow>(
    env.CATALOG_DB,
    SELECT_CAPABILITY_TAG_BY_NAME_SQL,
    [tag],
  );
  if (existing === null) {
    return adminError("not_found", `Capability tag "${tag}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const assignments: Array<string> = [];
  const params: Array<unknown> = [];

  if (body.label !== undefined) {
    const labelResult = readLocalizedString(body.label, "label");
    if (!labelResult.ok) {
      return labelResult.response;
    }
    assignments.push("label_i18n = ?");
    params.push(JSON.stringify(labelResult.value));
  }

  if (body.minClientVersionCode !== undefined) {
    const minClientResult = readRequiredInt(body, "minClientVersionCode", 1);
    if (!minClientResult.ok) {
      return minClientResult.response;
    }
    assignments.push("min_client_version_code = ?");
    params.push(minClientResult.value);
  }

  if (assignments.length === 0) {
    return adminError(
      "bad_request",
      'Provide at least one of "label" or "minClientVersionCode" to update.',
      400,
    );
  }

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  params.push(tag);
  const updated = await queryOne<CapabilityTagDbRow>(
    env.CATALOG_DB,
    `UPDATE capability_tags SET ${assignments.join(", ")} WHERE tag = ? RETURNING *`,
    params,
  );
  if (updated === null) {
    return adminError(
      "internal_error",
      "Failed to update capability tag.",
      500,
    );
  }

  const before = mapCapabilityTagRow(existing);
  const capabilityTag = mapCapabilityTagRow(updated);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "capability_tag.update",
    targetType: "capability_tag",
    targetId: tag,
    reason: trimmedReason,
    diff: {
      before: toJsonObject(before),
      after: toJsonObject(capabilityTag),
    },
  });

  const payload: UpdateCapabilityTagResponse = { capabilityTag };
  return adminJson(payload, 200);
}

async function deleteCapabilityTag(
  env: AdminEnv,
  auth: AuthContext,
  tag: string,
): Promise<Response> {
  const existing = await queryOne<CapabilityTagDbRow>(
    env.CATALOG_DB,
    SELECT_CAPABILITY_TAG_BY_NAME_SQL,
    [tag],
  );
  if (existing === null) {
    return adminError("not_found", `Capability tag "${tag}" not found.`, 404);
  }

  const appRows = await queryAll<{
    package_name: string;
    capabilities: string;
  }>(env.CATALOG_DB, SELECT_APP_CAPABILITIES_SQL);
  const referencingApps: Array<string> = [];
  for (const row of appRows) {
    try {
      const parsed: unknown = JSON.parse(row.capabilities);
      if (Array.isArray(parsed) && parsed.includes(tag)) {
        referencingApps.push(row.package_name);
      }
    } catch {
      continue;
    }
  }

  if (referencingApps.length > 0) {
    return adminError(
      "conflict",
      `Capability tag "${tag}" is still referenced by: ${referencingApps.join(", ")}.`,
      409,
      { referencingApps },
    );
  }

  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM capability_tags WHERE tag = ?",
    [tag],
  );

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "capability_tag.delete",
    targetType: "capability_tag",
    targetId: tag,
  });

  const payload: DeleteCapabilityTagResponse = { deleted: true, tag };
  return adminJson(payload, 200);
}

export async function handleClientReleasesCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listClientReleases(env);
    case "POST":
      return createClientRelease(request, env, auth);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handleSetCurrentClientRelease(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  versionCode: number,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const existing = await queryOne<ClientReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_CLIENT_RELEASE_BY_VC_SQL,
    [versionCode],
  );
  if (existing === null) {
    return adminError(
      "not_found",
      `Client release versionCode ${versionCode} not found.`,
      404,
    );
  }

  await executeSql(env.CATALOG_DB, UNSET_CURRENT_CLIENT_RELEASES_SQL);
  const updated = await queryOne<ClientReleaseDbRow>(
    env.CATALOG_DB,
    SET_CURRENT_CLIENT_RELEASE_SQL,
    [versionCode],
  );
  if (updated === null) {
    return adminError(
      "internal_error",
      "Failed to set current client release.",
      500,
    );
  }

  const clientRelease = mapClientReleaseRow(updated);
  await writeCurrentClientApkPointer(env.APKS_BUCKET, {
    sha256: clientRelease.sha256,
    versionCode: clientRelease.versionCode,
    versionName: clientRelease.versionName,
  });
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "client_release.set_current",
    targetType: "client_release",
    targetId: String(versionCode),
    diff: {
      versionCode: clientRelease.versionCode,
      versionName: clientRelease.versionName,
    },
  });

  const payload: SetCurrentClientReleaseResponse = { clientRelease };
  return adminJson(payload, 200);
}

export async function handleDegradeSettings(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return getDegradeSettings(env);
    case "PUT":
      return updateDegradeSettings(request, env, auth);
    default:
      return adminMethodNotAllowed("GET, PUT");
  }
}

export async function handleRunGc(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseOptionalJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const dryRunResult = readOptionalBoolean(bodyResult.value, "dryRun");
  if (!dryRunResult.ok) {
    return dryRunResult.response;
  }
  const dryRun = dryRunResult.value === true;

  const now = nowIso();
  const candidateRows = await queryAll<GcCandidateDbRow>(
    env.CATALOG_DB,
    SELECT_GC_CANDIDATES_SQL,
    [now],
  );

  const candidates: Array<GcCandidate> = candidateRows.map((row) => ({
    variantId: Number(row.variant_id),
    releaseId: Number(row.release_id),
    packageName: row.package_name,
    sha256: row.sha256,
    r2Key: row.r2_key,
    r2GcAfter: row.r2_gc_after,
  }));

  if (dryRun) {
    const payload: RunGcResponse = {
      dryRun: true,
      deletedCount: 0,
      candidates,
    };
    return adminJson(payload, 200);
  }

  const candidateIds = new Set(candidates.map((item) => item.variantId));
  const [presentVariants, clientKeys] = await Promise.all([
    queryAll<{ id: number; r2_key: string }>(
      env.CATALOG_DB,
      SELECT_ALL_PRESENT_VARIANT_KEYS_SQL,
    ),
    queryAll<{ r2_key: string }>(
      env.CATALOG_DB,
      SELECT_ALL_CLIENT_RELEASE_KEYS_SQL,
    ),
  ]);

  const protectedR2Keys = new Set<string>();
  for (const row of presentVariants) {
    if (!candidateIds.has(Number(row.id))) {
      protectedR2Keys.add(row.r2_key);
    }
  }
  for (const row of clientKeys) {
    protectedR2Keys.add(row.r2_key);
  }

  const deletedR2Keys = new Set<string>();
  for (const candidate of candidates) {
    await executeSql(env.CATALOG_DB, MARK_VARIANT_GC_DELETED_SQL, [
      candidate.variantId,
    ]);
    if (
      !protectedR2Keys.has(candidate.r2Key) &&
      !deletedR2Keys.has(candidate.r2Key)
    ) {
      await env.APKS_BUCKET.delete(candidate.r2Key);
      deletedR2Keys.add(candidate.r2Key);
    }
  }

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "gc.run",
    targetType: "r2_apks",
    targetId: "gc",
    diff: {
      candidateCount: candidates.length,
      deletedObjects: [...deletedR2Keys],
    },
    createdAt: now,
  });

  const payload: RunGcResponse = {
    dryRun: false,
    deletedCount: candidates.length,
    candidates,
  };
  return adminJson(payload, 200);
}

export async function handlePublishHistory(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const url = new URL(request.url);
  const limitResult = parseLimitParam(
    url.searchParams.get("limit"),
    DEFAULT_HISTORY_LIMIT,
    MAX_LIST_LIMIT,
  );
  if (!limitResult.ok) {
    return limitResult.response;
  }

  const cursorResult = parseOptionalCursorParam(url.searchParams.get("cursor"));
  if (!cursorResult.ok) {
    return cursorResult.response;
  }

  const conditions: Array<string> = [];
  const params: Array<unknown> = [];
  if (cursorResult.value !== null) {
    const cursorRow = await queryOne<{ generated_at: string; id: number }>(
      env.CATALOG_DB,
      "SELECT generated_at, id FROM publish_history WHERE id = ? LIMIT 1",
      [cursorResult.value],
    );
    if (cursorRow !== null) {
      conditions.push("(generated_at < ? OR (generated_at = ? AND id < ?))");
      params.push(cursorRow.generated_at, cursorRow.generated_at, cursorRow.id);
    } else {
      conditions.push("id < ?");
      params.push(cursorResult.value);
    }
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  params.push(limitResult.value + 1);
  const rows = await queryAll<PublishHistoryDbRow>(
    env.CATALOG_DB,
    `SELECT * FROM publish_history ${whereClause} ORDER BY generated_at DESC, id DESC LIMIT ?`,
    params,
  );

  const hasMore = rows.length > limitResult.value;
  const page = hasMore ? rows.slice(0, limitResult.value) : rows;
  const history = page.map(mapPublishHistoryRow);
  const nextCursor = hasMore ? (history.at(-1)?.id ?? null) : null;

  const payload: ListPublishHistoryResponse = {
    history,
    nextCursor,
  };
  return adminJson(payload, 200);
}

export async function handleAuditLog(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const url = new URL(request.url);
  const limitResult = parseLimitParam(
    url.searchParams.get("limit"),
    DEFAULT_AUDIT_LIMIT,
    MAX_LIST_LIMIT,
  );
  if (!limitResult.ok) {
    return limitResult.response;
  }

  const cursorResult = parseOptionalCursorParam(url.searchParams.get("cursor"));
  if (!cursorResult.ok) {
    return cursorResult.response;
  }

  const packageName =
    url.searchParams.get("packageName")?.trim() ??
    url.searchParams.get("package")?.trim() ??
    "";
  const action = url.searchParams.get("action")?.trim() ?? "";
  const actor = url.searchParams.get("actor")?.trim() ?? "";

  const conditions: Array<string> = [];
  const params: Array<unknown> = [];

  if (packageName.length > 0) {
    conditions.push(
      "(target_id = ? OR json_extract(diff_json, '$.packageName') = ?)",
    );
    params.push(packageName, packageName);
  }
  if (action.length > 0) {
    conditions.push("action = ?");
    params.push(action);
  }
  if (actor.length > 0) {
    conditions.push("actor = ?");
    params.push(actor);
  }
  if (cursorResult.value !== null) {
    const cursorRow = await queryOne<{ created_at: string; id: number }>(
      env.CATALOG_DB,
      "SELECT created_at, id FROM audit_log WHERE id = ? LIMIT 1",
      [cursorResult.value],
    );
    if (cursorRow !== null) {
      conditions.push("(created_at < ? OR (created_at = ? AND id < ?))");
      params.push(cursorRow.created_at, cursorRow.created_at, cursorRow.id);
    } else {
      conditions.push("id < ?");
      params.push(cursorResult.value);
    }
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  params.push(limitResult.value + 1);
  const rows = await queryAll<AuditLogDbRow>(
    env.CATALOG_DB,
    `SELECT * FROM audit_log ${whereClause} ORDER BY created_at DESC, id DESC LIMIT ?`,
    params,
  );

  const hasMore = rows.length > limitResult.value;
  const page = hasMore ? rows.slice(0, limitResult.value) : rows;
  const entries = page.map(mapAuditLogRow);
  const nextCursor = hasMore ? (entries.at(-1)?.id ?? null) : null;

  const payload: ListAuditLogResponse = {
    entries,
    nextCursor,
  };
  return adminJson(payload, 200);
}

export async function handleAlertsCollection(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const url = new URL(request.url);
  const limitResult = parseLimitParam(
    url.searchParams.get("limit"),
    DEFAULT_ALERTS_LIMIT,
    MAX_LIST_LIMIT,
  );
  if (!limitResult.ok) {
    return limitResult.response;
  }

  const cursorResult = parseOptionalCursorParam(url.searchParams.get("cursor"));
  if (!cursorResult.ok) {
    return cursorResult.response;
  }

  const statusParam = url.searchParams.get("status");
  const severityParam = url.searchParams.get("severity");
  const conditions: Array<string> = [];
  const params: Array<unknown> = [];

  if (statusParam !== null && statusParam.length > 0) {
    const parsed = parseAlertStatus(statusParam);
    if (!parsed.ok) {
      return parsed.response;
    }
    conditions.push("status = ?");
    params.push(parsed.value);
  }

  if (severityParam !== null && severityParam.length > 0) {
    const parsed = parseAlertSeverity(severityParam);
    if (!parsed.ok) {
      return parsed.response;
    }
    conditions.push("severity = ?");
    params.push(parsed.value);
  }

  if (cursorResult.value !== null) {
    const cursorRow = await queryOne<{ created_at: string; id: number }>(
      env.CATALOG_DB,
      "SELECT created_at, id FROM ops_alerts WHERE id = ? LIMIT 1",
      [cursorResult.value],
    );
    if (cursorRow !== null) {
      conditions.push("(created_at < ? OR (created_at = ? AND id < ?))");
      params.push(cursorRow.created_at, cursorRow.created_at, cursorRow.id);
    } else {
      conditions.push("id < ?");
      params.push(cursorResult.value);
    }
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  params.push(limitResult.value + 1);

  const rows = await queryAll<OpsAlertDbRow>(
    env.CATALOG_DB,
    `SELECT * FROM ops_alerts ${whereClause} ORDER BY created_at DESC, id DESC LIMIT ?`,
    params,
  );

  const hasMore = rows.length > limitResult.value;
  const page = hasMore ? rows.slice(0, limitResult.value) : rows;
  const alerts = page.map(mapOpsAlertRow);
  const nextCursor = hasMore ? (alerts.at(-1)?.id ?? null) : null;

  const payload: ListAlertsResponse = { alerts, nextCursor };
  return adminJson(payload, 200);
}

export async function handleAlertItem(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  alertId: number,
): Promise<Response> {
  if (request.method !== "PATCH") {
    return adminMethodNotAllowed("PATCH");
  }

  const existing = await queryOne<OpsAlertDbRow>(
    env.CATALOG_DB,
    SELECT_ALERT_BY_ID_SQL,
    [alertId],
  );
  if (existing === null) {
    return adminError("not_found", `Alert ${alertId} not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const statusResult = parseAlertStatus(bodyResult.value.status);
  if (!statusResult.ok) {
    return statusResult.response;
  }

  const now = nowIso();
  const resolvedAt = statusResult.value === "resolved" ? now : null;
  const updated = await queryOne<OpsAlertDbRow>(
    env.CATALOG_DB,
    UPDATE_ALERT_STATUS_SQL,
    [statusResult.value, resolvedAt, alertId],
  );
  if (updated === null) {
    return adminError("internal_error", "Failed to update alert.", 500);
  }

  const alert = mapOpsAlertRow(updated);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "alert.update",
    targetType: "ops_alert",
    targetId: String(alert.id),
    diff: {
      previousStatus: existing.status,
      status: alert.status,
      packageName: alert.packageName,
    },
    createdAt: now,
  });

  const payload: UpdateAlertResponse = { alert };
  return adminJson(payload, 200);
}

async function listCapabilityTags(env: AdminEnv): Promise<Response> {
  const rows = await queryAll<CapabilityTagDbRow>(
    env.CATALOG_DB,
    SELECT_CAPABILITY_TAGS_SQL,
  );
  const payload: ListCapabilityTagsResponse = {
    capabilityTags: rows.map(mapCapabilityTagRow),
  };
  return adminJson(payload, 200);
}

async function createCapabilityTag(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const tagResult = readRequiredString(bodyResult.value, "tag");
  if (!tagResult.ok) {
    return tagResult.response;
  }
  if (!CAPABILITY_TAG_PATTERN.test(tagResult.value)) {
    return adminError(
      "validation_failed",
      `Invalid capability tag "${tagResult.value}".`,
      400,
    );
  }

  const labelResult = readLocalizedString(bodyResult.value.label, "label");
  if (!labelResult.ok) {
    return labelResult.response;
  }

  const minClientResult = readRequiredInt(
    bodyResult.value,
    "minClientVersionCode",
    1,
  );
  if (!minClientResult.ok) {
    return minClientResult.response;
  }

  const existing = await queryOne<CapabilityTagDbRow>(
    env.CATALOG_DB,
    SELECT_CAPABILITY_TAG_BY_NAME_SQL,
    [tagResult.value],
  );
  if (existing !== null) {
    return adminError(
      "conflict",
      `Capability tag "${tagResult.value}" already exists.`,
      409,
    );
  }

  const now = nowIso();
  const inserted = await queryOne<CapabilityTagDbRow>(
    env.CATALOG_DB,
    INSERT_CAPABILITY_TAG_SQL,
    [
      tagResult.value,
      JSON.stringify(labelResult.value),
      minClientResult.value,
      now,
    ],
  );
  if (inserted === null) {
    return adminError(
      "internal_error",
      "Failed to create capability tag.",
      500,
    );
  }

  const capabilityTag = mapCapabilityTagRow(inserted);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "capability_tag.create",
    targetType: "capability_tag",
    targetId: capabilityTag.tag,
    diff: toJsonObject(capabilityTag),
    createdAt: now,
  });

  const payload: CreateCapabilityTagResponse = { capabilityTag };
  return adminJson(payload, 201);
}

async function listClientReleases(env: AdminEnv): Promise<Response> {
  const rows = await queryAll<ClientReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_CLIENT_RELEASES_SQL,
  );
  const payload: ListClientReleasesResponse = {
    clientReleases: rows.map(mapClientReleaseRow),
  };
  return adminJson(payload, 200);
}

async function createClientRelease(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const versionCodeResult = readRequiredInt(body, "versionCode", 1);
  if (!versionCodeResult.ok) {
    return versionCodeResult.response;
  }

  const versionNameResult = readRequiredString(body, "versionName");
  if (!versionNameResult.ok) {
    return versionNameResult.response;
  }

  const releasedAtResult = readRequiredString(body, "releasedAt");
  if (!releasedAtResult.ok) {
    return releasedAtResult.response;
  }
  if (Number.isNaN(Date.parse(releasedAtResult.value))) {
    return adminError(
      "validation_failed",
      `Invalid releasedAt timestamp "${releasedAtResult.value}".`,
      400,
    );
  }

  const changelogResult = readLocalizedStringArray(
    body.changelog,
    "changelog",
    true,
  );
  if (!changelogResult.ok) {
    return changelogResult.response;
  }

  const shaResult = readRequiredString(body, "sha256");
  if (!shaResult.ok) {
    return shaResult.response;
  }
  const sha256 = shaResult.value.toLowerCase();
  if (!isValidSha256(sha256)) {
    return adminError(
      "validation_failed",
      `Invalid client release sha256 "${shaResult.value}".`,
      400,
    );
  }

  const sizeBytesResult = readRequiredInt(body, "sizeBytes", 1);
  if (!sizeBytesResult.ok) {
    return sizeBytesResult.response;
  }

  const minSdkResult = readRequiredInt(body, "minSdk", 1);
  if (!minSdkResult.ok) {
    return minSdkResult.response;
  }

  const upstreamUrlResult = readRequiredString(body, "upstreamUrl");
  if (!upstreamUrlResult.ok) {
    return upstreamUrlResult.response;
  }

  const minSupportedResult = readRequiredInt(
    body,
    "minSupportedVersionCode",
    1,
  );
  if (!minSupportedResult.ok) {
    return minSupportedResult.response;
  }

  const setCurrentResult = readOptionalBoolean(body, "setCurrent");
  if (!setCurrentResult.ok) {
    return setCurrentResult.response;
  }
  const setCurrent = setCurrentResult.value === true;

  const duplicate = await queryOne<ClientReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_CLIENT_RELEASE_BY_VC_SQL,
    [versionCodeResult.value],
  );
  if (duplicate !== null) {
    if (
      duplicate.sha256 === sha256 &&
      Number(duplicate.size_bytes) === sizeBytesResult.value
    ) {
      let currentRow = duplicate;
      if (setCurrent && duplicate.is_current !== 1) {
        await executeSql(env.CATALOG_DB, UNSET_CURRENT_CLIENT_RELEASES_SQL);
        const promoted = await queryOne<ClientReleaseDbRow>(
          env.CATALOG_DB,
          SET_CURRENT_CLIENT_RELEASE_SQL,
          [versionCodeResult.value],
        );
        if (promoted !== null) {
          currentRow = promoted;
          await recordAuditLog(env.CATALOG_DB, {
            actor: auth.actor,
            action: "client_release.set_current",
            targetType: "client_release",
            targetId: String(versionCodeResult.value),
            diff: {
              versionCode: versionCodeResult.value,
              versionName: promoted.version_name,
            },
          });
        }
      }
      const clientRelease = mapClientReleaseRow(currentRow);
      if (clientRelease.isCurrent) {
        await writeCurrentClientApkPointer(env.APKS_BUCKET, {
          sha256: clientRelease.sha256,
          versionCode: clientRelease.versionCode,
          versionName: clientRelease.versionName,
        });
      }
      const payload: CreateClientReleaseResponse = { clientRelease };
      return adminJson(payload, 200);
    }
    return adminError(
      "conflict",
      `Client release versionCode ${versionCodeResult.value} already exists.`,
      409,
    );
  }

  if (setCurrent) {
    await executeSql(env.CATALOG_DB, UNSET_CURRENT_CLIENT_RELEASES_SQL);
  }

  const inserted = await queryOne<ClientReleaseDbRow>(
    env.CATALOG_DB,
    INSERT_CLIENT_RELEASE_SQL,
    [
      versionCodeResult.value,
      versionNameResult.value,
      releasedAtResult.value,
      JSON.stringify(changelogResult.value),
      sha256,
      sizeBytesResult.value,
      minSdkResult.value,
      upstreamUrlResult.value,
      `${sha256}.apk`,
      setCurrent ? 1 : 0,
      minSupportedResult.value,
    ],
  );
  if (inserted === null) {
    return adminError(
      "internal_error",
      "Failed to create client release.",
      500,
    );
  }

  const clientRelease = mapClientReleaseRow(inserted);
  if (clientRelease.isCurrent) {
    await writeCurrentClientApkPointer(env.APKS_BUCKET, {
      sha256: clientRelease.sha256,
      versionCode: clientRelease.versionCode,
      versionName: clientRelease.versionName,
    });
  }
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "client_release.create",
    targetType: "client_release",
    targetId: String(clientRelease.versionCode),
    diff: toJsonObject(clientRelease),
  });

  const payload: CreateClientReleaseResponse = { clientRelease };
  return adminJson(payload, 201);
}

async function getDegradeSettings(env: AdminEnv): Promise<Response> {
  const settings = await loadStoreRuntimeSettings(env.CATALOG_DB);
  const payload: GetDegradeSettingsResponse = {
    settings,
    activeApkBaseUrl: resolveActiveApkBaseUrl(settings),
  };
  return adminJson(payload, 200);
}

async function updateDegradeSettings(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const reasonResult = readRequiredReason(body);
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  const current = await loadStoreRuntimeSettings(env.CATALOG_DB);

  let mode: DegradeMode = current.mode;
  if (body.mode !== undefined) {
    const modeResult = parseDegradeMode(body.mode);
    if (!modeResult.ok) {
      return modeResult.response;
    }
    mode = modeResult.value;
  }

  const normalUrlResult = readOptionalString(body, "normalApkBaseUrl");
  if (!normalUrlResult.ok) {
    return normalUrlResult.response;
  }
  const normalApkBaseUrl =
    normalUrlResult.value !== undefined
      ? normalUrlResult.value.trim()
      : current.normalApkBaseUrl;
  if (normalApkBaseUrl.length === 0) {
    return adminError(
      "bad_request",
      'Field "normalApkBaseUrl" must not be empty.',
      400,
    );
  }

  const degradeUrlResult = readOptionalString(body, "degradeApkBaseUrl");
  if (!degradeUrlResult.ok) {
    return degradeUrlResult.response;
  }
  const degradeApkBaseUrl =
    degradeUrlResult.value !== undefined
      ? degradeUrlResult.value.trim()
      : current.degradeApkBaseUrl;
  if (degradeApkBaseUrl.length === 0) {
    return adminError(
      "bad_request",
      'Field "degradeApkBaseUrl" must not be empty.',
      400,
    );
  }

  const statsUrlResult = readOptionalString(body, "statsUrl");
  if (!statsUrlResult.ok) {
    return statsUrlResult.response;
  }
  const statsUrl =
    statsUrlResult.value !== undefined
      ? statsUrlResult.value.trim()
      : current.statsUrl;
  if (statsUrl.length === 0) {
    return adminError(
      "bad_request",
      'Field "statsUrl" must not be empty.',
      400,
    );
  }

  const pagesProjectResult = readOptionalNullableString(body, "pagesProject");
  if (!pagesProjectResult.ok) {
    return pagesProjectResult.response;
  }
  const pagesProject =
    pagesProjectResult.value === undefined
      ? current.pagesProject
      : pagesProjectResult.value === null
        ? null
        : pagesProjectResult.value.trim().length > 0
          ? pagesProjectResult.value.trim()
          : null;

  const now = nowIso();
  const nextSettings: StoreRuntimeSettings = {
    mode,
    normalApkBaseUrl,
    degradeApkBaseUrl,
    statsUrl,
    pagesProject,
    updatedBy: auth.actor,
    updatedAt: now,
  };

  await executeSql(env.CATALOG_DB, UPSERT_STORE_SETTINGS_SQL, [
    STORE_RUNTIME_SETTINGS_KEY,
    JSON.stringify({
      mode: nextSettings.mode,
      normalApkBaseUrl: nextSettings.normalApkBaseUrl,
      degradeApkBaseUrl: nextSettings.degradeApkBaseUrl,
      statsUrl: nextSettings.statsUrl,
      pagesProject: nextSettings.pagesProject,
    }),
    auth.actor,
    now,
  ]);

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "settings.degrade",
    targetType: "store_settings",
    targetId: STORE_RUNTIME_SETTINGS_KEY,
    reason: reasonResult.value,
    diff: {
      before: toJsonObject(current),
      after: toJsonObject(nextSettings),
    },
    createdAt: now,
  });

  const payload: UpdateDegradeSettingsResponse = {
    settings: nextSettings,
    activeApkBaseUrl: resolveActiveApkBaseUrl(nextSettings),
  };
  return adminJson(payload, 200);
}

function parseDegradeMode(value: unknown): ParseResult<DegradeMode> {
  switch (value) {
    case "normal":
    case "degrade":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "mode" must be "normal" or "degrade".',
          400,
        ),
      };
  }
}

function parseAlertStatus(value: unknown): ParseResult<AlertStatus> {
  switch (value) {
    case "open":
    case "acknowledged":
    case "resolved":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "status" must be one of: open, acknowledged, resolved.',
          400,
        ),
      };
  }
}

function parseAlertSeverity(value: unknown): ParseResult<AlertSeverity> {
  switch (value) {
    case "critical":
    case "warning":
    case "info":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "severity" must be one of: critical, warning, info.',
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
