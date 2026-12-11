import type {
  JsonObject,
  JsonValue,
  PublishAnomalyAlertInput,
  PublishAppRow,
  PublishAssetRow,
  PublishBackupSnapshot,
  PublishBundle,
  PublishCapabilityTagRow,
  PublishCategoryRow,
  PublishCertRow,
  PublishClientReleaseRow,
  PublishCompletionRow,
  PublishInstallFailureRow,
  PublishReceiptResponse,
  PublishReleaseRow,
  PublishVariantRow,
  UploadBackupResponse,
  UploadR2ArtifactsResponse,
  VerifyApkResult,
  VerifyApkSpec,
  VerifyApksResponse,
} from "@tshop/shared";
import { isValidIsoDate, isValidSha256, sha256Hex } from "@tshop/shared";
import type { AdminEnv } from "../../types";
import { recordAuditLog } from "../audit";
import type { AuthContext } from "../auth";
import {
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
  readOptionalBoolean,
  readOptionalNullableString,
  readOptionalString,
  readRequiredInt,
  readRequiredString,
  toJsonObject,
} from "../http";
import type { ParseResult } from "../http";
import {
  loadStoreRuntimeSettings,
  mapPublishHistoryRow,
  resolveActiveApkBaseUrl,
} from "../mappers";
import type { PublishHistoryDbRow } from "../mappers";

const PUBLIC_ART_PREFIX = "public/art/";
const VERIFY_BATCH_SIZE = 20;
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const HTML_CONTENT_TYPE = "text/html; charset=utf-8";
const SQL_CONTENT_TYPE = "text/plain; charset=utf-8";
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const POINTER_CACHE_CONTROL = "public, max-age=60";
const STATS_CACHE_CONTROL = "public, max-age=300";

const BACKUP_CATALOG_TABLES: ReadonlyArray<string> = [
  "categories",
  "apps",
  "app_certs",
  "capability_tags",
  "releases",
  "release_variants",
  "app_assets",
  "source_state",
  "client_releases",
  "jobs",
  "ops_alerts",
  "audit_log",
  "publish_history",
  "store_settings",
];

const BACKUP_ANALYTICS_TABLES: ReadonlyArray<string> = [
  "completions",
  "install_failures",
];

const SELECT_LATEST_PUBLISH_SQL = `SELECT *
FROM publish_history
ORDER BY generated_at DESC, id DESC
LIMIT 1`;

const SELECT_PUBLISHED_APPS_SQL = `SELECT
  package_name,
  slug,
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
  approved_release_id,
  created_at
FROM apps
WHERE status = 'published'
ORDER BY seed_rank ASC, slug ASC`;

const SELECT_CATEGORIES_SQL = `SELECT
  id,
  name_i18n,
  description_i18n,
  sort_order
FROM categories
ORDER BY sort_order ASC, id ASC`;

const SELECT_ACTIVE_CERTS_SQL = `SELECT package_name, sha256_fingerprint
FROM app_certs
WHERE active = 1
ORDER BY id ASC`;

const SELECT_CAPABILITY_TAGS_SQL = `SELECT tag, label_i18n, min_client_version_code
FROM capability_tags
ORDER BY tag ASC`;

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

const SELECT_ASSETS_SQL = `SELECT
  package_name,
  kind,
  sort_order,
  webp_sha256,
  thumb_webp_sha256,
  width,
  height
FROM app_assets
ORDER BY sort_order ASC, id ASC`;

const SELECT_CURRENT_CLIENT_RELEASE_SQL = `SELECT
  version_code,
  version_name,
  released_at,
  changelog_i18n,
  sha256,
  size_bytes,
  min_sdk,
  upstream_url,
  min_supported_version_code
FROM client_releases
WHERE is_current = 1
ORDER BY version_code DESC
LIMIT 1`;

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

const INSERT_PUBLISH_HISTORY_SQL = `INSERT INTO publish_history (
  generated_at,
  schema_version,
  min_client_version_code,
  key_id,
  catalog_sha256,
  pages_deployment_id,
  apk_base_url,
  entry_count,
  trigger,
  created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *`;

