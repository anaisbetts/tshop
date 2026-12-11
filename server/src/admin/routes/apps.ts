import type {
  AdminAppSummary,
  AppStatus,
  BulkGitHubStarsItem,
  BulkGitHubStarsResultItem,
  BulkSearchTagsItem,
  BulkSearchTagsResultItem,
  BulkUpdateGitHubStarsResponse,
  BulkUpdateSearchTagsResponse,
  DeleteAppResponse,
  GetAppResponse,
  JsonObject,
  ListAppsResponse,
  MutateAppResponse,
  RehostMode,
  SearchTagUpdateMode,
  SourceType,
} from "@tshop/shared";
import {
  diffSearchTags,
  isValidPackageName,
  isValidSlug,
  mergeSearchTags,
  normalizeSearchTags,
} from "@tshop/shared";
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
  readBackdropColors,
  readCategoryId,
  readJsonObjectField,
  readLocalizedString,
  readLocalizedStringArray,
  readOptionalBoolean,
  readOptionalNullableString,
  readOptionalNumber,
  readOptionalString,
  readRequiredInt,
  readRequiredReason,
  readRequiredString,
  readStringArray,
  toJsonObject,
} from "../http";
import type { ParseResult } from "../http";
import {
  getAppRow,
  getCategoryRow,
  loadReleasesWithVariants,
  mapAppAssetRow,
  mapAppCertRow,
  mapAppRow,
} from "../mappers";
import type { AppAssetDbRow, AppCertDbRow, AppDbRow } from "../mappers";
import {
  collectAssetKeysFromRow,
  deleteUnreferencedApkKeys,
  deleteUnreferencedAssetKeys,
} from "./gc";
import type { AssetKeySourceRow } from "./gc";

const DELIST_GC_GRACE_DAYS = 7;

const SELECT_APP_BY_SLUG_SQL = `SELECT package_name
FROM apps
WHERE slug = ?
LIMIT 1`;

const INSERT_APP_SQL = `INSERT INTO apps (
  package_name,
  slug,
  status,
  rehost_mode,
  landing_reason_i18n,
  landing_url,
  name_i18n,
  summary_i18n,
  description_i18n,
  compat_notes_i18n,
  publisher,
  homepage_url,
  primary_category,
  search_tags,
  capabilities,
  backdrop_colors,
  backdrop_angle,
  icon_scale,
  seed_rank,
  editorial_pin,
  github_stars,
  github_stars_updated_at,
  source_type,
  source_config,
  license_spdx,
  license_notes,
  created_at,
  updated_at
) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *`;

const SELECT_CERTS_FOR_APP_SQL = `SELECT *
FROM app_certs
WHERE package_name = ?
ORDER BY id ASC`;

const SELECT_ASSETS_FOR_APP_SQL = `SELECT *
FROM app_assets
WHERE package_name = ?
ORDER BY kind ASC, sort_order ASC, id ASC`;

const SELECT_PRESENT_VARIANTS_FOR_APP_SQL = `SELECT rv.id, rv.r2_key
FROM release_variants rv
JOIN releases r ON r.id = rv.release_id
WHERE r.package_name = ?
  AND rv.r2_present = 1`;

const SELECT_OTHER_VARIANT_R2_KEY_SQL = `SELECT rv.id
FROM release_variants rv
JOIN releases r ON r.id = rv.release_id
WHERE rv.r2_key = ?
  AND rv.r2_present = 1
  AND r.package_name != ?
LIMIT 1`;

const SELECT_CLIENT_RELEASE_R2_KEY_SQL = `SELECT id
FROM client_releases
WHERE r2_key = ?
LIMIT 1`;

const MARK_APP_VARIANTS_IMMEDIATE_GC_SQL = `UPDATE release_variants
SET r2_present = 0, r2_gc_after = ?
WHERE release_id IN (SELECT id FROM releases WHERE package_name = ?)
  AND r2_present = 1`;

const STAMP_APP_VARIANTS_GC_SQL = `UPDATE release_variants
SET r2_gc_after = ?
WHERE release_id IN (SELECT id FROM releases WHERE package_name = ?)
  AND r2_present = 1
  AND r2_gc_after IS NULL`;

const UPDATE_APP_STATUS_SQL = `UPDATE apps
SET status = ?, updated_at = ?
WHERE package_name = ?
RETURNING *`;

const SELECT_ALL_APP_SEARCH_TAGS_SQL = `SELECT package_name, slug, search_tags
FROM apps`;

const UPDATE_APP_SEARCH_TAGS_SQL = `UPDATE apps
SET search_tags = ?, updated_at = ?
WHERE package_name = ?`;

const SELECT_ALL_APP_GITHUB_STARS_SQL = `SELECT package_name, slug, github_stars
FROM apps`;

const UPDATE_APP_GITHUB_STARS_SQL = `UPDATE apps
SET github_stars = ?, github_stars_updated_at = ?, updated_at = ?
WHERE package_name = ?`;

interface VariantKeyRow {
  id: number;
  r2_key: string;
}

interface AppSearchTagsRow {
  package_name: string;
  slug: string;
  search_tags: string;
}

interface PendingSearchTagsUpdate {
  packageName: string;
  before: Array<string>;
  after: Array<string>;
  added: Array<string>;
  removed: Array<string>;
}

interface AppGitHubStarsRow {
  package_name: string;
  slug: string;
  github_stars: number | null;
}

interface PendingGitHubStarsUpdate {
  packageName: string;
  before: number | null;
  after: number | null;
}

export async function handleAppsCollection(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return listApps(request, env);
    case "POST":
      return createApp(request, env, auth);
    default:
      return adminMethodNotAllowed("GET, POST");
  }
}

