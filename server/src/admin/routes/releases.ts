import type {
  AdminAppCert,
  CreateReleaseResponse,
  CreateReleaseVariantInput,
  DeleteReleaseResponse,
  JsonValue,
  ListQuarantinedReleasesResponse,
  ListReleasesResponse,
  PromoteReleaseResponse,
  QuarantinedReleaseItem,
  RejectReleaseResponse,
  ReleaseState,
  RollbackAppResponse,
} from "@tshop/shared";
import { isValidSha256 } from "@tshop/shared";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  addDaysIso,
  adminError,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  isPlainObject,
  nowIso,
  parseJsonObjectBody,
  parseOptionalJsonObjectBody,
  queryAll,
  queryOne,
  readJsonObjectField,
  readLocalizedString,
  readLocalizedStringArray,
  readOptionalBoolean,
  readOptionalString,
  readRequiredInt,
  readRequiredReason,
  readRequiredString,
  readStringArray,
} from "../http";
import type { ParseResult } from "../http";
import {
  getAppRow,
  loadReleaseWithVariantsById,
  loadReleasesWithVariants,
  mapAppCertRow,
  mapAppRow,
} from "../mappers";
import type { AppDbRow, ReleaseDbRow } from "../mappers";
import { findActiveCertByFingerprint, insertActiveCert } from "./certs";
import { deleteUnreferencedApkKeys } from "./gc";

const SUPERSEDED_GC_GRACE_DAYS = 7;

const SELECT_RELEASE_BY_ID_SQL = `SELECT *
FROM releases
WHERE id = ?
  AND package_name = ?
LIMIT 1`;

const INSERT_RELEASE_SQL = `INSERT INTO releases (
  package_name,
  version_code,
  version_name,
  released_at,
  changelog_i18n,
  state,
  variants_are_user_choice,
  validation_report,
  quarantine_reasons,
  promoted_by,
  superseded_at,
  created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
RETURNING *`;

const INSERT_RELEASE_VARIANT_SQL = `INSERT INTO release_variants (
  release_id,
  sha256,
  size_bytes,
  abis,
  min_sdk,
  target_sdk,
  label_i18n,
  note_i18n,
  upstream_url,
  r2_key,
  r2_present,
  r2_gc_after
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)`;

const MARK_RELEASE_SUPERSEDED_SQL = `UPDATE releases
SET state = 'superseded', superseded_at = ?
WHERE id = ?`;

const MARK_RELEASE_APPROVED_SQL = `UPDATE releases
SET state = 'approved', promoted_by = ?, superseded_at = NULL
WHERE id = ?
RETURNING *`;

const MARK_RELEASE_ROLLED_BACK_SQL = `UPDATE releases
SET state = 'rolled_back', superseded_at = ?
WHERE id = ?`;

const MARK_RELEASE_REJECTED_SQL = `UPDATE releases
SET state = 'rejected'
WHERE id = ?
  AND package_name = ?
RETURNING *`;

const SELECT_QUARANTINED_RELEASES_SQL = `SELECT *
FROM releases
WHERE state = 'quarantined'
ORDER BY created_at DESC, id DESC`;

const STAMP_RELEASE_VARIANTS_GC_SQL = `UPDATE release_variants
SET r2_gc_after = ?
WHERE release_id = ?
  AND r2_present = 1`;

const CLEAR_RELEASE_VARIANTS_GC_SQL = `UPDATE release_variants
SET r2_gc_after = NULL
WHERE release_id = ?`;

const UPDATE_APP_PROMOTED_RELEASE_SQL = `UPDATE apps
SET approved_release_id = ?, previous_release_id = ?, updated_at = ?
WHERE package_name = ?
RETURNING *`;

const UPDATE_APP_FIRST_RELEASE_SQL = `UPDATE apps
SET approved_release_id = ?, updated_at = ?
WHERE package_name = ?
RETURNING *`;

interface ParsedAddCert {
  sha256Fingerprint: string;
  label: string;
  reason: string;
}

