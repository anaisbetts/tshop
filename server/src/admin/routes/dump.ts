import type {
  CatalogDumpResponse,
  CatalogRestoreResponse,
  DumpAnalyticsTableName,
  DumpBlobEntry,
  DumpBlobKind,
  DumpCatalogTableName,
  JsonObject,
  JsonValue,
  RestoreBlobCheckResult,
  RestoreBlobCheckSpec,
  RestoreCheckBlobsResponse,
} from "@tshop/shared";
import {
  DUMP_ANALYTICS_TABLES,
  DUMP_CATALOG_TABLES,
  DUMP_FORMAT_VERSION,
  dumpBlobLocalPath,
  isValidArtFilename,
  isValidAssetUploadKey,
  isValidDumpBlobKey,
  isValidSha256,
} from "@tshop/shared";
import { applyCorsHeaders } from "../../http";
import {
  CURRENT_CLIENT_APK_POINTER_KEY,
  writeCurrentClientApkPointer,
} from "../../routes/apk";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
  adminError,
  adminJson,
  adminMethodNotAllowed,
  isPlainObject,
  nowIso,
  parseJsonObjectBody,
  queryAll,
  queryOne,
  readOptionalBoolean,
  readOptionalString,
  readRequiredInt,
  readRequiredString,
  toJsonObject,
} from "../http";
import type { ParseResult } from "../http";

const APK_CONTENT_TYPE = "application/vnd.android.package-archive";
const PUBLIC_ART_PREFIX = "public/art/";
const HEAD_BATCH_SIZE = 20;
const NO_STORE_CACHE_CONTROL = "no-store";
const DEFAULT_SEEDED_CATEGORY_IDS = new Set([
  "emulators",
  "frontends",
  "games",
  "utilities",
]);

const CATALOG_DUMP_QUERIES: Record<DumpCatalogTableName, string> = {
  categories: "SELECT * FROM categories ORDER BY sort_order ASC, id ASC",
  apps: "SELECT * FROM apps ORDER BY package_name ASC",
  app_certs: "SELECT * FROM app_certs ORDER BY id ASC",
  capability_tags: "SELECT * FROM capability_tags ORDER BY tag ASC",
  releases: "SELECT * FROM releases ORDER BY id ASC",
  release_variants: "SELECT * FROM release_variants ORDER BY id ASC",
  app_assets: "SELECT * FROM app_assets ORDER BY id ASC",
  client_releases: "SELECT * FROM client_releases ORDER BY id ASC",
  store_settings: "SELECT * FROM store_settings ORDER BY key ASC",
};

const ANALYTICS_DUMP_QUERIES: Record<DumpAnalyticsTableName, string> = {
  completions:
    "SELECT * FROM completions ORDER BY utc_day ASC, sha256 ASC, intent ASC",
  install_failures:
    "SELECT * FROM install_failures ORDER BY utc_day ASC, package_name ASC, reason ASC, sdk_int ASC, build_info ASC",
};

const CATALOG_TABLE_COLUMNS: Record<
  DumpCatalogTableName,
  ReadonlyArray<string>