export async function handleAppItem(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  switch (request.method) {
    case "GET":
      return getApp(env, packageName);
    case "PATCH":
      return updateApp(request, env, auth, packageName);
    case "DELETE":
      return deleteApp(request, env, auth, packageName);
    default:
      return adminMethodNotAllowed("GET, PATCH, DELETE");
  }
}

export async function handleAppStatus(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const existingRow = await getAppRow(env.CATALOG_DB, packageName);
  if (existingRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const statusResult = parseAppStatus(bodyResult.value.status);
  if (!statusResult.ok) {
    return statusResult.response;
  }

  const immediateGcResult = readOptionalBoolean(
    bodyResult.value,
    "immediateGc",
  );
  if (!immediateGcResult.ok) {
    return immediateGcResult.response;
  }

  const reasonResult = readOptionalString(bodyResult.value, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  if (statusResult.value === "delisted" && trimmedReason === null) {
    return adminError(
      "reason_required",
      'A non-empty "reason" is required when delisting an app.',
      400,
    );
  }

  const now = nowIso();
  const immediateGc = immediateGcResult.value === true;

  if (statusResult.value === "delisted") {
    await applyDelistGc(env, packageName, now, immediateGc);
  }

  const updatedRow = await queryOne<AppDbRow>(
    env.CATALOG_DB,
    UPDATE_APP_STATUS_SQL,
    [statusResult.value, now, packageName],
  );
  if (updatedRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const app = mapAppRow(updatedRow);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "app.status",
    targetType: "app",
    targetId: packageName,
    reason: trimmedReason,
    diff: {
      packageName,
      previousStatus: existingRow.status,
      status: statusResult.value,
      immediateGc,
    },
    createdAt: now,
  });

  const payload: MutateAppResponse = { app };
  return adminJson(payload, 200);
}

export async function handleBulkSearchTags(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const modeResult =
    body.mode === undefined
      ? { ok: true as const, value: "merge" as SearchTagUpdateMode }
      : parseSearchTagUpdateMode(body.mode);
  if (!modeResult.ok) {
    return modeResult.response;
  }
  const mode = modeResult.value;

  const dryRunResult = readOptionalBoolean(body, "dryRun");
  if (!dryRunResult.ok) {
    return dryRunResult.response;
  }
  const dryRun = dryRunResult.value === true;

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  const itemsResult = parseBulkSearchTagsItems(body.items, mode);
  if (!itemsResult.ok) {
    return itemsResult.response;
  }

  const rows = await queryAll<AppSearchTagsRow>(
    env.CATALOG_DB,
    SELECT_ALL_APP_SEARCH_TAGS_SQL,
  );
  const byPackage = new Map<string, AppSearchTagsRow>();
  const bySlug = new Map<string, AppSearchTagsRow>();
  for (const row of rows) {
    byPackage.set(row.package_name, row);
    bySlug.set(row.slug, row);
  }

  const seenPackages = new Set<string>();
  const results: Array<BulkSearchTagsResultItem> = [];
  const pendingUpdates: Array<PendingSearchTagsUpdate> = [];
  let updatedCount = 0;
  let unchangedCount = 0;
  let notFoundCount = 0;

  for (const item of itemsResult.value) {
    const matched = byPackage.get(item.app) ?? bySlug.get(item.app) ?? null;
    if (matched === null) {
      notFoundCount++;
      results.push({
        input: item.app,
        packageName: null,
        slug: null,
        status: "not_found",
        before: [],
        after: [],
        added: [],
        removed: [],
      });
      continue;
    }

    if (seenPackages.has(matched.package_name)) {
      return adminError(
        "bad_request",
        `Duplicate target app "${matched.package_name}" (matched by "${item.app}") in bulk search-tags request.`,
        400,
      );
    }
    seenPackages.add(matched.package_name);

    const before = parseSearchTagsColumn(matched.search_tags);
    const after = computeNextSearchTags(before, item, mode);
    const diff = diffSearchTags(before, after);

    if (!diff.changed) {
      unchangedCount++;
      results.push({
        input: item.app,
        packageName: matched.package_name,
        slug: matched.slug,
        status: "unchanged",
        before,
        after,
        added: [],
        removed: [],
      });
      continue;
    }

    updatedCount++;
    results.push({
      input: item.app,
      packageName: matched.package_name,
      slug: matched.slug,
      status: "updated",
      before,
      after,
      added: diff.added,
      removed: diff.removed,
    });
    pendingUpdates.push({
      packageName: matched.package_name,
      before,
      after,
      added: diff.added,
      removed: diff.removed,
    });
  }

  if (!dryRun && pendingUpdates.length > 0) {
    const now = nowIso();
    for (const update of pendingUpdates) {
      await executeSql(env.CATALOG_DB, UPDATE_APP_SEARCH_TAGS_SQL, [
        JSON.stringify(update.after),
        now,
        update.packageName,
      ]);
      await recordAuditLog(env.CATALOG_DB, {
        actor: auth.actor,
        action: "app.search_tags.backfill",
        targetType: "app",
        targetId: update.packageName,
        reason: trimmedReason,
        diff: {
          packageName: update.packageName,
          mode,
          before: update.before,
          after: update.after,
          added: update.added,
          removed: update.removed,
        },
        createdAt: now,
      });
    }
  }

  const payload: BulkUpdateSearchTagsResponse = {
    dryRun,
    mode,
    updatedCount,
    unchangedCount,
    notFoundCount,
    results,
  };
  return adminJson(payload, 200);
}

export async function handleBulkGitHubStars(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const dryRunResult = readOptionalBoolean(body, "dryRun");
  if (!dryRunResult.ok) {
    return dryRunResult.response;
  }
  const dryRun = dryRunResult.value === true;

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  const itemsResult = parseBulkGitHubStarsItems(body.items);
  if (!itemsResult.ok) {
    return itemsResult.response;
  }

  const rows = await queryAll<AppGitHubStarsRow>(
    env.CATALOG_DB,
    SELECT_ALL_APP_GITHUB_STARS_SQL,
  );
  const byPackage = new Map<string, AppGitHubStarsRow>();
  const bySlug = new Map<string, AppGitHubStarsRow>();
  for (const row of rows) {
    byPackage.set(row.package_name, row);
    bySlug.set(row.slug, row);
  }

  const seenPackages = new Set<string>();
  const results: Array<BulkGitHubStarsResultItem> = [];
  const pendingUpdates: Array<PendingGitHubStarsUpdate> = [];
  let updatedCount = 0;
  let unchangedCount = 0;
  let notFoundCount = 0;

  for (const item of itemsResult.value) {
    const matched = byPackage.get(item.app) ?? bySlug.get(item.app) ?? null;
    if (matched === null) {
      notFoundCount++;
      results.push({
        input: item.app,
        packageName: null,
        slug: null,
        status: "not_found",
        before: null,
        after: item.githubStars,
      });
      continue;
    }

    if (seenPackages.has(matched.package_name)) {
      return adminError(
        "bad_request",
        `Duplicate target app "${matched.package_name}" (matched by "${item.app}") in bulk github-stars request.`,
        400,
      );
    }
    seenPackages.add(matched.package_name);

    const before =
      matched.github_stars === null || matched.github_stars === undefined
        ? null
        : Number(matched.github_stars);
    const after = item.githubStars;

    if (before === after) {
      unchangedCount++;
      results.push({
        input: item.app,
        packageName: matched.package_name,
        slug: matched.slug,
        status: "unchanged",
        before,
        after,
      });
      continue;
    }

    updatedCount++;
    results.push({
      input: item.app,
      packageName: matched.package_name,
      slug: matched.slug,
      status: "updated",
      before,
      after,
    });
    pendingUpdates.push({
      packageName: matched.package_name,
      before,
      after,
    });
  }

  if (!dryRun && pendingUpdates.length > 0) {
    const now = nowIso();
    for (const update of pendingUpdates) {
      await executeSql(env.CATALOG_DB, UPDATE_APP_GITHUB_STARS_SQL, [
        update.after,
        update.after === null ? null : now,
        now,
        update.packageName,
      ]);
      await recordAuditLog(env.CATALOG_DB, {
        actor: auth.actor,
        action: "app.github_stars.sync",
        targetType: "app",
        targetId: update.packageName,
        reason: trimmedReason,
        diff: {
          packageName: update.packageName,
          before: update.before,
          after: update.after,
        },
        createdAt: now,
      });
    }
  }

  const payload: BulkUpdateGitHubStarsResponse = {
    dryRun,
    updatedCount,
    unchangedCount,
    notFoundCount,
    results,
  };
  return adminJson(payload, 200);
}

async function listApps(request: Request, env: AdminEnv): Promise<Response> {
  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const categoryParam = url.searchParams.get("category");
  const rehostModeParam = url.searchParams.get("rehostMode");
  const needsAttentionParam = url.searchParams.get("needsAttention");
  const includeSummaryParam = url.searchParams.get("includeSummary");

  const conditions: Array<string> = [];
  const params: Array<unknown> = [];

  if (statusParam !== null && statusParam.length > 0) {
    const parsedStatus = parseAppStatus(statusParam);
    if (!parsedStatus.ok) {
      return parsedStatus.response;
    }
    conditions.push("a.status = ?");
    params.push(parsedStatus.value);
  }

  if (categoryParam !== null && categoryParam.length > 0) {
    const parsedCategory = readCategoryId(categoryParam, "category");
    if (!parsedCategory.ok) {
      return parsedCategory.response;
    }
    conditions.push("a.primary_category = ?");
    params.push(parsedCategory.value);
  }

  if (rehostModeParam !== null && rehostModeParam.length > 0) {
    const parsedMode = parseRehostMode(rehostModeParam);
    if (!parsedMode.ok) {
      return parsedMode.response;
    }
    conditions.push("a.rehost_mode = ?");
    params.push(parsedMode.value);
  }

  if (
    needsAttentionParam === "1" ||
    needsAttentionParam?.toLowerCase() === "true"
  ) {
    conditions.push(
      "EXISTS (SELECT 1 FROM releases r WHERE r.package_name = a.package_name AND r.state = 'quarantined')",
    );
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT a.* FROM apps a ${whereClause} ORDER BY a.seed_rank ASC, a.slug ASC`;
  const rows = await queryAll<AppDbRow>(env.CATALOG_DB, sql, params);
  const apps = rows.map(mapAppRow);

  const includeSummary =
    includeSummaryParam === "1" ||
    includeSummaryParam?.toLowerCase() === "true";

  if (!includeSummary) {
    const payload: ListAppsResponse = { apps };
    return adminJson(payload, 200);
  }

  const [approvedRows, quarantinedRows, iconRows] = await Promise.all([
    queryAll<{
      id: number;
      package_name: string;
      version_code: number | null;
      version_name: string;
      released_at: string;
    }>(
      env.CATALOG_DB,
      `SELECT r.id, r.package_name, r.version_code, r.version_name, r.released_at
FROM releases r
JOIN apps a ON a.approved_release_id = r.id`,
    ),
    queryAll<{ package_name: string; count: number }>(
      env.CATALOG_DB,
      `SELECT package_name, COUNT(*) AS count
FROM releases
WHERE state = 'quarantined'
GROUP BY package_name`,
    ),
    queryAll<{ package_name: string; webp_sha256: string }>(
      env.CATALOG_DB,
      `SELECT package_name, webp_sha256
FROM app_assets
WHERE kind = 'icon'`,
    ),
  ]);

  const approvedByPkg = new Map(
    approvedRows.map((row) => [
      row.package_name,
      {
        id: Number(row.id),
        versionCode:
          row.version_code === null ? null : Number(row.version_code),
        versionName: row.version_name,
        releasedAt: row.released_at,
      },
    ]),
  );
  const quarantinedByPkg = new Map(
    quarantinedRows.map((row) => [row.package_name, Number(row.count)]),
  );
  const iconByPkg = new Map(
    iconRows.map((row) => [row.package_name, row.webp_sha256]),
  );

  const summaries: Record<string, AdminAppSummary> = {};
  for (const app of apps) {
    summaries[app.packageName] = {
      approvedRelease: approvedByPkg.get(app.packageName) ?? null,
      quarantinedCount: quarantinedByPkg.get(app.packageName) ?? 0,
      iconWebpSha256: iconByPkg.get(app.packageName) ?? null,
    };
  }

  const payload: ListAppsResponse = { apps, summaries };
  return adminJson(payload, 200);
}

async function getApp(env: AdminEnv, packageName: string): Promise<Response> {
  const appRow = await getAppRow(env.CATALOG_DB, packageName);
  if (appRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const [certRows, releases, assetRows] = await Promise.all([
    queryAll<AppCertDbRow>(env.CATALOG_DB, SELECT_CERTS_FOR_APP_SQL, [
      packageName,
    ]),
    loadReleasesWithVariants(env.CATALOG_DB, packageName),
    queryAll<AppAssetDbRow>(env.CATALOG_DB, SELECT_ASSETS_FOR_APP_SQL, [
      packageName,
    ]),
  ]);

  const payload: GetAppResponse = {
    app: mapAppRow(appRow),
    certs: certRows.map(mapAppCertRow),
    releases,
    assets: assetRows.map(mapAppAssetRow),
  };
  return adminJson(payload, 200);
}

async function createApp(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const packageNameResult = readRequiredString(body, "packageName");
  if (!packageNameResult.ok) {
    return packageNameResult.response;
  }
  if (!isValidPackageName(packageNameResult.value)) {
    return adminError(
      "validation_failed",
      `Invalid packageName "${packageNameResult.value}".`,
      400,
    );
  }

  const slugResult = readRequiredString(body, "slug");
  if (!slugResult.ok) {
    return slugResult.response;
  }
  if (!isValidSlug(slugResult.value)) {
    return adminError(
      "validation_failed",
      `Invalid slug "${slugResult.value}".`,
      400,
    );
  }

  const rehostModeResult = parseRehostMode(body.rehostMode);
  if (!rehostModeResult.ok) {
    return rehostModeResult.response;
  }

  const landingReasonResult =
    body.landingReason === undefined || body.landingReason === null
      ? { ok: true as const, value: null }
      : readLocalizedString(body.landingReason, "landingReason");
  if (!landingReasonResult.ok) {
    return landingReasonResult.response;
  }

  const landingUrlResult = readOptionalNullableString(body, "landingUrl");
  if (!landingUrlResult.ok) {
    return landingUrlResult.response;
  }

  const nameResult = readLocalizedString(body.name, "name");
  if (!nameResult.ok) {
    return nameResult.response;
  }

  const summaryResult = readLocalizedString(body.summary, "summary");
  if (!summaryResult.ok) {
    return summaryResult.response;
  }

  const descriptionResult = readLocalizedStringArray(
    body.description,
    "description",
  );
  if (!descriptionResult.ok) {
    return descriptionResult.response;
  }

  const compatNotesResult =
    body.compatNotes === undefined || body.compatNotes === null
      ? { ok: true as const, value: null }
      : readLocalizedStringArray(body.compatNotes, "compatNotes", true);
  if (!compatNotesResult.ok) {
    return compatNotesResult.response;
  }

  const publisherResult = readRequiredString(body, "publisher");
  if (!publisherResult.ok) {
    return publisherResult.response;
  }

  const homepageUrlResult = readRequiredString(body, "homepageUrl");
  if (!homepageUrlResult.ok) {
    return homepageUrlResult.response;
  }

  const categoryResult = readCategoryId(body.primaryCategory);
  if (!categoryResult.ok) {
    return categoryResult.response;
  }

  const searchTagsResult =
    body.searchTags === undefined
      ? { ok: true as const, value: [] as Array<string> }
      : readStringArray(body.searchTags, "searchTags");
  if (!searchTagsResult.ok) {
    return searchTagsResult.response;
  }

  const capabilitiesResult =
    body.capabilities === undefined
      ? { ok: true as const, value: [] as Array<string> }
      : readStringArray(body.capabilities, "capabilities");
  if (!capabilitiesResult.ok) {
    return capabilitiesResult.response;
  }

  const backdropColorsResult = readBackdropColors(body.backdropColors);
  if (!backdropColorsResult.ok) {
    return backdropColorsResult.response;
  }

  const backdropAngleResult = readOptionalNumber(body, "backdropAngle");
  if (!backdropAngleResult.ok) {
    return backdropAngleResult.response;
  }

  const iconScaleResult = readOptionalNumber(body, "iconScale");
  if (!iconScaleResult.ok) {
    return iconScaleResult.response;
  }
  const iconScale = iconScaleResult.value ?? 1.0;
  if (iconScale <= 0) {
    return adminError(
      "validation_failed",
      'Field "iconScale" must be greater than 0.',
      400,
    );
  }

  const seedRankResult = readRequiredInt(body, "seedRank", 1);
  if (!seedRankResult.ok) {
    return seedRankResult.response;
  }

  const editorialPinResult = readOptionalNullableInt(body, "editorialPin", 1);
  if (!editorialPinResult.ok) {
    return editorialPinResult.response;
  }

  const githubStarsResult = readOptionalNullableInt(body, "githubStars", 0);
  if (!githubStarsResult.ok) {
    return githubStarsResult.response;
  }

  const sourceTypeResult =
    body.sourceType === undefined
      ? { ok: true as const, value: "none" as SourceType }
      : parseSourceType(body.sourceType);
  if (!sourceTypeResult.ok) {
    return sourceTypeResult.response;
  }

  const sourceConfigResult =
    body.sourceConfig === undefined
      ? { ok: true as const, value: {} }
      : readJsonObjectField(body.sourceConfig, "sourceConfig");
  if (!sourceConfigResult.ok) {
    return sourceConfigResult.response;
  }

  const licenseSpdxResult = readRequiredString(body, "licenseSpdx");
  if (!licenseSpdxResult.ok) {
    return licenseSpdxResult.response;
  }

  const licenseNotesResult = readOptionalNullableString(body, "licenseNotes");
  if (!licenseNotesResult.ok) {
    return licenseNotesResult.response;
  }

  const [existingPkg, existingSlug, existingCategory] = await Promise.all([
    getAppRow(env.CATALOG_DB, packageNameResult.value),
    queryOne<{ package_name: string }>(env.CATALOG_DB, SELECT_APP_BY_SLUG_SQL, [
      slugResult.value,
    ]),
    getCategoryRow(env.CATALOG_DB, categoryResult.value),
  ]);

  if (existingPkg !== null) {
    return adminError(
      "conflict",
      `App with packageName "${packageNameResult.value}" already exists.`,
      409,
    );
  }
  if (existingSlug !== null) {
    return adminError(
      "conflict",
      `App with slug "${slugResult.value}" already exists.`,
      409,
    );
  }
  if (existingCategory === null) {
    return adminError(
      "validation_failed",
      `Unknown category "${categoryResult.value}". Create it first via POST /api/admin/categories.`,
      400,
    );
  }

  const now = nowIso();
  const insertedRow = await queryOne<AppDbRow>(env.CATALOG_DB, INSERT_APP_SQL, [
    packageNameResult.value,
    slugResult.value,
    rehostModeResult.value,
    landingReasonResult.value === null
      ? null
      : JSON.stringify(landingReasonResult.value),
    landingUrlResult.value ?? null,
    JSON.stringify(nameResult.value),
    JSON.stringify(summaryResult.value),
    JSON.stringify(descriptionResult.value),
    compatNotesResult.value === null
      ? null
      : JSON.stringify(compatNotesResult.value),
    publisherResult.value,
    homepageUrlResult.value,
    categoryResult.value,
    JSON.stringify(normalizeSearchTags(searchTagsResult.value)),
    JSON.stringify(capabilitiesResult.value),
    JSON.stringify(backdropColorsResult.value),
    backdropAngleResult.value ?? 160,
    iconScale,
    seedRankResult.value,
    editorialPinResult.value ?? null,
    githubStarsResult.value ?? null,
    githubStarsResult.value !== undefined && githubStarsResult.value !== null
      ? now
      : null,
    sourceTypeResult.value,
    JSON.stringify(sourceConfigResult.value),
    licenseSpdxResult.value,
    licenseNotesResult.value ?? null,
    now,
    now,
  ]);

  if (insertedRow === null) {
    return adminError("internal_error", "Failed to create app.", 500);
  }

  const app = mapAppRow(insertedRow);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "app.create",
    targetType: "app",
    targetId: app.packageName,
    diff: { packageName: app.packageName, after: toJsonObject(app) },
    createdAt: now,
  });

  const payload: MutateAppResponse = { app };
  return adminJson(payload, 201);
}

async function updateApp(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  const existingRow = await getAppRow(env.CATALOG_DB, packageName);
  if (existingRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult.response;
  }
  const trimmedReason =
    reasonResult.value !== undefined && reasonResult.value.trim().length > 0
      ? reasonResult.value.trim()
      : null;

  const assignments: Array<string> = [];
  const params: Array<unknown> = [];
  let stampGitHubStarsUpdatedAt = false;

  if (body.slug !== undefined) {
    const slugResult = readRequiredString(body, "slug");
    if (!slugResult.ok) {
      return slugResult.response;
    }
    if (!isValidSlug(slugResult.value)) {
      return adminError(
        "validation_failed",
        `Invalid slug "${slugResult.value}".`,
        400,
      );
    }
    if (slugResult.value !== existingRow.slug) {
      const conflict = await queryOne<{ package_name: string }>(
        env.CATALOG_DB,
        SELECT_APP_BY_SLUG_SQL,
        [slugResult.value],
      );
      if (conflict !== null && conflict.package_name !== packageName) {
        return adminError(
          "conflict",
          `Slug "${slugResult.value}" is already used by "${conflict.package_name}".`,
          409,
        );
      }
    }
    assignments.push("slug = ?");
    params.push(slugResult.value);
  }

  if (body.rehostMode !== undefined) {
    const modeResult = parseRehostMode(body.rehostMode);
    if (!modeResult.ok) {
      return modeResult.response;
    }
    if (
      modeResult.value !== existingRow.rehost_mode &&
      trimmedReason === null
    ) {
      return adminError(
        "reason_required",
        'A non-empty "reason" is required when transitioning rehostMode.',
        400,
      );
    }
    assignments.push("rehost_mode = ?");
    params.push(modeResult.value);
  }

  if (body.landingReason !== undefined) {
    if (body.landingReason === null) {
      assignments.push("landing_reason_i18n = NULL");
    } else {
      const parsed = readLocalizedString(body.landingReason, "landingReason");
      if (!parsed.ok) {
        return parsed.response;
      }
      assignments.push("landing_reason_i18n = ?");
      params.push(JSON.stringify(parsed.value));
    }
  }

  if (body.landingUrl !== undefined) {
    const parsed = readOptionalNullableString(body, "landingUrl");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("landing_url = ?");
    params.push(parsed.value ?? null);
  }

  if (body.name !== undefined) {
    const parsed = readLocalizedString(body.name, "name");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("name_i18n = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.summary !== undefined) {
    const parsed = readLocalizedString(body.summary, "summary");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("summary_i18n = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.description !== undefined) {
    const parsed = readLocalizedStringArray(body.description, "description");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("description_i18n = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.compatNotes !== undefined) {
    if (body.compatNotes === null) {
      assignments.push("compat_notes_i18n = NULL");
    } else {
      const parsed = readLocalizedStringArray(
        body.compatNotes,
        "compatNotes",
        true,
      );
      if (!parsed.ok) {
        return parsed.response;
      }
      assignments.push("compat_notes_i18n = ?");
      params.push(JSON.stringify(parsed.value));
    }
  }

  if (body.publisher !== undefined) {
    const parsed = readRequiredString(body, "publisher");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("publisher = ?");
    params.push(parsed.value);
  }

  if (body.homepageUrl !== undefined) {
    const parsed = readRequiredString(body, "homepageUrl");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("homepage_url = ?");
    params.push(parsed.value);
  }

  if (body.primaryCategory !== undefined) {
    const parsed = readCategoryId(body.primaryCategory);
    if (!parsed.ok) {
      return parsed.response;
    }
    const existingCategory = await getCategoryRow(env.CATALOG_DB, parsed.value);
    if (existingCategory === null) {
      return adminError(
        "validation_failed",
        `Unknown category "${parsed.value}". Create it first via POST /api/admin/categories.`,
        400,
      );
    }
    assignments.push("primary_category = ?");
    params.push(parsed.value);
  }

  if (
    body.searchTags !== undefined &&
    (body.addSearchTags !== undefined || body.removeSearchTags !== undefined)
  ) {
    return adminError(
      "bad_request",
      'Cannot combine "searchTags" with "addSearchTags" or "removeSearchTags".',
      400,
    );
  }

  if (body.searchTags !== undefined) {
    const parsed = readStringArray(body.searchTags, "searchTags");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("search_tags = ?");
    params.push(JSON.stringify(normalizeSearchTags(parsed.value)));
  } else if (
    body.addSearchTags !== undefined ||
    body.removeSearchTags !== undefined
  ) {
    const addResult =
      body.addSearchTags === undefined
        ? { ok: true as const, value: [] as Array<string> }
        : readStringArray(body.addSearchTags, "addSearchTags");
    if (!addResult.ok) {
      return addResult.response;
    }
    const removeResult =
      body.removeSearchTags === undefined
        ? { ok: true as const, value: [] as Array<string> }
        : readStringArray(body.removeSearchTags, "removeSearchTags");
    if (!removeResult.ok) {
      return removeResult.response;
    }
    const merged = mergeSearchTags(
      parseSearchTagsColumn(existingRow.search_tags),
      {
        add: addResult.value,
        remove: removeResult.value,
      },
    );
    assignments.push("search_tags = ?");
    params.push(JSON.stringify(merged));
  }

  if (body.capabilities !== undefined) {
    const parsed = readStringArray(body.capabilities, "capabilities");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("capabilities = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.backdropColors !== undefined) {
    const parsed = readBackdropColors(body.backdropColors);
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("backdrop_colors = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.backdropAngle !== undefined) {
    const parsed = readOptionalNumber(body, "backdropAngle");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("backdrop_angle = ?");
    params.push(parsed.value);
  }

  if (body.iconScale !== undefined) {
    const parsed = readOptionalNumber(body, "iconScale");
    if (!parsed.ok) {
      return parsed.response;
    }
    if (parsed.value !== undefined && parsed.value <= 0) {
      return adminError(
        "validation_failed",
        'Field "iconScale" must be greater than 0.',
        400,
      );
    }
    assignments.push("icon_scale = ?");
    params.push(parsed.value);
  }

  if (body.seedRank !== undefined) {
    const parsed = readRequiredInt(body, "seedRank", 1);
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("seed_rank = ?");
    params.push(parsed.value);
  }

  if (body.editorialPin !== undefined) {
    const parsed = readOptionalNullableInt(body, "editorialPin", 1);
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("editorial_pin = ?");
    params.push(parsed.value ?? null);
  }

  if (body.githubStars !== undefined) {
    const parsed = readOptionalNullableInt(body, "githubStars", 0);
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("github_stars = ?");
    params.push(parsed.value ?? null);
    if (parsed.value === null) {
      assignments.push("github_stars_updated_at = NULL");
    } else {
      stampGitHubStarsUpdatedAt = true;
    }
  }

  if (body.sourceType !== undefined) {
    const parsed = parseSourceType(body.sourceType);
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("source_type = ?");
    params.push(parsed.value);
  }

  if (body.sourceConfig !== undefined) {
    const parsed = readJsonObjectField(body.sourceConfig, "sourceConfig");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("source_config = ?");
    params.push(JSON.stringify(parsed.value));
  }

  if (body.licenseSpdx !== undefined) {
    const parsed = readRequiredString(body, "licenseSpdx");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("license_spdx = ?");
    params.push(parsed.value);
  }

  if (body.licenseNotes !== undefined) {
    const parsed = readOptionalNullableString(body, "licenseNotes");
    if (!parsed.ok) {
      return parsed.response;
    }
    assignments.push("license_notes = ?");
    params.push(parsed.value ?? null);
  }

  if (assignments.length === 0) {
    return adminError(
      "bad_request",
      "At least one updatable field must be provided.",
      400,
    );
  }

  const now = nowIso();
  if (stampGitHubStarsUpdatedAt) {
    assignments.push("github_stars_updated_at = ?");
    params.push(now);
  }
  assignments.push("updated_at = ?");
  params.push(now, packageName);

  const sql = `UPDATE apps SET ${assignments.join(", ")} WHERE package_name = ? RETURNING *`;
  const updatedRow = await queryOne<AppDbRow>(env.CATALOG_DB, sql, params);
  if (updatedRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const before = mapAppRow(existingRow);
  const after = mapAppRow(updatedRow);

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "app.update",
    targetType: "app",
    targetId: packageName,
    reason: trimmedReason,
    diff: {
      packageName,
      before: toJsonObject(before),
      after: toJsonObject(after),
    },
    createdAt: now,
  });

  const payload: MutateAppResponse = { app: after };
  return adminJson(payload, 200);
}

async function deleteApp(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  packageName: string,
): Promise<Response> {
  const existingRow = await getAppRow(env.CATALOG_DB, packageName);
  if (existingRow === null) {
    return adminError("not_found", `App "${packageName}" not found.`, 404);
  }

  const bodyResult = await parseOptionalJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const url = new URL(request.url);
  const reasonCandidate =
    bodyResult.value.reason ?? url.searchParams.get("reason") ?? null;
  const reasonResult = readRequiredReason({ reason: reasonCandidate });
  if (!reasonResult.ok) {
    return reasonResult.response;
  }

  const now = nowIso();
  const [variantRows, assetRows] = await Promise.all([
    queryAll<VariantKeyRow>(
      env.CATALOG_DB,
      SELECT_PRESENT_VARIANTS_FOR_APP_SQL,
      [packageName],
    ),
    queryAll<AssetKeySourceRow>(
      env.CATALOG_DB,
      "SELECT raw_r2_key, webp_sha256, thumb_webp_sha256 FROM app_assets WHERE package_name = ?",
      [packageName],
    ),
  ]);

  const candidateApkKeys = new Set(variantRows.map((row) => row.r2_key));
  const candidateAssetKeys = new Set<string>();
  for (const asset of assetRows) {
    for (const key of collectAssetKeysFromRow(asset)) {
      candidateAssetKeys.add(key);
    }
  }

  await executeSql(
    env.CATALOG_DB,
    "UPDATE apps SET approved_release_id = NULL, previous_release_id = NULL WHERE package_name = ?",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "UPDATE jobs SET target_package = NULL WHERE target_package = ?",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "UPDATE ops_alerts SET package_name = NULL WHERE package_name = ?",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM release_variants WHERE release_id IN (SELECT id FROM releases WHERE package_name = ?)",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM releases WHERE package_name = ?",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM app_certs WHERE package_name = ?",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM app_assets WHERE package_name = ?",
    [packageName],
  );
  await executeSql(
    env.CATALOG_DB,
    "DELETE FROM source_state WHERE package_name = ?",
    [packageName],
  );
  await executeSql(env.CATALOG_DB, "DELETE FROM apps WHERE package_name = ?", [
    packageName,
  ]);

  const [deletedApkKeys, deletedAssetKeys] = await Promise.all([
    deleteUnreferencedApkKeys(env, candidateApkKeys),
    deleteUnreferencedAssetKeys(env, candidateAssetKeys),
  ]);

  const deletedApp = mapAppRow(existingRow);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "app.delete",
    targetType: "app",
    targetId: packageName,
    reason: reasonResult.value,
    diff: {
      packageName,
      deletedApp: toJsonObject(deletedApp),
      deletedApkKeys,
      deletedAssetKeys,
    },
    createdAt: now,
  });

  const payload: DeleteAppResponse = { deleted: true, packageName };
  return adminJson(payload, 200);
}

async function applyDelistGc(
  env: AdminEnv,
  packageName: string,
  now: string,
  immediateGc: boolean,
): Promise<void> {
  if (!immediateGc) {
    const gcAfter = addDaysIso(now, DELIST_GC_GRACE_DAYS);
    await executeSql(env.CATALOG_DB, STAMP_APP_VARIANTS_GC_SQL, [
      gcAfter,
      packageName,
    ]);
    return;
  }

  const variantRows = await queryAll<VariantKeyRow>(
    env.CATALOG_DB,
    SELECT_PRESENT_VARIANTS_FOR_APP_SQL,
    [packageName],
  );
  const uniqueKeys = new Set(variantRows.map((row) => row.r2_key));

  for (const r2Key of uniqueKeys) {
    const [otherVariant, clientRelease] = await Promise.all([
      queryOne<{ id: number }>(
        env.CATALOG_DB,
        SELECT_OTHER_VARIANT_R2_KEY_SQL,
        [r2Key, packageName],
      ),
      queryOne<{ id: number }>(
        env.CATALOG_DB,
        SELECT_CLIENT_RELEASE_R2_KEY_SQL,
        [r2Key],
      ),
    ]);
    if (otherVariant === null && clientRelease === null) {
      await env.APKS_BUCKET.delete(r2Key);
    }
  }

  await executeSql(env.CATALOG_DB, MARK_APP_VARIANTS_IMMEDIATE_GC_SQL, [
    now,
    packageName,
  ]);
}

function parseAppStatus(value: unknown): ParseResult<AppStatus> {
  switch (value) {
    case "draft":
    case "published":
    case "delisted":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "status" must be one of: draft, published, delisted.',
          400,
        ),
      };
  }
}

function parseRehostMode(value: unknown): ParseResult<RehostMode> {
  switch (value) {
    case "rehost":
    case "landing":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "rehostMode" must be "rehost" or "landing".',
          400,
        ),
      };
  }
}

function parseSourceType(value: unknown): ParseResult<SourceType> {
  switch (value) {
    case "github_release":
    case "json_feed":
    case "html_links":
    case "direct_url":
    case "custom":
    case "none":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "sourceType" must be one of: github_release, json_feed, html_links, direct_url, custom, none.',
          400,
        ),
      };
  }
}

function readOptionalNullableInt(
  obj: JsonObject,
  field: string,
  min?: number,
): ParseResult<number | null | undefined> {
  const value = obj[field];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (value === null) {
    return { ok: true, value: null };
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
        `Field "${field}" must be null or an integer${min !== undefined ? ` >= ${min}` : ""}.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}

function parseSearchTagUpdateMode(
  value: unknown,
): ParseResult<SearchTagUpdateMode> {
  switch (value) {
    case "merge":
    case "replace":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          'Field "mode" must be "merge" or "replace".',
          400,
        ),
      };
  }
}