export async function handleAppReleasesCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listReleases(env, packageName);
    case "POST":
      return createRelease(request, env, auth, packageName);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handlePromoteAppRelease(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
  releaseId: number,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const releaseRow = await queryOne<ReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_RELEASE_BY_ID_SQL,
    [releaseId, packageName],
  );
  if (releaseRow === null) {
    return adminError(
      "not_found",
      `Release ${releaseId} not found for "${packageName}".`,
      404,
    );
  }

  const bodyResult = await parseOptionalJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const overrideResult = readOptionalBoolean(
    bodyResult.value,
    "overrideQuarantine",
  );
  if (!overrideResult.ok) {
    return overrideResult.response;
  }
  const overrideQuarantine = overrideResult.value === true;

  const reasonResult = readOptionalString(bodyResult.value, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  if (releaseRow.state === "rejected") {
    return adminError(
      "conflict",
      `Release ${releaseId} is rejected and cannot be promoted.`,
      409,
    );
  }

  if (releaseRow.state === "quarantined") {
    if (!overrideQuarantine) {
      return adminError(
        "conflict",
        `Release ${releaseId} is quarantined; pass overrideQuarantine=true with a reason to promote.`,
        409,
      );
    }
    if (trimmedReason === null) {
      return adminError(
        "reason_required",
        'A non-empty "reason" is required when overriding quarantine.',
        400,
      );
    }
  } else if (overrideQuarantine && trimmedReason === null) {
    return adminError(
      "reason_required",
      'A non-empty "reason" is required when overrideQuarantine is set.',
      400,
    );
  }

  const now = nowIso();
  const { updatedRelease, previousReleaseId } = await promoteReleaseRow(
    env.CATALOG_DB,
    appRow,
    releaseRow.id,
    auth.actor,
    now,
  );

  const release = await loadReleaseWithVariantsById(
    env.CATALOG_DB,
    updatedRelease,
  );

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "release.promote",
    targetType: "release",
    targetId: String(release.id),
    reason: trimmedReason,
    diff: {
      packageName,
      versionCode: release.versionCode,
      versionName: release.versionName,
      previousReleaseId,
      overrideQuarantine,
    },
    createdAt: now,
  });

  const payload: PromoteReleaseResponse = {
    release,
    previousReleaseId,
  };
  return adminJson(payload, 200);
}

export async function handleRejectAppRelease(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
  releaseId: number,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const releaseRow = await queryOne<ReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_RELEASE_BY_ID_SQL,
    [releaseId, packageName],
  );
  if (releaseRow === null) {
    return adminError(
      "not_found",
      `Release ${releaseId} not found for "${packageName}".`,
      404,
    );
  }

  if (releaseRow.state !== "candidate" && releaseRow.state !== "quarantined") {
    return adminError(
      "conflict",
      `Release ${releaseId} is in state "${releaseRow.state}"; only candidate or quarantined releases can be rejected.`,
      409,
    );
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const reasonResult = readRequiredReason(bodyResult.value);
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  const now = nowIso();
  const updated = await queryOne<ReleaseDbRow>(
    env.CATALOG_DB,
    MARK_RELEASE_REJECTED_SQL,
    [releaseId, packageName],
  );
  if (updated === null) {
    return adminError("internal_error", "Failed to reject release.", 500);
  }

  await executeSql(env.CATALOG_DB, STAMP_RELEASE_VARIANTS_GC_SQL, [
    now,
    releaseId,
  ]);

  const release = await loadReleaseWithVariantsById(env.CATALOG_DB, updated);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "release.reject",
    targetType: "release",
    targetId: String(release.id),
    reason: reasonResult.value,
    diff: {
      packageName,
      previousState: releaseRow.state,
      state: "rejected",
      versionCode: release.versionCode,
      versionName: release.versionName,
    },
    createdAt: now,
  });

  const payload: RejectReleaseResponse = { release };
  return adminJson(payload, 200);
}

export async function handleListQuarantinedReleases(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const releaseRows = await queryAll<ReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_QUARANTINED_RELEASES_SQL,
  );
  if (releaseRows.length === 0) {
    const payload: ListQuarantinedReleasesResponse = { releases: [] };
    return adminJson(payload, 200);
  }

  const [appRows, iconRows] = await Promise.all([
    queryAll<AppDbRow>(env.CATALOG_DB, "SELECT * FROM apps"),
    queryAll<{ package_name: string; webp_sha256: string }>(
      env.CATALOG_DB,
      "SELECT package_name, webp_sha256 FROM app_assets WHERE kind = 'icon'",
    ),
  ]);

  const appByPkg = new Map(
    appRows.map((row) => [row.package_name, mapAppRow(row)]),
  );
  const iconByPkg = new Map(
    iconRows.map((row) => [row.package_name, row.webp_sha256]),
  );

  const items: Array<QuarantinedReleaseItem> = [];
  for (const row of releaseRows) {
    const app = appByPkg.get(row.package_name);
    if (app === undefined) {
      continue;
    }
    const release = await loadReleaseWithVariantsById(env.CATALOG_DB, row);
    items.push({
      release,
      app: {
        packageName: app.packageName,
        slug: app.slug,
        name: app.name,
        primaryCategory: app.primaryCategory,
        status: app.status,
        rehostMode: app.rehostMode,
        backdropColors: app.backdropColors,
        backdropAngle: app.backdropAngle,
        iconScale: app.iconScale,
        iconWebpSha256: iconByPkg.get(app.packageName) ?? null,
      },
    });
  }

  const payload: ListQuarantinedReleasesResponse = { releases: items };
  return adminJson(payload, 200);
}

