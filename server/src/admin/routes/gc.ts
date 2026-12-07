import type {
  CrashKind,
  GcCandidate,
  GcClientReleaseCandidate,
  GcPrunedCrashReport,
  GcPrunedRelease,
  ReleaseState,
  RunGcResponse,
} from "@tshop/shared";
import {
  CRASH_REPORT_RETENTION_DAYS,
  isValidArtFilename,
  isValidIsoDate,
  isValidSha256,
} from "@tshop/shared";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  addDaysIso,
  adminJson,
  adminMethodNotAllowed,
  executeSql,
  isPlainObject,
  nowIso,
  parseOptionalJsonObjectBody,
  queryAll,
  queryOne,
  readOptionalBoolean,
} from "../http";

const APK_KEY_PATTERN = /^[a-f0-9]{64}\.apk$/;
const PUBLIC_ART_PREFIX = "public/art/";
const RAW_ASSET_PREFIX = "raw/";
const PUBLIC_CATALOG_PREFIX = "public/catalog/";
const POINTER_R2_KEY = "public/pointer.json";
const CATALOG_KEY_PATTERN = /^public\/catalog\/catalog-([a-f0-9]{64})\.json$/;
const BACKUPS_PREFIX = "backups/";
const BACKUP_KEY_PATTERN = /^backups\/(\d{4}-\d{2}-\d{2})\/.+$/;
const ORPHAN_APK_GRACE_MS = 60 * 60 * 1000;
const ORPHAN_ASSET_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_CANDIDATE_GC_GRACE_DAYS = 7;
const APP_RELEASES_KEEP_COUNT = 10;
const CLIENT_RELEASES_KEEP_COUNT = 10;
const CATALOG_SNAPSHOTS_KEEP_COUNT = 10;
const BACKUP_DAYS_KEEP_COUNT = 30;
const CRASH_REPORTS_GC_PREVIEW_LIMIT = 200;

const SELECT_EXPIRED_CRASH_REPORTS_COUNT_SQL = `SELECT COUNT(*) AS count
FROM crash_reports
WHERE created_at <= ?`;

const SELECT_EXPIRED_CRASH_REPORTS_PREVIEW_SQL = `SELECT id, crash_kind, error_summary, created_at
FROM crash_reports
WHERE created_at <= ?
ORDER BY created_at ASC, id ASC
LIMIT ?`;

const DELETE_EXPIRED_CRASH_REPORTS_SQL = `DELETE FROM crash_reports
WHERE created_at <= ?`;

const SELECT_GC_CANDIDATES_SQL = `SELECT
  rv.id AS variant_id,
  rv.release_id,
  r.package_name,
  rv.sha256,
  rv.r2_key,
  COALESCE(rv.r2_gc_after, r.superseded_at, r.created_at) AS r2_gc_after
FROM release_variants rv
JOIN releases r ON r.id = rv.release_id
JOIN apps a ON a.package_name = r.package_name
WHERE rv.r2_present = 1
  AND (
    (rv.r2_gc_after IS NOT NULL AND rv.r2_gc_after <= ?)
    OR (r.state = 'rejected' AND rv.r2_gc_after IS NULL)
    OR (r.state = 'candidate' AND rv.r2_gc_after IS NULL AND r.created_at <= ?)
    OR (
      r.state IN ('superseded', 'rolled_back')
      AND rv.r2_gc_after IS NULL
      AND COALESCE(r.superseded_at, r.created_at) <= ?
    )
  )
  AND (a.approved_release_id IS NULL OR rv.release_id != a.approved_release_id)
  AND (a.previous_release_id IS NULL OR rv.release_id != a.previous_release_id)
ORDER BY COALESCE(rv.r2_gc_after, r.superseded_at, r.created_at) ASC, rv.id ASC`;

const SELECT_ALL_PRESENT_VARIANT_KEYS_SQL = `SELECT id, release_id, r2_key
FROM release_variants
WHERE r2_present = 1`;

const SELECT_ALL_RELEASES_FOR_PRUNE_SQL = `SELECT
  r.id,
  r.package_name,
  r.version_code,
  r.version_name,
  r.released_at,
  r.state,
  r.superseded_at,
  r.created_at,
  a.approved_release_id,
  a.previous_release_id
FROM releases r
JOIN apps a ON a.package_name = r.package_name
ORDER BY
  r.package_name ASC,
  CASE WHEN r.version_code IS NULL THEN 1 ELSE 0 END ASC,
  r.version_code DESC,
  r.released_at DESC,
  r.id DESC`;