const INSERT_OPS_ALERT_SQL = `INSERT INTO ops_alerts (
  severity,
  kind,
  package_name,
  summary,
  details_json,
  status,
  emailed_at,
  created_at,
  resolved_at
) VALUES ('warning', 'popularity_anomaly_clamped', ?, ?, ?, 'open', NULL, ?, NULL)`;

const COMPLETE_PUBLISH_JOB_SQL = `UPDATE jobs
SET status = 'succeeded', result_json = ?, finished_at = ?
WHERE id = ?
  AND kind = 'publish'
  AND status IN ('pending', 'running')
RETURNING id`;

export async function handlePublishBundle(
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return adminMethodNotAllowed("POST");
  }

  const bodyResult = await parseOptionalJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  const includeBackupResult = readOptionalBoolean(
    bodyResult.value,
    "includeBackup",
  );
  if (!includeBackupResult.ok) {
    return includeBackupResult.response;
  }
  const includeBackup = includeBackupResult.value === true;

  const fetchedAt = nowIso();
  const [
    settings,
    latestPublishRow,
    apps,
    categories,
    certs,
    capabilityTags,
    releases,
    variants,
    assets,
    currentClientRelease,
    completions,
    installFailures,
    artFiles,
  ] = await Promise.all([
    loadStoreRuntimeSettings(env.CATALOG_DB),
    queryOne<PublishHistoryDbRow>(env.CATALOG_DB, SELECT_LATEST_PUBLISH_SQL),
    queryAll<PublishAppRow>(env.CATALOG_DB, SELECT_PUBLISHED_APPS_SQL),
    queryAll<PublishCategoryRow>(env.CATALOG_DB, SELECT_CATEGORIES_SQL),
    queryAll<PublishCertRow>(env.CATALOG_DB, SELECT_ACTIVE_CERTS_SQL),
    queryAll<PublishCapabilityTagRow>(
      env.CATALOG_DB,
      SELECT_CAPABILITY_TAGS_SQL,
    ),
    queryAll<PublishReleaseRow>(env.CATALOG_DB, SELECT_RELEASES_SQL),
    queryAll<PublishVariantRow>(env.CATALOG_DB, SELECT_VARIANTS_SQL),
    queryAll<PublishAssetRow>(env.CATALOG_DB, SELECT_ASSETS_SQL),
    queryOne<PublishClientReleaseRow>(
      env.CATALOG_DB,
      SELECT_CURRENT_CLIENT_RELEASE_SQL,
    ),
    queryAll<PublishCompletionRow>(env.ANALYTICS_DB, SELECT_COMPLETIONS_SQL),
    queryAll<PublishInstallFailureRow>(
      env.ANALYTICS_DB,
      SELECT_INSTALL_FAILURES_SQL,
    ),
    listArtFiles(env.ASSETS_BUCKET),
  ]);

  let backup: PublishBackupSnapshot | undefined;
  if (includeBackup) {
    backup = await buildBackupSnapshot(env, fetchedAt);
  }

  const bundle: PublishBundle = {
    fetchedAt,
    settings,
    activeApkBaseUrl: resolveActiveApkBaseUrl(settings),
    previousPublish:
      latestPublishRow === null ? null : mapPublishHistoryRow(latestPublishRow),
    apps,
    categories,
    certs,
    capabilityTags,
    releases,
    variants,
    assets,
    currentClientRelease,
    completions,
    installFailures,
    artFiles,
  };
  if (backup !== undefined) {
    bundle.backup = backup;
  }

  return adminJson(bundle, 200);
}

export async function handlePublishVerifyApks(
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

  const specsResult = parseVerifyApkSpecs(bodyResult.value.apks);
  if (!specsResult.ok) {
    return specsResult.response;
  }

  const results: Array<VerifyApkResult> = [];
  for (let i = 0; i < specsResult.value.length; i += VERIFY_BATCH_SIZE) {
    const batch = specsResult.value.slice(i, i + VERIFY_BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (spec): Promise<VerifyApkResult> => {
        const head = await env.APKS_BUCKET.head(`${spec.sha256}.apk`);
        if (head === null) {
          return {
            sha256: spec.sha256,
            exists: false,
            sizeBytes: null,
            expectedSizeBytes: spec.expectedSizeBytes,
            sizeMatches: false,
          };
        }
        return {
          sha256: spec.sha256,
          exists: true,
          sizeBytes: head.size,
          expectedSizeBytes: spec.expectedSizeBytes,
          sizeMatches: head.size === spec.expectedSizeBytes,
        };
      }),
    );
    results.push(...batchResults);
  }

  const payload: VerifyApksResponse = {
    results,
    allValid: results.every((item) => item.exists && item.sizeMatches),
  };
  return adminJson(payload, 200);
}