> = {
  categories: [
    "id",
    "name_i18n",
    "description_i18n",
    "sort_order",
    "created_at",
    "updated_at",
  ],
  apps: [
    "package_name",
    "slug",
    "status",
    "rehost_mode",
    "landing_reason_i18n",
    "landing_url",
    "name_i18n",
    "summary_i18n",
    "description_i18n",
    "compat_notes_i18n",
    "publisher",
    "homepage_url",
    "primary_category",
    "search_tags",
    "capabilities",
    "backdrop_colors",
    "backdrop_angle",
    "icon_scale",
    "seed_rank",
    "editorial_pin",
    "github_stars",
    "github_stars_updated_at",
    "source_type",
    "source_config",
    "license_spdx",
    "license_notes",
    "approved_release_id",
    "previous_release_id",
    "created_at",
    "updated_at",
  ],
  app_certs: [
    "id",
    "package_name",
    "sha256_fingerprint",
    "label",
    "active",
    "added_reason",
    "added_by",
    "created_at",
    "revoked_at",
    "revoked_reason",
  ],
  capability_tags: [
    "tag",
    "label_i18n",
    "min_client_version_code",
    "created_at",
  ],
  releases: [
    "id",
    "package_name",
    "version_code",
    "version_name",
    "released_at",
    "changelog_i18n",
    "state",
    "variants_are_user_choice",
    "validation_report",
    "quarantine_reasons",
    "promoted_by",
    "superseded_at",
    "created_at",
  ],
  release_variants: [
    "id",
    "release_id",
    "sha256",
    "size_bytes",
    "abis",
    "min_sdk",
    "target_sdk",
    "label_i18n",
    "note_i18n",
    "upstream_url",
    "r2_key",
    "r2_present",
    "r2_gc_after",
  ],
  app_assets: [
    "id",
    "package_name",
    "kind",
    "sort_order",
    "raw_r2_key",
    "webp_sha256",
    "thumb_webp_sha256",
    "width",
    "height",
    "source_url",
    "rights_basis",
    "created_at",
  ],
  client_releases: [
    "id",
    "version_code",
    "version_name",
    "released_at",
    "changelog_i18n",
    "sha256",
    "size_bytes",
    "min_sdk",
    "upstream_url",
    "r2_key",
    "is_current",
    "min_supported_version_code",
  ],
  store_settings: ["key", "value_json", "updated_by", "updated_at"],
};

const ANALYTICS_TABLE_COLUMNS: Record<
  DumpAnalyticsTableName,
  ReadonlyArray<string>
> = {
  completions: ["sha256", "utc_day", "intent", "n"],
  install_failures: [
    "package_name",
    "sha256",
    "utc_day",
    "intent",
    "reason",
    "android_release",
    "sdk_int",
    "build_info",
    "n",
  ],
};

interface ReferencedBlobRef {
  kind: DumpBlobKind;
  r2Key: string;
  sha256: string | null;
}

interface ParsedRestorePayload {
  force: boolean;
  includeSettings: boolean;
  catalogOnly: boolean;
  reason: string | null;
  catalogTables: Record<DumpCatalogTableName, Array<JsonObject>>;
  analyticsTables: Record<DumpAnalyticsTableName, Array<JsonObject>>;
}

interface CountRow {
  n: number;
}

interface CategoryIdRow {
  id: string;
}

export async function handleCatalogDump(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET") {
    return adminMethodNotAllowed("GET");
  }

  const dumpedAt = nowIso();
  const catalogTables = createEmptyCatalogTables();
  await Promise.all(
    DUMP_CATALOG_TABLES.map(async (tableName) => {
      const rows = await queryAll<JsonObject>(
        env.CATALOG_DB,
        CATALOG_DUMP_QUERIES[tableName],
      );
      catalogTables[tableName] = rows.map(toJsonObject);
    }),
  );

  const analyticsTables = createEmptyAnalyticsTables();
  await Promise.all(
    DUMP_ANALYTICS_TABLES.map(async (tableName) => {
      const rows = await queryAll<JsonObject>(
        env.ANALYTICS_DB,
        ANALYTICS_DUMP_QUERIES[tableName],
      );
      analyticsTables[tableName] = rows.map(toJsonObject);
    }),
  );

  const blobRefs = collectReferencedBlobs(catalogTables);
  const blobs = await inspectBlobsInR2(env, blobRefs);

  const payload: CatalogDumpResponse = {
    formatVersion: DUMP_FORMAT_VERSION,
    dumpedAt,
    catalogTables,
    analyticsTables,
    blobs,
  };
  return adminJson(payload, 200);
}

export async function handleDumpApk(
  request: Request,
  env: AdminEnv,
  rawSha256: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return adminMethodNotAllowed("GET, HEAD");
  }

  const sha256 = rawSha256.toLowerCase();
  if (!isValidSha256(sha256)) {
    return adminError("bad_request", `Invalid APK sha256 "${rawSha256}".`, 400);
  }

  const key = `${sha256}.apk`;
  if (request.method === "HEAD") {
    const head = await env.APKS_BUCKET.head(key);
    if (head === null) {
      return adminError("not_found", `APK "${key}" not found.`, 404);
    }
    const headers = buildDumpBlobHeaders(head, APK_CONTENT_TYPE);
    return new Response(null, { status: 200, headers });
  }

  const object = await env.APKS_BUCKET.get(key);
  if (object === null) {
    return adminError("not_found", `APK "${key}" not found.`, 404);
  }

  const headers = buildDumpBlobHeaders(object, APK_CONTENT_TYPE);
  return new Response(object.body, { status: 200, headers });
}