export async function handleRollbackApp(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const reasonResult = readRequiredReason(bodyResult.value);
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  if (
    appRow.approved_release_id === null ||
    appRow.previous_release_id === null
  ) {
    return adminError(
      "conflict",
      `App "${packageName}" does not have a previous release to roll back to.`,
      409,
    );
  }

  const rolledBackReleaseId = Number(appRow.approved_release_id);
  const activeReleaseId = Number(appRow.previous_release_id);
  const now = nowIso();
  const gcAfter = addDaysIso(now, SUPERSEDED_GC_GRACE_DAYS);

  await executeSql(env.CATALOG_DB, MARK_RELEASE_ROLLED_BACK_SQL, [
    now,
    rolledBackReleaseId,
  ]);
  await executeSql(env.CATALOG_DB, STAMP_RELEASE_VARIANTS_GC_SQL, [
    gcAfter,
    rolledBackReleaseId,
  ]);
  await executeSql(env.CATALOG_DB, MARK_RELEASE_APPROVED_SQL, [
    auth.actor,
    activeReleaseId,
  ]);
  await executeSql(env.CATALOG_DB, CLEAR_RELEASE_VARIANTS_GC_SQL, [
    activeReleaseId,
  ]);

  const updatedAppRow = await queryOne<AppDbRow>(
    env.CATALOG_DB,
    UPDATE_APP_PROMOTED_RELEASE_SQL,
    [activeReleaseId, null, now, packageName],
  );
  if (updatedAppRow === null) {
    return adminError(
      "internal_error",
      "Failed to update app on rollback.",
      500,
    );
  }

  const app = mapAppRow(updatedAppRow);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "app.rollback",
    targetType: "app",
    targetId: packageName,
    reason: reasonResult.value,
    diff: {
      packageName,
      activeReleaseId,
      rolledBackReleaseId,
    },
    createdAt: now,
  });

  const payload: RollbackAppResponse = {
    app,
    activeReleaseId,
    rolledBackReleaseId,
  };
  return adminJson(payload, 200);
}

export async function handleDeleteAppRelease(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
  releaseId: number,
): Promise<Response> {
  if (request.method !== "DELETE") {
    return adminMethodNotAllowed("DELETE");
  }

  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const releaseRow = await queryOne<ReleaseDbRow>(
    env.CATALOG_DB,
    SELECT_RELEASE_BY_ID_SQL,
    [releaseId, packageName],
  );
  if (releaseRow === null) {
    return adminError(
      "not_found",
      `Release ${releaseId} not found for "${packageName}".`,
      404,
    );
  }

  if (
    appRow.approved_release_id === releaseId ||
    appRow.previous_release_id === releaseId
  ) {
    return adminError(
      "conflict",
      `Cannot delete release ${releaseId} while it is the approved or previous release of "${packageName}".`,
      409,
    );
  }

  const variantKeys = await queryAll<{ r2_key: string }>(
    env.CATALOG_DB,
    "SELECT DISTINCT r2_key FROM release_variants WHERE release_id = ? AND r2_present = 1",
    [releaseId],
  );

  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM release_variants WHERE release_id = ?",
    [releaseId],
  );
  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM releases WHERE id = ? AND package_name = ?",
    [releaseId, packageName],
  );

  const deletedR2Keys = await deleteUnreferencedApkKeys(
    env,
    new Set(variantKeys.map((row) => row.r2_key)),
  );

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "release.delete",
    targetType: "release",
    targetId: String(releaseId),
    diff: {
      packageName,
      versionCode: releaseRow.version_code,
      versionName: releaseRow.version_name,
      deletedR2Keys,
    },
  });

  const payload: DeleteReleaseResponse = { deleted: true, releaseId };
  return adminJson(payload, 200);
}