export async function handlePublishR2Artifacts(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (request.method !== "PUT") {
    return adminMethodNotAllowed("PUT");
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const catalogShaResult = readRequiredString(body, "catalogSha256");
  if (!catalogShaResult.ok) {
    return catalogShaResult.response;
  }
  const catalogSha256 = catalogShaResult.value.toLowerCase();
  if (!isValidSha256(catalogSha256)) {
    return adminError(
      "validation_failed",
      `Invalid catalogSha256 "${catalogShaResult.value}".`,
      400,
    );
  }

  const catalogJsonResult = readRawNonEmptyString(body, "catalogJson");
  if (!catalogJsonResult.ok) {
    return catalogJsonResult.response;
  }

  const pointerJsonResult = readRawNonEmptyString(body, "pointerJson");
  if (!pointerJsonResult.ok) {
    return pointerJsonResult.response;
  }

  const statsJsonResult = readRawNonEmptyString(body, "statsJson");
  if (!statsJsonResult.ok) {
    return statsJsonResult.response;
  }

  const statsHtmlResult = readRawNonEmptyString(body, "statsHtml");
  if (!statsHtmlResult.ok) {
    return statsHtmlResult.response;
  }

  const computedSha = sha256Hex(
    new TextEncoder().encode(catalogJsonResult.value),
  );
  if (computedSha !== catalogSha256) {
    return adminError(
      "validation_failed",
      `catalogJson SHA-256 (${computedSha}) does not match catalogSha256 (${catalogSha256}).`,
      400,
    );
  }

  const catalogKey = `public/catalog/catalog-${catalogSha256}.json`;
  const statsJsonKey = "public/stats/stats.json";
  const statsHtmlKey = "public/stats/index.html";
  const pointerKey = "public/pointer.json";

  // Write immutable catalog and stats before updating pointer.json.
  await Promise.all([
    env.ASSETS_BUCKET.put(catalogKey, catalogJsonResult.value, {
      httpMetadata: {
        contentType: JSON_CONTENT_TYPE,
        cacheControl: IMMUTABLE_CACHE_CONTROL,
      },
    }),
    env.ASSETS_BUCKET.put(statsJsonKey, statsJsonResult.value, {
      httpMetadata: {
        contentType: JSON_CONTENT_TYPE,
        cacheControl: STATS_CACHE_CONTROL,
      },
    }),
    env.ASSETS_BUCKET.put(statsHtmlKey, statsHtmlResult.value, {
      httpMetadata: {
        contentType: HTML_CONTENT_TYPE,
        cacheControl: STATS_CACHE_CONTROL,
      },
    }),
  ]);

  await env.ASSETS_BUCKET.put(pointerKey, pointerJsonResult.value, {
    httpMetadata: {
      contentType: JSON_CONTENT_TYPE,
      cacheControl: POINTER_CACHE_CONTROL,
    },
  });

  const uploadedKeys = [catalogKey, statsJsonKey, statsHtmlKey, pointerKey];
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "publish.r2_artifacts",
    targetType: "publish",
    targetId: catalogSha256,
    diff: { uploadedKeys },
  });

  const payload: UploadR2ArtifactsResponse = {
    ok: true,
    uploadedKeys,
  };
  return adminJson(payload, 200);
}