function parseBulkSearchTagsItems(
  rawItems: unknown,
  mode: SearchTagUpdateMode,
): ParseResult<Array<BulkSearchTagsItem>> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "items" must be a non-empty array.',
        400,
      ),
    };
  }

  const parsedItems: Array<BulkSearchTagsItem> = [];
  for (let i = 0; i < rawItems.length; i++) {
    const raw: unknown = rawItems[i];
    if (!isPlainObject(raw)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}]" must be an object.`,
          400,
        ),
      };
    }

    const appResult = readRequiredString(raw, "app");
    if (!appResult.ok) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}].app" must be a non-empty packageName or slug.`,
          400,
        ),
      };
    }

    let searchTags: Array<string> | undefined;
    if (raw.searchTags !== undefined) {
      const parsedTags = readStringArray(
        raw.searchTags,
        `items[${i}].searchTags`,
      );
      if (!parsedTags.ok) {
        return parsedTags;
      }
      searchTags = parsedTags.value;
    }

    let removeSearchTags: Array<string> | undefined;
    if (raw.removeSearchTags !== undefined) {
      if (mode === "replace") {
        return {
          ok: false,
          response: adminError(
            "bad_request",
            `Field "items[${i}].removeSearchTags" is not allowed when mode is "replace".`,
            400,
          ),
        };
      }
      const parsedRemove = readStringArray(
        raw.removeSearchTags,
        `items[${i}].removeSearchTags`,
      );
      if (!parsedRemove.ok) {
        return parsedRemove;
      }
      removeSearchTags = parsedRemove.value;
    }

    if (mode === "replace" && searchTags === undefined) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}].searchTags" is required when mode is "replace".`,
          400,
        ),
      };
    }

    if (
      mode === "merge" &&
      searchTags === undefined &&
      removeSearchTags === undefined
    ) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}]" must provide "searchTags" and/or "removeSearchTags".`,
          400,
        ),
      };
    }

    parsedItems.push({
      app: appResult.value,
      searchTags,
      removeSearchTags,
    });
  }

  return { ok: true, value: parsedItems };
}

