import type {
  Catalog,
  PublishCompletionRow,
  PublishInstallFailureRow,
  PublishReleaseRow,
  PublishVariantRow,
  StatsDocument,
} from "@tshop/shared";
import {
  WARM_MIN_CUMULATIVE_INSTALLS,
  WARM_MIN_DAYS_PUBLISHED,
  buildStatsDocument,
  isValidSha256,
  sha256Hex,
} from "@tshop/shared";
import { isPlainObject, queryAll, queryOne } from "./admin/http";
import {
  applyCorsHeaders,
  corsPreflightResponse,
  methodNotAllowedResponse,
} from "./http";
import type { AdminEnv, WaitUntilContext } from "./types";

export const STATS_JSON_R2_KEY = "public/stats/stats.json";
export const STATS_REVALIDATE_MS = 6 * 60 * 60 * 1000;
export const STATS_LOCK_TTL_MS = 2 * 60 * 1000;

const POINTER_R2_KEY = "public/pointer.json";
const STATS_LOCK_KEY = "stats_refresh_lock";
const STATS_LOCK_ACTOR = "system:stats-cache";
const STATS_ERROR_COOLDOWN_MS = 15_000;
const STATS_HTTP_CACHE_CONTROL = "public, max-age=300";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const MS_PER_DAY = 86_400_000;

const ACQUIRE_LOCK_SQL = `INSERT INTO store_settings (key, value_json, updated_by, updated_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(key) DO UPDATE SET
  value_json = excluded.value_json,
  updated_by = excluded.updated_by,
  updated_at = excluded.updated_at
WHERE CAST(COALESCE(json_extract(store_settings.value_json, '$.expiresAtMs'), 0) AS INTEGER) <= ?
RETURNING key`;

const UPDATE_LOCK_EXPIRY_SQL = `UPDATE store_settings
SET value_json = ?, updated_by = ?, updated_at = ?
WHERE key = ?`;

const SELECT_APP_PUBLISHED_DATES_SQL = `SELECT package_name, created_at
FROM apps
WHERE status = 'published'`;

const SELECT_RELEASES_SQL = `SELECT
  id,
  package_name,
  version_code,
  version_name,
  released_at,
  changelog_i18n,
  state,
  variants_are_user_choice
FROM releases
WHERE state IN ('approved', 'superseded')
ORDER BY
  package_name ASC,
  CASE WHEN version_code IS NULL THEN 1 ELSE 0 END ASC,
  version_code DESC,
  released_at DESC,
  id DESC`;

const SELECT_VARIANTS_SQL = `SELECT
  release_id,
  sha256,
  size_bytes,
  abis,
  min_sdk,
  target_sdk,
  label_i18n,
  note_i18n,
  upstream_url
FROM release_variants
ORDER BY id ASC`;

const SELECT_COMPLETIONS_SQL = `SELECT sha256, utc_day, intent, n
FROM completions
ORDER BY utc_day ASC, sha256 ASC, intent ASC`;

const SELECT_INSTALL_FAILURES_SQL = `SELECT
  package_name,
  sha256,
  utc_day,
  intent,
  reason,
  android_release,
  sdk_int,
  build_info,
  n
FROM install_failures
ORDER BY utc_day ASC, package_name ASC, reason ASC, sdk_int ASC, build_info ASC`;

export type StatsCacheState = "HIT" | "STALE" | "MISS";

export interface LoadedStatsResult {
  document: StatsDocument;
  rawJson: string;
  etag: string;
  cacheState: StatsCacheState;
}

export interface LoadStatsOptions {
  /** Override current wall-clock timestamp (ms since epoch) for deterministic tests. */
  nowMs?: number;
  /** Override 6-hour revalidation TTL (ms). */
  revalidateMs?: number;
}

interface AppCreatedAtRow {
  package_name: string;
  created_at: string;
}

interface LockKeyRow {
  key: string;
}