export async function handlePublishBackup(
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
  date: string,
): Promise<Response> {
  if (request.method !== "PUT") {
    return adminMethodNotAllowed("PUT");
  }

  if (!isValidIsoDate(date)) {
    return adminError(
      "bad_request",
      `Invalid backup date "${date}". Expected YYYY-MM-DD.`,
      400,
    );
  }

  const bodyResult = await parseJsonObjectBody(request);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.value;

  const bodyDateResult = readOptionalString(body, "date");
  if (!bodyDateResult.ok) {
    return bodyDateResult.response;
  }
  if (bodyDateResult.value !== undefined && bodyDateResult.value !== date) {
    return adminError(
      "bad_request",
      `Body date "${bodyDateResult.value}" does not match path date "${date}".`,
      400,
    );
  }

  const catalogJsonResult = readRawNonEmptyString(body, "catalogJson");
  if (!catalogJsonResult.ok) {
    return catalogJsonResult.response;
  }

  const analyticsJsonResult = readRawNonEmptyString(body, "analyticsJson");
  if (!analyticsJsonResult.ok) {
    return analyticsJsonResult.response;
  }

  const catalogSqlResult = readOptionalString(body, "catalogSql");
  if (!catalogSqlResult.ok) {
    return catalogSqlResult.response;
  }

  const analyticsSqlResult = readOptionalString(body, "analyticsSql");
  if (!analyticsSqlResult.ok) {
    return analyticsSqlResult.response;
  }

  const prefix = `backups/${date}`;
  const uploadedKeys: Array<string> = [];
  const uploads: Array<Promise<unknown>> = [];

  const catalogJsonKey = `${prefix}/catalog.json`;
  uploadedKeys.push(catalogJsonKey);
  uploads.push(
    env.ASSETS_BUCKET.put(catalogJsonKey, catalogJsonResult.value, {
      httpMetadata: { contentType: JSON_CONTENT_TYPE },
    }),
  );

  const analyticsJsonKey = `${prefix}/analytics.json`;
  uploadedKeys.push(analyticsJsonKey);
  uploads.push(
    env.ASSETS_BUCKET.put(analyticsJsonKey, analyticsJsonResult.value, {
      httpMetadata: { contentType: JSON_CONTENT_TYPE },
    }),
  );

  if (
    catalogSqlResult.value !== undefined &&
    catalogSqlResult.value.length > 0
  ) {
    const catalogSqlKey = `${prefix}/catalog.sql`;
    uploadedKeys.push(catalogSqlKey);
    uploads.push(
      env.ASSETS_BUCKET.put(catalogSqlKey, catalogSqlResult.value, {
        httpMetadata: { contentType: SQL_CONTENT_TYPE },
      }),
    );
  }

  if (
    analyticsSqlResult.value !== undefined &&
    analyticsSqlResult.value.length > 0
  ) {
    const analyticsSqlKey = `${prefix}/analytics.sql`;
    uploadedKeys.push(analyticsSqlKey);
    uploads.push(
      env.ASSETS_BUCKET.put(analyticsSqlKey, analyticsSqlResult.value, {
        httpMetadata: { contentType: SQL_CONTENT_TYPE },
      }),
    );
  }

  await Promise.all(uploads);

  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "publish.backup",
    targetType: "backup",
    targetId: date,
    diff: { uploadedKeys },
  });

  const payload: UploadBackupResponse = {
    ok: true,
    uploadedKeys,
  };
  return adminJson(payload, 200);
}