const SELECT_ALL_CLIENT_RELEASES_SQL = `SELECT
  id,
  version_code,
  version_name,
  released_at,
  sha256,
  r2_key,
  is_current
FROM client_releases
ORDER BY version_code DESC, id DESC`;

const SELECT_PRESENT_VARIANT_BY_KEY_SQL = `SELECT id
FROM release_variants
WHERE r2_key = ?
  AND r2_present = 1
LIMIT 1`;

const SELECT_CLIENT_RELEASE_BY_KEY_SQL = `SELECT id
FROM client_releases
WHERE r2_key = ?
LIMIT 1`;

const SELECT_ALL_ASSET_REFS_SQL = `SELECT raw_r2_key, webp_sha256, thumb_webp_sha256
FROM app_assets`;

const SELECT_RECENT_PUBLISH_SHAS_SQL = `SELECT catalog_sha256
FROM publish_history
ORDER BY generated_at DESC, id DESC
LIMIT ?`;

const MARK_VARIANT_GC_DELETED_SQL = `UPDATE release_variants
SET r2_present = 0
WHERE id = ?`;

const DELETE_VARIANTS_BY_RELEASE_SQL = `DELETE FROM release_variants
WHERE release_id = ?`;

const DELETE_RELEASE_BY_ID_SQL = `DELETE FROM releases
WHERE id = ?`;

const DELETE_CLIENT_RELEASE_BY_ID_SQL = `DELETE FROM client_releases
WHERE id = ?`;

interface GcCandidateDbRow {
  variant_id: number;
  release_id: number;
  package_name: string;
  sha256: string;
  r2_key: string;
  r2_gc_after: string;
}

interface ClientReleaseGcDbRow {
  id: number;
  version_code: number;
  version_name: string;
  released_at: string;
  sha256: string;
  r2_key: string;
  is_current: number;
}

interface ClientReleaseGcPartition {
  keptClientReleases: Array<ClientReleaseGcDbRow>;
  prunedClientReleases: Array<GcClientReleaseCandidate>;
}

interface ReleasePruneDbRow {
  id: number;
  package_name: string;
  version_code: number | null;
  version_name: string;
  released_at: string;
  state: ReleaseState;
  superseded_at: string | null;
  created_at: string;
  approved_release_id: number | null;
  previous_release_id: number | null;
}

export interface AssetKeySourceRow {
  raw_r2_key: string;
  webp_sha256: string;
  thumb_webp_sha256: string | null;
}

interface CrashReportGcDbRow {
  id: number;
  crash_kind: string;
  error_summary: string;
  created_at: string;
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
  const nowMs = Date.parse(now);
  const staleCutoff = addDaysIso(now, -STALE_CANDIDATE_GC_GRACE_DAYS);
  const crashReportCutoff = addDaysIso(now, -CRASH_REPORT_RETENTION_DAYS);
  const candidateRows = await queryAll<GcCandidateDbRow>(
    env.CATALOG_DB,
    SELECT_GC_CANDIDATES_SQL,
    [now, staleCutoff, staleCutoff],
  );

  const candidates: Array<GcCandidate> = candidateRows.map((row) => ({
    variantId: Number(row.variant_id),
    releaseId: Number(row.release_id),
    packageName: row.package_name,
    sha256: row.sha256,
    r2Key: row.r2_key,
    r2GcAfter: row.r2_gc_after,
  }));

  const candidateIds = new Set(candidates.map((item) => item.variantId));
  const candidateR2Keys = new Set(candidates.map((item) => item.r2Key));

  const [presentVariants, clientReleaseRows, releaseRows] = await Promise.all([
    queryAll<{ id: number; release_id: number; r2_key: string }>(
      env.CATALOG_DB,
      SELECT_ALL_PRESENT_VARIANT_KEYS_SQL,
    ),
    queryAll<ClientReleaseGcDbRow>(
      env.CATALOG_DB,
      SELECT_ALL_CLIENT_RELEASES_SQL,
    ),
    queryAll<ReleasePruneDbRow>(
      env.CATALOG_DB,
      SELECT_ALL_RELEASES_FOR_PRUNE_SQL,
    ),
  ]);