async function listReleases(
  env: AdminEnv,
  packageName: string,
): Promise<Response> {
  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const releases = await loadReleasesWithVariants(env.CATALOG_DB, packageName);
  const payload: ListReleasesResponse = { releases };
  return adminJson(payload, 200);
}

async function createRelease(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const versionCodeResult = parseNullableVersionCode(body.versionCode);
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

  const changelogResult =
    body.changelog === undefined || body.changelog === null
      ? { ok: true as const, value: null }
      : readLocalizedStringArray(body.changelog, "changelog", true);
  if (!changelogResult.ok) {
    return changelogResult.response;
  }

  const variantsAreUserChoiceResult = readOptionalBoolean(
    body,
    "variantsAreUserChoice",
  );
  if (!variantsAreUserChoiceResult.ok) {
    return variantsAreUserChoiceResult.response;
  }

  const validationReportResult =
    body.validationReport === undefined
      ? { ok: true as const, value: {} }
      : readJsonObjectField(body.validationReport, "validationReport");
  if (!validationReportResult.ok) {
    return validationReportResult.response;
  }

  const quarantineReasonsResult =
    body.quarantineReasons === undefined || body.quarantineReasons === null
      ? { ok: true as const, value: null as Array<string> | null }
      : readStringArray(body.quarantineReasons, "quarantineReasons");
  if (!quarantineReasonsResult.ok) {
    return quarantineReasonsResult.response;
  }

  const explicitStateResult =
    body.state === undefined
      ? { ok: true as const, value: undefined }
      : parseReleaseState(body.state);
  if (!explicitStateResult.ok) {
    return explicitStateResult.response;
  }

  const promoteResult = readOptionalBoolean(body, "promote");
  if (!promoteResult.ok) {
    return promoteResult.response;
  }
  const promote = promoteResult.value === true;

  const overrideResult = readOptionalBoolean(body, "overrideQuarantine");
  if (!overrideResult.ok) {
    return overrideResult.response;
  }
  const overrideQuarantine = overrideResult.value === true;

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  if (overrideQuarantine && trimmedReason === null) {
    return adminError(
      "reason_required",
      'A non-empty "reason" is required when overriding quarantine.',
      400,
    );
  }

  const rawAddCert = body.allowAddCert ?? body.addCert;
  const addCertResult =
    rawAddCert === undefined
      ? { ok: true as const, value: null as ParsedAddCert | null }
      : parseAddCertInput(rawAddCert);
  if (!addCertResult.ok) {
    return addCertResult.response;
  }

  const variantsResult = parseVariantsInput(body.variants);
  if (!variantsResult.ok) {
    return variantsResult.response;
  }

  if (appRow.rehost_mode === "rehost" && variantsResult.value.length === 0) {
    return adminError(
      "validation_failed",
      `Rehost app "${packageName}" requires at least one release variant.`,
      400,
    );
  }

  if (appRow.rehost_mode === "rehost" && versionCodeResult.value === null) {
    return adminError(
      "validation_failed",
      `Rehost app "${packageName}" requires a positive integer versionCode.`,
      400,
    );
  }

  const quarantineReasons =
    quarantineReasonsResult.value !== null &&
    quarantineReasonsResult.value.length > 0
      ? quarantineReasonsResult.value
      : null;
  const isQuarantined =
    quarantineReasons !== null || explicitStateResult.value === "quarantined";

  if (isQuarantined && promote && !overrideQuarantine) {
    return adminError(
      "conflict",
      "Cannot promote a quarantined release without overrideQuarantine=true and a reason.",
      409,
    );
  }

  const now = nowIso();
  let addedCert: AdminAppCert | undefined;

  if (addCertResult.value !== null) {
    const existingCert = await findActiveCertByFingerprint(
      env.CATALOG_DB,
      packageName,
      addCertResult.value.sha256Fingerprint,
    );
    if (existingCert === null) {
      const insertedCert = await insertActiveCert(env.CATALOG_DB, {
        packageName,
        sha256Fingerprint: addCertResult.value.sha256Fingerprint,
        label: addCertResult.value.label,
        reason: addCertResult.value.reason,
        actor: auth.actor,
        createdAt: now,
      });
      if (insertedCert === null) {
        return adminError(
          "internal_error",
          "Failed to add signing cert during release creation.",
          500,
        );
      }
      addedCert = mapAppCertRow(insertedCert);
      await recordAuditLog(env.CATALOG_DB, {
        actor: auth.actor,
        action: "cert.add",
        targetType: "app_cert",
        targetId: String(addedCert.id),
        reason: addCertResult.value.reason,
        diff: {
          packageName,
          sha256Fingerprint: addedCert.sha256Fingerprint,
          label: addedCert.label,
        },
        createdAt: now,
      });
    }
  }

  const initialState: ReleaseState =
    isQuarantined && !overrideQuarantine
      ? "quarantined"
      : promote
        ? "approved"
        : (explicitStateResult.value ?? "candidate");

  const insertedRelease = await queryOne<ReleaseDbRow>(
    env.CATALOG_DB,
    INSERT_RELEASE_SQL,
    [
      packageName,
      versionCodeResult.value,
      versionNameResult.value,
      releasedAtResult.value,
      changelogResult.value === null
        ? null
        : JSON.stringify(changelogResult.value),
      initialState,
      variantsAreUserChoiceResult.value === true ? 1 : 0,
      JSON.stringify(validationReportResult.value),
      quarantineReasons === null ? null : JSON.stringify(quarantineReasons),
      promote ? auth.actor : null,
      now,
    ],
  );
  if (insertedRelease === null) {
    return adminError("internal_error", "Failed to create release.", 500);
  }

  for (const variant of variantsResult.value) {
    await executeSql(env.CATALOG_DB, INSERT_RELEASE_VARIANT_SQL, [
      insertedRelease.id,
      variant.sha256,
      variant.sizeBytes,
      JSON.stringify(variant.abis),
      variant.minSdk,
      variant.targetSdk,
      variant.label === undefined || variant.label === null
        ? null
        : JSON.stringify(variant.label),
      variant.note === undefined || variant.note === null
        ? null
        : JSON.stringify(variant.note),
      variant.upstreamUrl,
      `${variant.sha256}.apk`,
    ]);
  }

  if (initialState === "rejected") {
    await executeSql(env.CATALOG_DB, STAMP_RELEASE_VARIANTS_GC_SQL, [
      now,
      insertedRelease.id,
    ]);
  }

  let finalReleaseRow = insertedRelease;
  if (promote) {
    const promoted = await promoteReleaseRow(
      env.CATALOG_DB,
      appRow,
      insertedRelease.id,
      auth.actor,
      now,
    );
    finalReleaseRow = promoted.updatedRelease;
  }

  const release = await loadReleaseWithVariantsById(
    env.CATALOG_DB,
    finalReleaseRow,
  );

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: promote ? "release.create_and_promote" : "release.create",
    targetType: "release",
    targetId: String(release.id),
    reason: trimmedReason,
    diff: {
      packageName,
      versionCode: release.versionCode,
      versionName: release.versionName,
      state: release.state,
      promoted: promote,
      overrideQuarantine,
      variantCount: release.variants.length,
    },
    createdAt: now,
  });

  const payload: CreateReleaseResponse = {
    release,
    promoted: promote,
  };
  if (addedCert !== undefined) {
    payload.addedCert = addedCert;
  }
  return adminJson(payload, 201);
}