export async function handleDumpAsset(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return adminMethodNotAllowed("GET, HEAD");
  }

  const url = new URL(request.url);
  const key = url.searchParams.get("key")?.trim() ?? "";
  if (!isValidAssetUploadKey(key)) {
    return adminError(
      "bad_request",
      `Invalid asset key "${key}". Must be public/art/<sha256>.(webp|png|jpg|jpeg) or raw/<path>.`,
      400,
    );
  }

  if (request.method === "HEAD") {
    const head = await env.ASSETS_BUCKET.head(key);
    if (head === null) {
      return adminError("not_found", `Asset "${key}" not found.`, 404);
    }
    const contentType = resolveContentType(head.httpMetadata?.contentType, key);
    const headers = buildDumpBlobHeaders(head, contentType);
    return new Response(null, { status: 200, headers });
  }

  const object = await env.ASSETS_BUCKET.get(key);
  if (object === null) {
    return adminError("not_found", `Asset "${key}" not found.`, 404);
  }

  const contentType = resolveContentType(object.httpMetadata?.contentType, key);
  const headers = buildDumpBlobHeaders(object, contentType);
  return new Response(object.body, { status: 200, headers });
}

export async function handleRestoreCheckBlobs(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const specsResult = parseRestoreBlobCheckSpecs(bodyResult.value.blobs);
  if (!specsResult.ok) {
    return specsResult.response;
  }

  const results: Array<RestoreBlobCheckResult> = [];
  for (let i = 0; i < specsResult.value.length; i += HEAD_BATCH_SIZE) {
    const batch = specsResult.value.slice(i, i + HEAD_BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (spec): Promise<RestoreBlobCheckResult> => {
        const bucket = resolveBucketForKind(env, spec.kind);
        const head = await bucket.head(spec.r2Key);
        if (head === null) {
          return {
            kind: spec.kind,
            r2Key: spec.r2Key,
            exists: false,
            sizeBytes: null,
            expectedSizeBytes: spec.expectedSizeBytes,
            sizeMatches: false,
          };
        }
        return {
          kind: spec.kind,
          r2Key: spec.r2Key,
          exists: true,
          sizeBytes: head.size,
          expectedSizeBytes: spec.expectedSizeBytes,
          sizeMatches: head.size === spec.expectedSizeBytes,
        };
      }),
    );
    results.push(...batchResults);
  }

  const missingCount = results.filter(
    (item) => !item.exists || !item.sizeMatches,
  ).length;

  const payload: RestoreCheckBlobsResponse = { results, missingCount };
  return adminJson(payload, 200);
}