  const { keptClientReleases, prunedClientReleases } =
    partitionClientReleasesForGc(clientReleaseRows);

  const protectedR2Keys = new Set<string>();
  const releaseIdsWithRemainingPresentVariants = new Set<number>();
  for (const row of presentVariants) {
    if (!candidateIds.has(Number(row.id))) {
      protectedR2Keys.add(row.r2_key);
      releaseIdsWithRemainingPresentVariants.add(Number(row.release_id));
    }
  }
  for (const row of keptClientReleases) {
    protectedR2Keys.add(row.r2_key);
  }

  const accountedR2Keys = new Set<string>(candidateR2Keys);
  for (const item of prunedClientReleases) {
    accountedR2Keys.add(item.r2Key);
  }

  const [
    orphanedApkKeys,
    prunedCatalogKeys,
    prunedBackupKeys,
    orphanedAssetKeys,
    expiredCrashCountRow,
    expiredCrashRows,
  ] = await Promise.all([
    findOrphanedApkKeys(
      env.APKS_BUCKET,
      protectedR2Keys,
      accountedR2Keys,
      nowMs - ORPHAN_APK_GRACE_MS,
    ),
    findStaleCatalogKeys(
      env.CATALOG_DB,
      env.ASSETS_BUCKET,
      nowMs - ORPHAN_APK_GRACE_MS,
    ),
    findStaleBackupKeys(env.ASSETS_BUCKET),
    findOrphanedAssetKeys(
      env.CATALOG_DB,
      env.ASSETS_BUCKET,
      nowMs - ORPHAN_ASSET_GRACE_MS,
    ),
    queryOne<{ count: number }>(
      env.CATALOG_DB,
      SELECT_EXPIRED_CRASH_REPORTS_COUNT_SQL,
      [crashReportCutoff],
    ),
    queryAll<CrashReportGcDbRow>(
      env.CATALOG_DB,
      SELECT_EXPIRED_CRASH_REPORTS_PREVIEW_SQL,
      [crashReportCutoff, CRASH_REPORTS_GC_PREVIEW_LIMIT],
    ),
  ]);
  const prunedReleases = selectPrunableReleases(
    releaseRows,
    releaseIdsWithRemainingPresentVariants,
    staleCutoff,
  );
  const prunedCrashReportsCount = Number(expiredCrashCountRow?.count ?? 0);
  const prunedCrashReports: Array<GcPrunedCrashReport> = expiredCrashRows.map(
    (row) => ({
      id: Number(row.id),
      crashKind: normalizeCrashKind(row.crash_kind),
      errorSummary: row.error_summary,
      createdAt: row.created_at,
    }),
  );