async function promoteReleaseRow(
  db: D1Database,
  appRow: AppDbRow,
  releaseId: number,
  actor: string,
  now: string,
): Promise<{
  updatedRelease: ReleaseDbRow;
  previousReleaseId: number | null;
}> {
  const currentApprovedId =
    appRow.approved_release_id === null
      ? null
      : Number(appRow.approved_release_id);
  const previousReleaseId =
    currentApprovedId !== null && currentApprovedId !== releaseId
      ? currentApprovedId
      : appRow.previous_release_id === null
        ? null
        : Number(appRow.previous_release_id);

  if (currentApprovedId !== null && currentApprovedId !== releaseId) {
    const gcAfter = addDaysIso(now, SUPERSEDED_GC_GRACE_DAYS);
    await executeSql(db, MARK_RELEASE_SUPERSEDED_SQL, [now, currentApprovedId]);
    await executeSql(db, STAMP_RELEASE_VARIANTS_GC_SQL, [
      gcAfter,
      currentApprovedId,
    ]);
    await executeSql(db, UPDATE_APP_PROMOTED_RELEASE_SQL, [
      releaseId,
      currentApprovedId,
      now,
      appRow.package_name,
    ]);
  } else {
    await executeSql(db, UPDATE_APP_FIRST_RELEASE_SQL, [
      releaseId,
      now,
      appRow.package_name,
    ]);
  }

  await executeSql(db, CLEAR_RELEASE_VARIANTS_GC_SQL, [releaseId]);
  const updatedRelease = await queryOne<ReleaseDbRow>(
    db,
    MARK_RELEASE_APPROVED_SQL,
    [actor, releaseId],
  );
  if (updatedRelease === null) {
    throw new Error(`Failed to mark release ${releaseId} as approved.`);
  }

  return { updatedRelease, previousReleaseId };
}