export async function handleCatalogRestore(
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

  const parsedResult = parseRestorePayload(bodyResult.value);
  if (!parsedResult.ok) {
    return parsedResult.response;
  }
  const restore = parsedResult.value;

  if (auth.authKind === "catalog_sync" && !restore.catalogOnly) {
    return adminError(
      "forbidden",
      'Catalog sync tokens require "catalogOnly": true on restore.',
      403,
    );
  }

  const hasExistingData = await targetHasExistingCatalogData(
    env,
    restore.catalogOnly,
  );
  if (hasExistingData && !restore.force) {
    return adminError(
      "conflict",
      "Target catalog already contains data. Pass force=true (--force) to replace it.",
      409,
    );
  }

  const catalogStatements = buildCatalogRestoreStatements(
    env.CATALOG_DB,
    restore.catalogTables,
    restore.includeSettings,
    restore.catalogOnly,
  );

  try {
    await env.CATALOG_DB.batch(catalogStatements);
    if (!restore.catalogOnly) {
      const analyticsStatements = buildAnalyticsRestoreStatements(
        env.ANALYTICS_DB,
        restore.analyticsTables,
      );
      await env.ANALYTICS_DB.batch(analyticsStatements);
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database restore failed.";
    return adminError(
      "validation_failed",
      `Failed to apply catalog restore to D1: ${message}`,
      400,
    );
  }

  const currentClientSynced = restore.catalogOnly
    ? false
    : await syncCurrentClientPointer(
        env.APKS_BUCKET,
        restore.catalogTables.client_releases,
      );

  const tableCounts: Record<string, number> = {};
  for (const table of DUMP_CATALOG_TABLES) {
    if (table === "store_settings" && !restore.includeSettings) {
      continue;
    }
    if (table === "client_releases" && restore.catalogOnly) {
      continue;
    }
    tableCounts[table] = restore.catalogTables[table].length;
  }
  if (!restore.catalogOnly) {
    for (const table of DUMP_ANALYTICS_TABLES) {
      tableCounts[table] = restore.analyticsTables[table].length;
    }
  }

  const restoredAt = nowIso();
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "store.restore",
    targetType: "catalog",
    targetId: restore.catalogOnly ? "catalog-only" : "full",
    reason: restore.reason,
    diff: {
      replacedExisting: hasExistingData,
      settingsRestored: restore.includeSettings,
      catalogOnly: restore.catalogOnly,
      currentClientSynced,
      tableCounts,
    },
    createdAt: restoredAt,
  });

  const payload: CatalogRestoreResponse = {
    ok: true,
    restoredAt,
    replacedExisting: hasExistingData,
    settingsRestored: restore.includeSettings,
    catalogOnly: restore.catalogOnly,
    tableCounts,
    currentClientSynced,
  };
  return adminJson(payload, 200);
}

function collectReferencedBlobs(
  catalogTables: Record<DumpCatalogTableName, Array<JsonObject>>,
): Array<ReferencedBlobRef> {
  const deduped = new Map<string, ReferencedBlobRef>();

  const addRef = (
    kind: DumpBlobKind,
    r2Key: string,
    sha256: string | null,
  ): void => {
    const mapKey = `${kind}:${r2Key}`;
    if (!deduped.has(mapKey)) {
      deduped.set(mapKey, { kind, r2Key, sha256 });
    }
  };

  for (const row of catalogTables.release_variants) {
    if (Number(row.r2_present) !== 1) {
      continue;
    }
    const sha = normalizeSha256(row.sha256);
    if (sha === null) {
      continue;
    }
    addRef("apk", `${sha}.apk`, sha);
  }

  for (const row of catalogTables.client_releases) {
    const sha = normalizeSha256(row.sha256);
    if (sha === null) {
      continue;
    }
    addRef("apk", `${sha}.apk`, sha);
  }

  for (const row of catalogTables.app_assets) {
    const webpRef = resolveArtKeyAndSha(row.webp_sha256);
    if (webpRef !== null) {
      addRef("art", webpRef.r2Key, webpRef.sha256);
    }

    const thumbRef = resolveArtKeyAndSha(row.thumb_webp_sha256);
    if (thumbRef !== null) {
      addRef("art", thumbRef.r2Key, thumbRef.sha256);
    }

    if (typeof row.raw_r2_key === "string") {
      const rawKey = row.raw_r2_key.trim();
      if (rawKey.startsWith(PUBLIC_ART_PREFIX)) {
        const filename = rawKey.slice(PUBLIC_ART_PREFIX.length);
        if (isValidArtFilename(filename)) {
          addRef("art", rawKey, filename.slice(0, 64).toLowerCase());
        }
      } else if (isValidDumpBlobKey("raw", rawKey)) {
        addRef("raw", rawKey, null);
      }
    }
  }

  return [...deduped.values()].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind.localeCompare(b.kind);
    }
    return a.r2Key.localeCompare(b.r2Key);
  });
}