  if (dryRun) {
    const payload: RunGcResponse = {
      dryRun: true,
      deletedCount: 0,
      candidates,
      orphanedApkKeys,
      prunedReleases,
      prunedClientReleases,
      prunedCatalogKeys,
      prunedBackupKeys,
      orphanedAssetKeys,
      prunedCrashReportsCount,
      prunedCrashReports,
    };
    return adminJson(payload, 200);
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

  for (const clientRel of prunedClientReleases) {
    await executeSql(env.CATALOG_DB, DELETE_CLIENT_RELEASE_BY_ID_SQL, [
      clientRel.id,
    ]);
    if (
      !protectedR2Keys.has(clientRel.r2Key) &&
      !deletedR2Keys.has(clientRel.r2Key)
    ) {
      await env.APKS_BUCKET.delete(clientRel.r2Key);
      deletedR2Keys.add(clientRel.r2Key);
    }
  }

  for (const orphanKey of orphanedApkKeys) {
    if (!deletedR2Keys.has(orphanKey)) {
      await env.APKS_BUCKET.delete(orphanKey);
      deletedR2Keys.add(orphanKey);
    }
  }

  for (const pruned of prunedReleases) {
    await executeSql(env.CATALOG_DB, DELETE_VARIANTS_BY_RELEASE_SQL, [
      pruned.releaseId,
    ]);
    await executeSql(env.CATALOG_DB, DELETE_RELEASE_BY_ID_SQL, [
      pruned.releaseId,
    ]);
  }

  const assetsToDelete = [
    ...prunedCatalogKeys,
    ...prunedBackupKeys,
    ...orphanedAssetKeys,
  ];
  for (const assetKey of assetsToDelete) {
    await env.ASSETS_BUCKET.delete(assetKey);
  }

  if (prunedCrashReportsCount > 0) {
    await executeSql(env.CATALOG_DB, DELETE_EXPIRED_CRASH_REPORTS_SQL, [
      crashReportCutoff,
    ]);
  }

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "gc.run",
    targetType: "r2_apks",
    targetId: "gc",
    diff: {
      candidateCount: candidates.length,
      deletedObjects: [...deletedR2Keys],
      deletedOrphanedApkKeys: orphanedApkKeys,
      prunedReleaseIds: prunedReleases.map((item) => item.releaseId),
      prunedClientReleaseVersionCodes: prunedClientReleases.map(
        (item) => item.versionCode,
      ),
      prunedCatalogKeys,
      prunedBackupKeys,
      deletedOrphanedAssetKeys: orphanedAssetKeys,
      prunedCrashReportsCount,
    },
    createdAt: now,
  });

  const payload: RunGcResponse = {
    dryRun: false,
    deletedCount: candidates.length,
    candidates,
    orphanedApkKeys,
    prunedReleases,
    prunedClientReleases,
    prunedCatalogKeys,
    prunedBackupKeys,
    orphanedAssetKeys,
    prunedCrashReportsCount,
    prunedCrashReports,
  };
  return adminJson(payload, 200);
}

export async function deleteUnreferencedApkKeys(
  env: AdminEnv,
  candidateKeys: ReadonlySet<string>,
): Promise<Array<string>> {
  const deleted: Array<string> = [];
  for (const r2Key of candidateKeys) {
    const [presentVariant, clientRelease] = await Promise.all([
      queryOne<{ id: number }>(
        env.CATALOG_DB,
        SELECT_PRESENT_VARIANT_BY_KEY_SQL,
        [r2Key],
      ),
      queryOne<{ id: number }>(
        env.CATALOG_DB,
        SELECT_CLIENT_RELEASE_BY_KEY_SQL,
        [r2Key],
      ),
    ]);
    if (presentVariant === null && clientRelease === null) {
      await env.APKS_BUCKET.delete(r2Key);
      deleted.push(r2Key);
    }
  }
  return deleted.sort();
}

export async function deleteUnreferencedAssetKeys(
  env: AdminEnv,
  candidateKeys: ReadonlySet<string>,
): Promise<Array<string>> {
  if (candidateKeys.size === 0) {
    return [];
  }

  const remainingRows = await queryAll<AssetKeySourceRow>(
    env.CATALOG_DB,
    SELECT_ALL_ASSET_REFS_SQL,
  );
  const referencedKeys = new Set<string>();
  for (const row of remainingRows) {
    for (const key of collectAssetKeysFromRow(row)) {
      referencedKeys.add(key);
    }
  }

  const deleted: Array<string> = [];
  for (const key of candidateKeys) {
    if (!referencedKeys.has(key)) {
      await env.ASSETS_BUCKET.delete(key);
      deleted.push(key);
    }
  }
  return deleted.sort();
}

export function collectAssetKeysFromRow(row: AssetKeySourceRow): Array<string> {
  const keys: Array<string> = [];
  const webpKey = resolveArtR2Key(row.webp_sha256);
  if (webpKey !== null) {
    keys.push(webpKey);
  }
  const thumbKey = resolveArtR2Key(row.thumb_webp_sha256);
  if (thumbKey !== null) {
    keys.push(thumbKey);
  }
  const rawKey = row.raw_r2_key.trim();
  if (rawKey.length > 0) {
    keys.push(rawKey);
  }
  return keys;
}

async function findOrphanedApkKeys(
  bucket: R2Bucket,
  protectedR2Keys: ReadonlySet<string>,
  candidateR2Keys: ReadonlySet<string>,
  cutoffMs: number,
): Promise<Array<string>> {
  const objects = await listAllR2Objects(bucket);
  const orphans: Array<string> = [];
  for (const object of objects) {
    if (!APK_KEY_PATTERN.test(object.key)) {
      continue;
    }
    if (protectedR2Keys.has(object.key) || candidateR2Keys.has(object.key)) {
      continue;
    }
    if (object.uploaded.getTime() > cutoffMs) {
      continue;
    }
    orphans.push(object.key);
  }
  return orphans.sort();
}