export async function handleStatsJsonRequest(
  request: Request,
  env: AdminEnv,
  ctx?: WaitUntilContext,
  options?: LoadStatsOptions,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return corsPreflightResponse();
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowedResponse();
  }

  const loaded = await loadStatsDocument(env, ctx, options);
  const ifNoneMatch = request.headers.get("If-None-Match");

  if (ifNoneMatch !== null && etagMatches(ifNoneMatch, loaded.etag)) {
    const headers = buildStatsJsonHeaders(loaded, false);
    return new Response(null, { status: 304, headers });
  }

  const headers = buildStatsJsonHeaders(loaded, true);
  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  return new Response(loaded.rawJson, { status: 200, headers });
}

export async function loadStatsDocument(
  env: AdminEnv,
  ctx?: WaitUntilContext,
  options?: LoadStatsOptions,
): Promise<LoadedStatsResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const revalidateMs = options?.revalidateMs ?? STATS_REVALIDATE_MS;

  const cachedObject = await env.ASSETS_BUCKET.get(STATS_JSON_R2_KEY);
  if (cachedObject !== null) {
    const rawJson = await cachedObject.text();
    const document = parseCachedStatsDocument(rawJson);
    if (document !== null) {
      const generatedAtMs = Date.parse(document.generatedAt);
      const snapshotMs = Number.isFinite(generatedAtMs)
        ? generatedAtMs
        : cachedObject.uploaded.getTime();
      const isFresh = nowMs - snapshotMs < revalidateMs;

      if (isFresh) {
        return {
          document,
          rawJson,
          etag: cachedObject.httpEtag,
          cacheState: "HIT",
        };
      }

      const refreshTask = refreshStatsIfUnlocked(env, { nowMs }).catch(
        () => false,
      );
      if (ctx) {
        ctx.waitUntil(refreshTask);
      } else {
        await refreshTask;
      }

      return {
        document,
        rawJson,
        etag: cachedObject.httpEtag,
        cacheState: "STALE",
      };
    }
  }

  return rebuildStatsToR2(env, { nowMs });
}

export async function refreshStatsIfUnlocked(
  env: AdminEnv,
  options?: LoadStatsOptions,
): Promise<boolean> {
  const nowMs = options?.nowMs ?? Date.now();
  const acquired = await acquireStatsRefreshLock(env.CATALOG_DB, nowMs);
  if (!acquired) {
    return false;
  }

  try {
    await rebuildStatsToR2(env, { nowMs });
    await releaseStatsRefreshLock(env.CATALOG_DB, nowMs, 0);
    return true;
  } catch (error) {
    await releaseStatsRefreshLock(
      env.CATALOG_DB,
      nowMs,
      nowMs + STATS_ERROR_COOLDOWN_MS,
    );
    throw error;
  }
}

export async function rebuildStatsToR2(
  env: AdminEnv,
  options?: LoadStatsOptions,
): Promise<LoadedStatsResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const [catalog, releases, variants, appDates, completions, installFailures] =
    await Promise.all([
      loadPublishedCatalog(env.ASSETS_BUCKET, nowIso),
      queryAll<PublishReleaseRow>(env.CATALOG_DB, SELECT_RELEASES_SQL),
      queryAll<PublishVariantRow>(env.CATALOG_DB, SELECT_VARIANTS_SQL),
      queryAll<AppCreatedAtRow>(env.CATALOG_DB, SELECT_APP_PUBLISHED_DATES_SQL),
      queryAll<PublishCompletionRow>(env.ANALYTICS_DB, SELECT_COMPLETIONS_SQL),
      queryAll<PublishInstallFailureRow>(
        env.ANALYTICS_DB,
        SELECT_INSTALL_FAILURES_SQL,
      ),
    ]);

  const warmByPackage = computeWarmByPackage(
    appDates,
    releases,
    variants,
    completions,
    nowMs,
  );

  const document = buildStatsDocument({
    catalog,
    releases,
    variants,
    completions,
    installFailures,
    generatedAt: nowIso,
    warmByPackage,
  });

  const rawJson = JSON.stringify(document, null, 2);
  const putResult = await env.ASSETS_BUCKET.put(STATS_JSON_R2_KEY, rawJson, {
    httpMetadata: {
      contentType: JSON_CONTENT_TYPE,
      cacheControl: STATS_HTTP_CACHE_CONTROL,
    },
  });

  const etag = putResult?.httpEtag ?? `"${sha256Hex(rawJson)}"`;

  return {
    document,
    rawJson,
    etag,
    cacheState: "MISS",
  };
}