async function inspectBlobsInR2(
  env: AdminEnv,
  refs: ReadonlyArray<ReferencedBlobRef>,
): Promise<Array<DumpBlobEntry>> {
  const results: Array<DumpBlobEntry> = [];

  for (let i = 0; i < refs.length; i += HEAD_BATCH_SIZE) {
    const batch = refs.slice(i, i + HEAD_BATCH_SIZE);
    const batchEntries = await Promise.all(
      batch.map(async (ref): Promise<DumpBlobEntry> => {
        const bucket = resolveBucketForKind(env, ref.kind);
        const head = await bucket.head(ref.r2Key);
        const localPath = dumpBlobLocalPath(ref.kind, ref.r2Key);
        if (head === null) {
          return {
            kind: ref.kind,
            r2Key: ref.r2Key,
            localPath,
            sha256: ref.sha256,
            sizeBytes: null,
            exists: false,
            contentType: null,
          };
        }
        return {
          kind: ref.kind,
          r2Key: ref.r2Key,
          localPath,
          sha256: ref.sha256,
          sizeBytes: head.size,
          exists: true,
          contentType: resolveContentType(
            head.httpMetadata?.contentType,
            ref.r2Key,
          ),
        };
      }),
    );
    results.push(...batchEntries);
  }

  return results;
}

async function targetHasExistingCatalogData(
  env: AdminEnv,
  catalogOnly: boolean,
): Promise<boolean> {
  const [appsCount, releasesCount, tagsCount, categories] = await Promise.all([
    queryOne<CountRow>(env.CATALOG_DB, "SELECT COUNT(*) AS n FROM apps"),
    queryOne<CountRow>(env.CATALOG_DB, "SELECT COUNT(*) AS n FROM releases"),
    queryOne<CountRow>(
      env.CATALOG_DB,
      "SELECT COUNT(*) AS n FROM capability_tags",
    ),
    queryAll<CategoryIdRow>(env.CATALOG_DB, "SELECT id FROM categories"),
  ]);

  if (
    Number(appsCount?.n ?? 0) > 0 ||
    Number(releasesCount?.n ?? 0) > 0 ||
    Number(tagsCount?.n ?? 0) > 0 ||
    categories.some((row) => !DEFAULT_SEEDED_CATEGORY_IDS.has(row.id))
  ) {
    return true;
  }

  if (catalogOnly) {
    return false;
  }

  const [clientCount, completionsCount, installFailuresCount] =
    await Promise.all([
      queryOne<CountRow>(
        env.CATALOG_DB,
        "SELECT COUNT(*) AS n FROM client_releases",
      ),
      queryOne<CountRow>(
        env.ANALYTICS_DB,
        "SELECT COUNT(*) AS n FROM completions",
      ),
      queryOne<CountRow>(
        env.ANALYTICS_DB,
        "SELECT COUNT(*) AS n FROM install_failures",
      ),
    ]);

  return (
    Number(clientCount?.n ?? 0) > 0 ||
    Number(completionsCount?.n ?? 0) > 0 ||
    Number(installFailuresCount?.n ?? 0) > 0
  );
}