export async function handlePublishReceipt(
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

  const generatedAtResult = readRequiredString(body, "generatedAt");
  if (!generatedAtResult.ok) {
    return generatedAtResult.response;
  }
  if (Number.isNaN(Date.parse(generatedAtResult.value))) {
    return adminError(
      "validation_failed",
      `Invalid generatedAt "${generatedAtResult.value}".`,
      400,
    );
  }

  if (body.schemaVersion !== 1) {
    return adminError(
      "validation_failed",
      'Field "schemaVersion" must be 1.',
      400,
    );
  }

  const minClientResult = readRequiredInt(body, "minClientVersionCode", 1);
  if (!minClientResult.ok) {
    return minClientResult.response;
  }

  const keyIdResult = readRequiredString(body, "keyId");
  if (!keyIdResult.ok) {
    return keyIdResult.response;
  }

  const catalogShaResult = readRequiredString(body, "catalogSha256");
  if (!catalogShaResult.ok) {
    return catalogShaResult.response;
  }
  const catalogSha256 = catalogShaResult.value.toLowerCase();
  if (!isValidSha256(catalogSha256)) {
    return adminError(
      "validation_failed",
      `Invalid catalogSha256 "${catalogShaResult.value}".`,
      400,
    );
  }

  const deploymentIdResult = readOptionalNullableString(
    body,
    "pagesDeploymentId",
  );
  if (!deploymentIdResult.ok) {
    return deploymentIdResult.response;
  }

  const apkBaseUrlResult = readRequiredString(body, "apkBaseUrl");
  if (!apkBaseUrlResult.ok) {
    return apkBaseUrlResult.response;
  }

  const entryCountResult = readRequiredInt(body, "entryCount", 0);
  if (!entryCountResult.ok) {
    return entryCountResult.response;
  }

  const triggerResult = readRequiredString(body, "trigger");
  if (!triggerResult.ok) {
    return triggerResult.response;
  }

  const anomaliesResult =
    body.anomalies === undefined
      ? { ok: true as const, value: [] as Array<PublishAnomalyAlertInput> }
      : parseAnomaliesInput(body.anomalies);
  if (!anomaliesResult.ok) {
    return anomaliesResult.response;
  }

  const jobIdResult = readOptionalString(body, "jobId");
  if (!jobIdResult.ok) {
    return jobIdResult.response;
  }

  if (
    auth.authKind === "job_token" &&
    jobIdResult.value !== undefined &&
    jobIdResult.value !== auth.jobId
  ) {
    return adminError(
      "forbidden",
      "Job token cannot post a receipt for a different jobId.",
      403,
    );
  }

  const now = nowIso();
  const insertedRow = await queryOne<PublishHistoryDbRow>(
    env.CATALOG_DB,
    INSERT_PUBLISH_HISTORY_SQL,
    [
      generatedAtResult.value,
      1,
      minClientResult.value,
      keyIdResult.value,
      catalogSha256,
      deploymentIdResult.value ?? null,
      apkBaseUrlResult.value,
      entryCountResult.value,
      triggerResult.value,
      now,
    ],
  );
  if (insertedRow === null) {
    return adminError(
      "internal_error",
      "Failed to insert publish_history receipt.",
      500,
    );
  }

  let alertsCreated = 0;
  for (const anomaly of anomaliesResult.value) {
    const summary = `Clamped daily demand spike for ${anomaly.packageName} on ${anomaly.utcDay} (${anomaly.rawDemand} -> ${anomaly.clampedDemand})`;
    await executeSql(env.CATALOG_DB, INSERT_OPS_ALERT_SQL, [
      anomaly.packageName,
      summary,
      JSON.stringify(anomaly),
      now,
    ]);
    alertsCreated += 1;
  }

  const targetJobId =
    auth.authKind === "job_token" ? auth.jobId : jobIdResult.value;
  let jobUpdated = false;
  if (targetJobId !== undefined && targetJobId.trim().length > 0) {
    const updatedJob = await queryOne<{ id: string }>(
      env.CATALOG_DB,
      COMPLETE_PUBLISH_JOB_SQL,
      [
        JSON.stringify({
          publishHistoryId: Number(insertedRow.id),
          catalogSha256,
          generatedAt: generatedAtResult.value,
          entryCount: entryCountResult.value,
          pagesDeploymentId: deploymentIdResult.value ?? null,
        }),
        now,
        targetJobId.trim(),
      ],
    );
    jobUpdated = updatedJob !== null;
  }

  const publishHistory = mapPublishHistoryRow(insertedRow);
  await recordAuditLog(env.CATALOG_DB, {
    actor: auth.actor,
    action: "publish.receipt",
    targetType: "publish",
    targetId: String(publishHistory.id),
    diff: {
      catalogSha256: publishHistory.catalogSha256,
      generatedAt: publishHistory.generatedAt,
      entryCount: publishHistory.entryCount,
      trigger: publishHistory.trigger,
      pagesDeploymentId: publishHistory.pagesDeploymentId,
      alertsCreated,
      jobUpdated,
    },
    createdAt: now,
  });

  const payload: PublishReceiptResponse = {
    publishHistory,
    alertsCreated,
    jobUpdated,
  };
  return adminJson(payload, 201);
}