async function loadPublishedCatalog(
  bucket: R2Bucket,
  fallbackGeneratedAt: string,
): Promise<Catalog> {
  const pointerObject = await bucket.get(POINTER_R2_KEY);
  if (pointerObject === null) {
    return createEmptyCatalog(fallbackGeneratedAt);
  }

  const catalogSha256 = parsePointerCatalogSha(await pointerObject.text());
  if (catalogSha256 === null) {
    return createEmptyCatalog(fallbackGeneratedAt);
  }

  const catalogKey = `public/catalog/catalog-${catalogSha256}.json`;
  const catalogObject = await bucket.get(catalogKey);
  if (catalogObject === null) {
    return createEmptyCatalog(fallbackGeneratedAt);
  }

  const catalog = parseCatalog(await catalogObject.text());
  return catalog ?? createEmptyCatalog(fallbackGeneratedAt);
}

function createEmptyCatalog(generatedAt: string): Catalog {
  return {
    schemaVersion: 1,
    generatedAt,
    apkBaseUrl: "",
    client: null,
    capabilityTags: [],
    categories: [],
    entries: [],
  };
}

function computeWarmByPackage(
  appDates: ReadonlyArray<AppCreatedAtRow>,
  releases: ReadonlyArray<PublishReleaseRow>,
  variants: ReadonlyArray<PublishVariantRow>,
  completions: ReadonlyArray<PublishCompletionRow>,
  nowMs: number,
): Map<string, boolean> {
  const packageByReleaseId = new Map<number, string>();
  for (const release of releases) {
    packageByReleaseId.set(release.id, release.package_name);
  }

  const packageBySha = new Map<string, string>();
  for (const variant of variants) {
    const packageName = packageByReleaseId.get(variant.release_id);
    if (packageName) {
      packageBySha.set(variant.sha256, packageName);
    }
  }

  const todayUtcDay = new Date(nowMs).toISOString().slice(0, 10);
  const installsByPackage = new Map<string, number>();
  for (const row of completions) {
    if (row.n <= 0 || row.intent !== "install" || row.utc_day > todayUtcDay) {
      continue;
    }
    const packageName = packageBySha.get(row.sha256);
    if (!packageName) {
      continue;
    }
    installsByPackage.set(
      packageName,
      (installsByPackage.get(packageName) ?? 0) + row.n,
    );
  }

  const warmByPackage = new Map<string, boolean>();
  for (const app of appDates) {
    const createdMs = Date.parse(app.created_at);
    const daysPublished = Number.isFinite(createdMs)
      ? Math.max(0, (nowMs - createdMs) / MS_PER_DAY)
      : 0;
    const cumulativeInstalls = installsByPackage.get(app.package_name) ?? 0;
    warmByPackage.set(
      app.package_name,
      daysPublished >= WARM_MIN_DAYS_PUBLISHED &&
        cumulativeInstalls >= WARM_MIN_CUMULATIVE_INSTALLS,
    );
  }

  return warmByPackage;
}

async function acquireStatsRefreshLock(
  db: D1Database,
  nowMs: number,
): Promise<boolean> {
  const expiresAtMs = nowMs + STATS_LOCK_TTL_MS;
  const nowIso = new Date(nowMs).toISOString();
  const payload = JSON.stringify({ expiresAtMs });
  const row = await queryOne<LockKeyRow>(db, ACQUIRE_LOCK_SQL, [
    STATS_LOCK_KEY,
    payload,
    STATS_LOCK_ACTOR,
    nowIso,
    nowMs,
  ]);
  return row !== null;
}