async function findStaleCatalogKeys(
  db: D1Database,
  assetsBucket: R2Bucket,
  inFlightCutoffMs: number,
): Promise<Array<string>> {
  const [recentRows, pointerObj, catalogObjects] = await Promise.all([
    queryAll<{ catalog_sha256: string }>(db, SELECT_RECENT_PUBLISH_SHAS_SQL, [
      CATALOG_SNAPSHOTS_KEEP_COUNT,
    ]),
    assetsBucket.get(POINTER_R2_KEY),
    listAllR2Objects(assetsBucket, PUBLIC_CATALOG_PREFIX),
  ]);

  const protectedShas = new Set<string>();
  for (const row of recentRows) {
    const normalized = row.catalog_sha256.trim().toLowerCase();
    if (isValidSha256(normalized)) {
      protectedShas.add(normalized);
    }
  }

  if (pointerObj !== null) {
    try {
      const parsed: unknown = JSON.parse(await pointerObj.text());
      if (
        isPlainObject(parsed) &&
        typeof parsed.catalogSha256 === "string" &&
        isValidSha256(parsed.catalogSha256.trim().toLowerCase())
      ) {
        protectedShas.add(parsed.catalogSha256.trim().toLowerCase());
      }
    } catch {
      // Ignore malformed pointer JSON; publish_history still protects recent snapshots.
    }
  }

  const staleKeys: Array<string> = [];
  for (const object of catalogObjects) {
    const match = CATALOG_KEY_PATTERN.exec(object.key);
    if (match === null) {
      continue;
    }
    const sha256 = match[1];
    if (protectedShas.has(sha256)) {
      continue;
    }
    if (object.uploaded.getTime() > inFlightCutoffMs) {
      continue;
    }
    staleKeys.push(object.key);
  }
  return staleKeys.sort();
}

async function findStaleBackupKeys(
  assetsBucket: R2Bucket,
): Promise<Array<string>> {
  const objects = await listAllR2Objects(assetsBucket, BACKUPS_PREFIX);
  const keysByDate = new Map<string, Array<string>>();

  for (const object of objects) {
    const match = BACKUP_KEY_PATTERN.exec(object.key);
    if (match === null) {
      continue;
    }
    const date = match[1];
    if (!isValidIsoDate(date)) {
      continue;
    }
    const list = keysByDate.get(date);
    if (list) {
      list.push(object.key);
    } else {
      keysByDate.set(date, [object.key]);
    }
  }

  const sortedDatesDesc = [...keysByDate.keys()].sort((a, b) =>
    b.localeCompare(a),
  );
  const staleKeys: Array<string> = [];
  for (const date of sortedDatesDesc.slice(BACKUP_DAYS_KEEP_COUNT)) {
    const dateKeys = keysByDate.get(date);
    if (dateKeys) {
      staleKeys.push(...dateKeys);
    }
  }
  return staleKeys.sort();
}

async function findOrphanedAssetKeys(
  db: D1Database,
  assetsBucket: R2Bucket,
  graceCutoffMs: number,
): Promise<Array<string>> {
  const [assetRows, artObjects, rawObjects] = await Promise.all([
    queryAll<AssetKeySourceRow>(db, SELECT_ALL_ASSET_REFS_SQL),
    listAllR2Objects(assetsBucket, PUBLIC_ART_PREFIX),
    listAllR2Objects(assetsBucket, RAW_ASSET_PREFIX),
  ]);

  const referencedKeys = new Set<string>();
  for (const row of assetRows) {
    for (const key of collectAssetKeysFromRow(row)) {
      referencedKeys.add(key);
    }
  }

  const orphans: Array<string> = [];
  for (const object of [...artObjects, ...rawObjects]) {
    if (referencedKeys.has(object.key)) {
      continue;
    }
    if (object.uploaded.getTime() > graceCutoffMs) {
      continue;
    }
    orphans.push(object.key);
  }
  return orphans.sort();
}