function buildCatalogRestoreStatements(
  db: D1Database,
  tables: Record<DumpCatalogTableName, Array<JsonObject>>,
  includeSettings: boolean,
  catalogOnly: boolean,
): Array<D1PreparedStatement> {
  const statements: Array<D1PreparedStatement> = [
    db.prepare(
      "UPDATE apps SET approved_release_id = NULL, previous_release_id = NULL",
    ),
    db.prepare(
      "UPDATE jobs SET target_package = NULL WHERE target_package IS NOT NULL",
    ),
    db.prepare(
      "UPDATE ops_alerts SET package_name = NULL WHERE package_name IS NOT NULL",
    ),
    db.prepare("DELETE FROM release_variants"),
    db.prepare("DELETE FROM releases"),
    db.prepare("DELETE FROM app_certs"),
    db.prepare("DELETE FROM app_assets"),
    db.prepare("DELETE FROM source_state"),
    db.prepare("DELETE FROM apps"),
    db.prepare("DELETE FROM categories"),
    db.prepare("DELETE FROM capability_tags"),
  ];

  if (!catalogOnly) {
    statements.push(db.prepare("DELETE FROM client_releases"));
  }

  if (includeSettings && !catalogOnly) {
    statements.push(db.prepare("DELETE FROM store_settings"));
  }

  for (const row of tables.categories) {
    statements.push(
      buildInsertStatement(
        db,
        "categories",
        CATALOG_TABLE_COLUMNS.categories,
        row,
      ),
    );
  }

  for (const row of tables.capability_tags) {
    statements.push(
      buildInsertStatement(
        db,
        "capability_tags",
        CATALOG_TABLE_COLUMNS.capability_tags,
        row,
      ),
    );
  }

  const deferredAppReleaseLinks: Array<{
    packageName: string;
    approvedReleaseId: JsonValue;
    previousReleaseId: JsonValue;
  }> = [];

  for (const row of tables.apps) {
    const approvedReleaseId = row.approved_release_id ?? null;
    const previousReleaseId = row.previous_release_id ?? null;
    if (
      (approvedReleaseId !== null || previousReleaseId !== null) &&
      typeof row.package_name === "string"
    ) {
      deferredAppReleaseLinks.push({
        packageName: row.package_name,
        approvedReleaseId,
        previousReleaseId,
      });
    }
    const rowWithoutReleaseLinks: JsonObject = {
      ...row,
      approved_release_id: null,
      previous_release_id: null,
    };
    statements.push(
      buildInsertStatement(
        db,
        "apps",
        CATALOG_TABLE_COLUMNS.apps,
        rowWithoutReleaseLinks,
      ),
    );
  }

  for (const row of tables.app_certs) {
    statements.push(
      buildInsertStatement(
        db,
        "app_certs",
        CATALOG_TABLE_COLUMNS.app_certs,
        row,
      ),
    );
  }

  for (const row of tables.releases) {
    statements.push(
      buildInsertStatement(db, "releases", CATALOG_TABLE_COLUMNS.releases, row),
    );
  }

  for (const row of tables.release_variants) {
    statements.push(
      buildInsertStatement(
        db,
        "release_variants",
        CATALOG_TABLE_COLUMNS.release_variants,
        row,
      ),
    );
  }

  for (const row of tables.app_assets) {
    statements.push(
      buildInsertStatement(
        db,
        "app_assets",
        CATALOG_TABLE_COLUMNS.app_assets,
        row,
      ),
    );
  }

  for (const link of deferredAppReleaseLinks) {
    statements.push(
      db
        .prepare(
          "UPDATE apps SET approved_release_id = ?, previous_release_id = ? WHERE package_name = ?",
        )
        .bind(
          toSqlBindValue(link.approvedReleaseId),
          toSqlBindValue(link.previousReleaseId),
          link.packageName,
        ),
    );
  }

  if (!catalogOnly) {
    for (const row of tables.client_releases) {
      statements.push(
        buildInsertStatement(
          db,
          "client_releases",
          CATALOG_TABLE_COLUMNS.client_releases,
          row,
        ),
      );
    }

    if (includeSettings) {
      for (const row of tables.store_settings) {
        statements.push(
          buildInsertStatement(
            db,
            "store_settings",
            CATALOG_TABLE_COLUMNS.store_settings,
            row,
          ),
        );
      }
    }
  }

  return statements;
}

function buildAnalyticsRestoreStatements(
  db: D1Database,
  tables: Record<DumpAnalyticsTableName, Array<JsonObject>>,
): Array<D1PreparedStatement> {
  const statements: Array<D1PreparedStatement> = [
    db.prepare("DELETE FROM completions"),
    db.prepare("DELETE FROM install_failures"),
  ];

  for (const row of tables.completions) {
    statements.push(
      buildInsertStatement(
        db,
        "completions",
        ANALYTICS_TABLE_COLUMNS.completions,
        row,
      ),
    );
  }

  for (const row of tables.install_failures) {
    statements.push(
      buildInsertStatement(
        db,
        "install_failures",
        ANALYTICS_TABLE_COLUMNS.install_failures,
        row,
      ),
    );
  }

  return statements;
}