async function releaseStatsRefreshLock(
  db: D1Database,
  nowMs: number,
  nextExpiresAtMs: number,
): Promise<void> {
  const nowIso = new Date(nowMs).toISOString();
  const payload = JSON.stringify({ expiresAtMs: nextExpiresAtMs });
  await db
    .prepare(UPDATE_LOCK_EXPIRY_SQL)
    .bind(payload, STATS_LOCK_ACTOR, nowIso, STATS_LOCK_KEY)
    .run();
}

function parseCachedStatsDocument(rawText: string): StatsDocument | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    return isStatsDocument(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isStatsDocument(value: unknown): value is StatsDocument {
  if (!isPlainObject(value)) {
    return false;
  }
  if ("suppressionThreshold" in value) {
    return false;
  }
  if (
    typeof value.generatedAt !== "string" ||
    !isPlainObject(value.window7d) ||
    !isPlainObject(value.totals) ||
    !Array.isArray(value.categories) ||
    !Array.isArray(value.weeks) ||
    !Array.isArray(value.rows) ||
    !Array.isArray(value.notCounted) ||
    !Array.isArray(value.weeklySeries) ||
    !Array.isArray(value.failuresByReason) ||
    !Array.isArray(value.failureWeeklySeries)
  ) {
    return false;
  }
  for (const row of value.rows) {
    if (
      !isPlainObject(row) ||
      typeof row.categoryName !== "string" ||
      !isPlainObject(row.tile) ||
      typeof row.isWarm !== "boolean" ||
      typeof row.installs7d !== "number" ||
      typeof row.updates7d !== "number" ||
      typeof row.allTime !== "number" ||
      typeof row.failures7d !== "number" ||
      typeof row.failuresAllTime !== "number" ||
      !Array.isArray(row.variants)
    ) {
      return false;
    }
  }
  return true;
}

function parsePointerCatalogSha(rawText: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (
      !isPlainObject(parsed) ||
      typeof parsed.catalogSha256 !== "string" ||
      !isValidSha256(parsed.catalogSha256)
    ) {
      return null;
    }
    return parsed.catalogSha256;
  } catch {
    return null;
  }
}

function parseCatalog(rawText: string): Catalog | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    return isCatalog(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isCatalog(value: unknown): value is Catalog {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    value.schemaVersion === 1 &&
    typeof value.generatedAt === "string" &&
    typeof value.apkBaseUrl === "string" &&
    Array.isArray(value.capabilityTags) &&
    Array.isArray(value.categories) &&
    Array.isArray(value.entries)
  );
}

function buildStatsJsonHeaders(
  loaded: LoadedStatsResult,
  includeBodyMetadata: boolean,
): Headers {
  const headers = new Headers();
  headers.set("Cache-Control", STATS_HTTP_CACHE_CONTROL);
  headers.set("ETag", loaded.etag);
  headers.set("X-Stats-Cache", loaded.cacheState);
  applyCorsHeaders(headers);
  headers.set("Access-Control-Expose-Headers", "ETag, X-Stats-Cache");
  if (includeBodyMetadata) {
    headers.set("Content-Type", JSON_CONTENT_TYPE);
    headers.set(
      "Content-Length",
      String(new TextEncoder().encode(loaded.rawJson).byteLength),
    );
  }
  return headers;
}

function etagMatches(ifNoneMatch: string, etag: string): boolean {
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") {
    return true;
  }
  const targetTag = normalizeEtag(etag);
  for (const candidate of trimmed.split(",")) {
    if (normalizeEtag(candidate) === targetTag) {
      return true;
    }
  }
  return false;
}

function normalizeEtag(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("W/") ? trimmed.slice(2) : trimmed;
}