async function listArtFiles(bucket: R2Bucket): Promise<Array<string>> {
  const files: Array<string> = [];
  let cursor: string | undefined;

  while (true) {
    const listOptions: R2ListOptions = { prefix: PUBLIC_ART_PREFIX };
    if (cursor !== undefined) {
      listOptions.cursor = cursor;
    }
    const page = await bucket.list(listOptions);

    for (const object of page.objects) {
      if (object.key.startsWith(PUBLIC_ART_PREFIX)) {
        const filename = object.key.slice(PUBLIC_ART_PREFIX.length);
        if (filename.length > 0) {
          files.push(filename);
        }
      }
    }

    if (!page.truncated || page.cursor === undefined) {
      break;
    }
    cursor = page.cursor;
  }

  return files.sort();
}

async function buildBackupSnapshot(
  env: AdminEnv,
  exportedAt: string,
): Promise<PublishBackupSnapshot> {
  const catalogTables: Record<string, Array<JsonObject>> = {};
  for (const table of BACKUP_CATALOG_TABLES) {
    const rows = await queryAll<JsonObject>(
      env.CATALOG_DB,
      `SELECT * FROM ${table}`,
    );
    catalogTables[table] = rows.map(toJsonObject);
  }

  const analyticsTables: Record<string, Array<JsonObject>> = {};
  for (const table of BACKUP_ANALYTICS_TABLES) {
    const rows = await queryAll<JsonObject>(
      env.ANALYTICS_DB,
      `SELECT * FROM ${table}`,
    );
    analyticsTables[table] = rows.map(toJsonObject);
  }

  return {
    exportedAt,
    catalogTables,
    analyticsTables,
  };
}

function parseVerifyApkSpecs(
  value: JsonValue | undefined,
): ParseResult<Array<VerifyApkSpec>> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "apks" must be an array.',
        400,
      ),
    };
  }

  const specs: Array<VerifyApkSpec> = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isPlainObject(item)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `APK spec at index ${i} must be an object.`,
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
          `APK spec at index ${i} has invalid sha256 "${shaResult.value}".`,
          400,
        ),
      };
    }

    const sizeResult = readRequiredInt(item, "expectedSizeBytes", 0);
    if (!sizeResult.ok) {
      return sizeResult;
    }

    specs.push({
      sha256,
      expectedSizeBytes: sizeResult.value,
    });
  }

  return { ok: true, value: specs };
}

function parseAnomaliesInput(
  value: JsonValue | undefined,
): ParseResult<Array<PublishAnomalyAlertInput>> {
  if (!Array.isArray(value)) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        'Field "anomalies" must be an array.',
        400,
      ),
    };
  }

  const parsed: Array<PublishAnomalyAlertInput> = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isPlainObject(item)) {
      return {
        ok: false,
        response: adminError(
          "bad_request",
          `Anomaly at index ${i} must be an object.`,
          400,
        ),
      };
    }

    const pkgResult = readRequiredString(item, "packageName");
    if (!pkgResult.ok) {
      return pkgResult;
    }
    const dayResult = readRequiredString(item, "utcDay");
    if (!dayResult.ok) {
      return dayResult;
    }

    const numericFields = [
      "rawDemand",
      "clampedDemand",
      "ceiling",
      "trailingMedian",
      "rawInstalls",
      "rawUpdates",
    ] as const;

    for (const field of numericFields) {
      const num = item[field];
      if (typeof num !== "number" || !Number.isFinite(num)) {
        return {
          ok: false,
          response: adminError(
            "bad_request",
            `Anomaly at index ${i} has invalid number "${field}".`,
            400,
          ),
        };
      }
    }

    parsed.push({
      packageName: pkgResult.value,
      utcDay: dayResult.value,
      rawDemand: Number(item.rawDemand),
      clampedDemand: Number(item.clampedDemand),
      ceiling: Number(item.ceiling),
      trailingMedian: Number(item.trailingMedian),
      rawInstalls: Number(item.rawInstalls),
      rawUpdates: Number(item.rawUpdates),
    });
  }

  return { ok: true, value: parsed };
}

function readRawNonEmptyString(
  obj: JsonObject,
  field: string,
): ParseResult<string> {
  const value = obj[field];
  if (typeof value !== "string" || value.length === 0) {
    return {
      ok: false,
      response: adminError(
        "bad_request",
        `Field "${field}" must be a non-empty string.`,
        400,
      ),
    };
  }
  return { ok: true, value };
}