async function syncCurrentClientPointer(
  apksBucket: R2Bucket,
  clientReleases: ReadonlyArray<JsonObject>,
): Promise<boolean> {
  const currentRows = clientReleases
    .filter((row) => Number(row.is_current) === 1)
    .sort((a, b) => Number(b.version_code ?? 0) - Number(a.version_code ?? 0));

  const current = currentRows[0];
  if (current === undefined) {
    await apksBucket.delete(CURRENT_CLIENT_APK_POINTER_KEY);
    return false;
  }

  const sha256 = normalizeSha256(current.sha256);
  const versionCode = Number(current.version_code);
  const versionName =
    typeof current.version_name === "string" ? current.version_name : "";
  if (sha256 === null || !Number.isInteger(versionCode) || versionCode <= 0) {
    return false;
  }

  await writeCurrentClientApkPointer(apksBucket, {
    sha256,
    versionCode,
    versionName,
  });
  return true;
}

function buildInsertStatement(
  db: D1Database,
  tableName: string,
  columns: ReadonlyArray<string>,
  row: JsonObject,
): D1PreparedStatement {
  const colList = columns.join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const values = columns.map((col) => toSqlBindValue(row[col]));
  return db
    .prepare(`INSERT INTO ${tableName} (${colList}) VALUES (${placeholders})`)
    .bind(...values);
}

function parseRestorePayload(
  body: JsonObject,
): ParseResult<ParsedRestorePayload> {
  if (body.formatVersion !== DUMP_FORMAT_VERSION) {
    return {
      ok: false,
      response: adminError(
        "validation_failed",
        `Field "formatVersion" must be ${DUMP_FORMAT_VERSION}.`,
        400,
      ),
    };
  }

  const forceResult = readOptionalBoolean(body, "force");
  if (!forceResult.ok) {
    return forceResult;
  }

  const includeSettingsResult = readOptionalBoolean(body, "includeSettings");
  if (!includeSettingsResult.ok) {
    return includeSettingsResult;
  }

  const catalogOnlyResult = readOptionalBoolean(body, "catalogOnly");
  if (!catalogOnlyResult.ok) {
    return catalogOnlyResult;
  }
  const catalogOnly = catalogOnlyResult.value === true;
  const includeSettings = includeSettingsResult.value === true;

  if (catalogOnly && includeSettings) {
    return {
      ok: false,
      response: adminError(
        "validation_failed",
        'Field "catalogOnly" cannot be combined with "includeSettings": true.',
        400,
      ),
    };
  }

  const reasonResult = readOptionalString(body, "reason");
  if (!reasonResult.ok) {
    return reasonResult;
  }

  if (!isPlainObject(body.catalogTables)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "catalogTables" must be a JSON object.',
        400,
      ),
    };
  }

  const rawAnalytics = body.analyticsTables;
  if (!catalogOnly && !isPlainObject(rawAnalytics)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "analyticsTables" must be a JSON object.',
        400,
      ),
    };
  }
  if (
    catalogOnly &&
    rawAnalytics !== undefined &&
    !isPlainObject(rawAnalytics)
  ) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "analyticsTables" must be a JSON object.',
        400,
      ),
    };
  }

  const catalogTables = createEmptyCatalogTables();
  for (const table of DUMP_CATALOG_TABLES) {
    const rawRows = body.catalogTables[table];
    if (rawRows === undefined) {
      continue;
    }
    const parsedRows = parseRowArray(rawRows, `catalogTables.${table}`);
    if (!parsedRows.ok) {
      return parsedRows;
    }
    catalogTables[table] = parsedRows.value;
  }

  const analyticsTables = createEmptyAnalyticsTables();
  if (isPlainObject(rawAnalytics)) {
    for (const table of DUMP_ANALYTICS_TABLES) {
      const rawRows = rawAnalytics[table];
      if (rawRows === undefined) {
        continue;
      }
      const parsedRows = parseRowArray(rawRows, `analyticsTables.${table}`);
      if (!parsedRows.ok) {
        return parsedRows;
      }
      analyticsTables[table] = parsedRows.value;
    }
  }

  const trimmedReason = reasonResult.value?.trim();
  return {
    ok: true,
    value: {
      force: forceResult.value === true,
      includeSettings,
      catalogOnly,
      reason:
        trimmedReason !== undefined && trimmedReason.length > 0
          ? trimmedReason
          : null,
      catalogTables,
      analyticsTables,
    },
  };
}