function parseNullableVersionCode(value: unknown): ParseResult<number | null> {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "versionCode" must be null or a positive integer.',
        400,
      ),
    };
  }
  return { ok: true, value };
}

function parseReleaseState(value: unknown): ParseResult<ReleaseState> {
  switch (value) {
    case "candidate":
    case "approved":
    case "quarantined":
    case "superseded":
    case "rejected":
    case "rolled_back":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "state" must be a valid release state.',
          400,
        ),
      };
  }
}

function parseAddCertInput(value: unknown): ParseResult<ParsedAddCert> {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "allowAddCert" must be an object.',
        400,
      ),
    };
  }

  const fpResult = readRequiredString(value, "sha256Fingerprint");
  if (!fpResult.ok) {
    return fpResult;
  }
  const normalized = fpResult.value.toLowerCase();
  if (!isValidSha256(normalized)) {
    return {
      ok: false,
      response: adminError(
        "validation_failed",
        `Invalid allowAddCert.sha256Fingerprint "${fpResult.value}".`,
        400,
      ),
    };
  }

  const labelResult = readRequiredString(value, "label");
  if (!labelResult.ok) {
    return labelResult;
  }

  const reasonResult = readRequiredReason(value);
  if (!reasonResult.ok) {
    return reasonResult;
  }

  return {
    ok: true,
    value: {
      sha256Fingerprint: normalized,
      label: labelResult.value,
      reason: reasonResult.value,
    },
  };
}

function parseVariantsInput(
  value: JsonValue | undefined,
): ParseResult<Array<CreateReleaseVariantInput>> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "variants" must be an array.',
        400,
      ),
    };
  }

  const parsed: Array<CreateReleaseVariantInput> = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isPlainObject(item)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Variant at index ${i} must be an object.`,
          400,
        ),
      };
    }

    const shaResult = readRequiredString(item, "sha256");
    if (!shaResult.ok) {
      return shaResult;
    }
    const sha256 = shaResult.value.toLowerCase();
    if (!isValidSha256(sha256)) {
      return {
        ok: false,
        response: adminError(
          "validation_failed",
          `Variant at index ${i} has invalid sha256 "${shaResult.value}".`,
          400,
        ),
      };
    }

    const sizeResult = readRequiredInt(item, "sizeBytes", 1);
    if (!sizeResult.ok) {
      return sizeResult;
    }

    const abisResult = readStringArray(item.abis, `variants[${i}].abis`);
    if (!abisResult.ok) {
      return abisResult;
    }
    if (abisResult.value.length === 0) {
      return {
        ok: false,
        response: adminError(
          "validation_failed",
          `Variant at index ${i} must specify at least one ABI.`,
          400,
        ),
      };
    }

    const minSdkResult = readRequiredInt(item, "minSdk", 1);
    if (!minSdkResult.ok) {
      return minSdkResult;
    }

    const targetSdkResult = readRequiredInt(item, "targetSdk", 1);
    if (!targetSdkResult.ok) {
      return targetSdkResult;
    }

    const labelResult =
      item.label === undefined || item.label === null
        ? { ok: true as const, value: null }
        : readLocalizedString(item.label, `variants[${i}].label`);
    if (!labelResult.ok) {
      return labelResult;
    }

    const noteResult =
      item.note === undefined || item.note === null
        ? { ok: true as const, value: null }
        : readLocalizedString(item.note, `variants[${i}].note`);
    if (!noteResult.ok) {
      return noteResult;
    }

    const upstreamUrlResult = readRequiredString(item, "upstreamUrl");
    if (!upstreamUrlResult.ok) {
      return upstreamUrlResult;
    }

    parsed.push({
      sha256,
      sizeBytes: sizeResult.value,
      abis: abisResult.value,
      minSdk: minSdkResult.value,
      targetSdk: targetSdkResult.value,
      label: labelResult.value,
      note: noteResult.value,
      upstreamUrl: upstreamUrlResult.value,
    });
  }

  return { ok: true, value: parsed };
}