function computeNextSearchTags(
  before: ReadonlyArray<string>,
  item: BulkSearchTagsItem,
  mode: SearchTagUpdateMode,
): Array<string> {
  switch (mode) {
    case "merge":
      return mergeSearchTags(before, {
        add: item.searchTags,
        remove: item.removeSearchTags,
      });
    case "replace":
      return normalizeSearchTags(item.searchTags ?? []);
    default: {
      const exhaustive: never = mode;
      throw new Error(
        `Unsupported search tag update mode: ${String(exhaustive)}`,
      );
    }
  }
}

function parseSearchTagsColumn(raw: string): Array<string> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((item) => typeof item === "string")
    ) {
      return parsed;
    }
  } catch {
    // Fall back to empty array on corrupt column value.
  }
  return [];
}

function parseBulkGitHubStarsItems(
  rawItems: unknown,
): ParseResult<Array<BulkGitHubStarsItem>> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "items" must be a non-empty array.',
        400,
      ),
    };
  }

  const parsedItems: Array<BulkGitHubStarsItem> = [];
  for (let i = 0; i < rawItems.length; i++) {
    const raw: unknown = rawItems[i];
    if (!isPlainObject(raw)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}]" must be an object.`,
          400,
        ),
      };
    }

    const appResult = readRequiredString(raw, "app");
    if (!appResult.ok) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}].app" must be a non-empty packageName or slug.`,
          400,
        ),
      };
    }

    if (raw.githubStars === undefined) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}].githubStars" is required (null or integer >= 0).`,
          400,
        ),
      };
    }

    const starsResult = readOptionalNullableInt(raw, "githubStars", 0);
    if (!starsResult.ok) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Field "items[${i}].githubStars" must be null or an integer >= 0.`,
          400,
        ),
      };
    }

    parsedItems.push({
      app: appResult.value,
      githubStars: starsResult.value ?? null,
    });
  }

  return { ok: true, value: parsedItems };
}