function parseRowArray(
  value: JsonValue,
  field: string,
): ParseResult<Array<JsonObject>> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be an array.`,
        400,
      ),
    };
  }
  const rows: Array<JsonObject> = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isPlainObject(item)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Row at ${field}[${i}] must be a JSON object.`,
          400,
        ),
      };
    }
    rows.push(item);
  }
  return { ok: true, value: rows };
}

function parseRestoreBlobCheckSpecs(
  value: JsonValue | undefined,
): ParseResult<Array<RestoreBlobCheckSpec>> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "blobs" must be an array.',
        400,
      ),
    };
  }

  const specs: Array<RestoreBlobCheckSpec> = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isPlainObject(item)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Blob spec at index ${i} must be an object.`,
          400,
        ),
      };
    }

    const kindResult = parseDumpBlobKind(item.kind, i);
    if (!kindResult.ok) {
      return kindResult;
    }

    const keyResult = readRequiredString(item, "r2Key");
    if (!keyResult.ok) {
      return keyResult;
    }
    const r2Key =
      kindResult.value === "raw"
        ? keyResult.value
        : keyResult.value.toLowerCase();
    if (!isValidDumpBlobKey(kindResult.value, r2Key)) {
      return {
        ok: false,
        response: adminError(
          "validation_failed",
          `Blob spec at index ${i} has invalid ${kindResult.value} key "${keyResult.value}".`,
          400,
        ),
      };
    }

    const sizeResult = readRequiredInt(item, "expectedSizeBytes", 0);
    if (!sizeResult.ok) {
      return sizeResult;
    }

    specs.push({
      kind: kindResult.value,
      r2Key,
      expectedSizeBytes: sizeResult.value,
    });
  }

  return { ok: true, value: specs };
}

function parseDumpBlobKind(
  value: unknown,
  index: number,
): ParseResult<DumpBlobKind> {
  switch (value) {
    case "apk":
    case "art":
    case "raw":
      return { ok: true, value };
    default:
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Blob spec at index ${index} has invalid kind; expected apk, art, or raw.`,
          400,
        ),
      };
  }
}

function resolveBucketForKind(env: AdminEnv, kind: DumpBlobKind): R2Bucket {
  switch (kind) {
    case "apk":
      return env.APKS_BUCKET;
    case "art":
    case "raw":
      return env.ASSETS_BUCKET;
    default:
      return assertNever(kind);
  }
}

function resolveArtKeyAndSha(
  value: JsonValue | undefined,
): { r2Key: string; sha256: string } | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (isValidArtFilename(normalized)) {
    return {
      r2Key: `${PUBLIC_ART_PREFIX}${normalized}`,
      sha256: normalized.slice(0, 64),
    };
  }
  if (isValidSha256(normalized)) {
    return {
      r2Key: `${PUBLIC_ART_PREFIX}${normalized}.webp`,
      sha256: normalized,
    };
  }
  return null;
}

function normalizeSha256(value: JsonValue | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return isValidSha256(normalized) ? normalized : null;
}

function buildDumpBlobHeaders(object: R2Object, contentType: string): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", NO_STORE_CACHE_CONTROL);
  headers.set("ETag", object.httpEtag);
  headers.set("Content-Length", String(object.size));
  applyCorsHeaders(headers);
  return headers;
}

function resolveContentType(
  storedContentType: string | undefined,
  key: string,
): string {
  if (storedContentType !== undefined && storedContentType.trim().length > 0) {
    return storedContentType.trim();
  }
  const lower = key.toLowerCase();
  if (lower.endsWith(".apk")) {
    return APK_CONTENT_TYPE;
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return "application/octet-stream";
}

function toSqlBindValue(value: JsonValue | undefined): string | number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "number" || typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
}

function createEmptyCatalogTables(): Record<
  DumpCatalogTableName,
  Array<JsonObject>
> {
  return {
    categories: [],
    apps: [],
    app_certs: [],
    capability_tags: [],
    releases: [],
    release_variants: [],
    app_assets: [],
    client_releases: [],
    store_settings: [],
  };
}

function createEmptyAnalyticsTables(): Record<
  DumpAnalyticsTableName,
  Array<JsonObject>
> {
  return {
    completions: [],
    install_failures: [],
  };
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