export async function listAllR2Objects(
  bucket: R2Bucket,
  prefix?: string,
): Promise<Array<R2Object>> {
  const objects: Array<R2Object> = [];
  let cursor: string | undefined;

  while (true) {
    const options: R2ListOptions = {};
    if (prefix !== undefined) {
      options.prefix = prefix;
    }
    if (cursor !== undefined) {
      options.cursor = cursor;
    }
    const page = await bucket.list(options);
    objects.push(...page.objects);
    if (!page.truncated || page.cursor === undefined) {
      break;
    }
    cursor = page.cursor;
  }

  return objects;
}

function resolveArtR2Key(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (isValidArtFilename(normalized)) {
    return `${PUBLIC_ART_PREFIX}${normalized}`;
  }
  if (isValidSha256(normalized)) {
    return `${PUBLIC_ART_PREFIX}${normalized}.webp`;
  }
  return null;
}

function partitionClientReleasesForGc(
  rows: ReadonlyArray<ClientReleaseGcDbRow>,
): ClientReleaseGcPartition {
  const keptClientReleases: Array<ClientReleaseGcDbRow> = [];
  const prunedClientReleases: Array<GcClientReleaseCandidate> = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (i < CLIENT_RELEASES_KEEP_COUNT || Number(row.is_current) === 1) {
      keptClientReleases.push(row);
    } else {
      prunedClientReleases.push({
        id: Number(row.id),
        versionCode: Number(row.version_code),
        versionName: row.version_name,
        sha256: row.sha256,
        r2Key: row.r2_key,
        releasedAt: row.released_at,
      });
    }
  }

  return { keptClientReleases, prunedClientReleases };
}

function selectPrunableReleases(
  releaseRows: ReadonlyArray<ReleasePruneDbRow>,
  releaseIdsWithRemainingPresentVariants: ReadonlySet<number>,
  staleCutoff: string,
): Array<GcPrunedRelease> {
  const keptHistoryCountsByPkg = new Map<string, number>();
  const keptHistoryReleaseIds = new Set<number>();

  for (const row of releaseRows) {
    if (row.state !== "approved" && row.state !== "superseded") {
      continue;
    }
    const count = keptHistoryCountsByPkg.get(row.package_name) ?? 0;
    if (count < APP_RELEASES_KEEP_COUNT) {
      keptHistoryCountsByPkg.set(row.package_name, count + 1);
      keptHistoryReleaseIds.add(Number(row.id));
    }
  }

  const prunable: Array<GcPrunedRelease> = [];
  for (const row of releaseRows) {
    const id = Number(row.id);
    const approvedId =
      row.approved_release_id === null ? null : Number(row.approved_release_id);
    const previousId =
      row.previous_release_id === null ? null : Number(row.previous_release_id);

    if (id === approvedId || id === previousId) {
      continue;
    }
    if (releaseIdsWithRemainingPresentVariants.has(id)) {
      continue;
    }

    if (shouldPruneReleaseRow(row, keptHistoryReleaseIds, staleCutoff)) {
      prunable.push({
        releaseId: id,
        packageName: row.package_name,
        versionCode:
          row.version_code === null ? null : Number(row.version_code),
        versionName: row.version_name,
        state: row.state,
      });
    }
  }

  return prunable;
}

function shouldPruneReleaseRow(
  row: ReleasePruneDbRow,
  keptHistoryReleaseIds: ReadonlySet<number>,
  staleCutoff: string,
): boolean {
  const id = Number(row.id);
  const state = row.state;
  switch (state) {
    case "approved":
    case "superseded": {
      if (keptHistoryReleaseIds.has(id)) {
        return false;
      }
      const retiredAt = row.superseded_at ?? row.created_at;
      return retiredAt <= staleCutoff;
    }
    case "rejected":
      return true;
    case "rolled_back": {
      const retiredAt = row.superseded_at ?? row.created_at;
      return retiredAt <= staleCutoff;
    }
    case "candidate":
      return row.created_at <= staleCutoff;
    case "quarantined":
      return false;
    default:
      return assertNever(state);
  }
}

function normalizeCrashKind(raw: string): CrashKind {
  switch (raw) {
    case "flutter":
    case "dart":
    case "android":
    case "unknown":
      return raw;
    default:
      return "unknown";
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected release state: ${String(value)}`);
}
