import type {
  AdminApp,
  AdminAppAsset,
  AdminAppCert,
  AdminCapabilityTag,
  AdminCategory,
  AdminClientRelease,
  AdminRelease,
  AdminReleaseVariant,
  AdminReleaseWithVariants,
  AlertSeverity,
  AlertStatus,
  AppStatus,
  AssetKind,
  AuditLogRecord,
  CategoryId,
  CrashKind,
  CrashReportRecord,
  CrashReportSummary,
  DegradeMode,
  JsonObject,
  JsonValue,
  Localized,
  LogcatSource,
  OpsAlertRecord,
  PublishHistoryRecord,
  RehostMode,
  ReleaseState,
  SourceType,
  StoreRuntimeSettings,
} from "@tshop/shared";
import {
  DEFAULT_DEGRADE_APK_BASE_URL,
  DEFAULT_NORMAL_APK_BASE_URL,
  DEFAULT_STORE_STATS_URL,
} from "@tshop/shared";
import {
  isJsonObjectValue,
  isJsonValue,
  isPlainObject,
  queryAll,
  queryOne,
} from "./http";

export const STORE_RUNTIME_SETTINGS_KEY = "runtime";

const SELECT_APP_BY_PACKAGE_SQL = `SELECT *
FROM apps
WHERE package_name = ?
LIMIT 1`;

const SELECT_CATEGORY_BY_ID_SQL = `SELECT *
FROM categories
WHERE id = ?
LIMIT 1`;

const SELECT_STORE_SETTINGS_SQL = `SELECT value_json, updated_by, updated_at
FROM store_settings
WHERE key = ?
LIMIT 1`;

const SELECT_RELEASES_FOR_APP_SQL = `SELECT *
FROM releases
WHERE package_name = ?
ORDER BY
  CASE WHEN version_code IS NULL THEN 1 ELSE 0 END ASC,
  version_code DESC,
  released_at DESC,
  id DESC`;

const SELECT_VARIANTS_BY_RELEASE_SQL = `SELECT *
FROM release_variants
WHERE release_id = ?
ORDER BY id ASC`;

const SELECT_VARIANTS_FOR_APP_SQL = `SELECT rv.*
FROM release_variants rv
JOIN releases r ON r.id = rv.release_id
WHERE r.package_name = ?
ORDER BY rv.id ASC`;

export interface AppDbRow {
  package_name: string;
  slug: string;
  status: AppStatus;
  rehost_mode: RehostMode;
  landing_reason_i18n: string | null;
  landing_url: string | null;
  name_i18n: string;
  summary_i18n: string;
  description_i18n: string;
  compat_notes_i18n: string | null;
  publisher: string;
  homepage_url: string;
  primary_category: CategoryId;
  search_tags: string;
  capabilities: string;
  backdrop_colors: string;
  backdrop_angle: number;
  icon_scale: number;
  seed_rank: number;
  editorial_pin: number | null;
  github_stars: number | null;
  github_stars_updated_at: string | null;
  source_type: SourceType;
  source_config: string;
  license_spdx: string;
  license_notes: string | null;
  approved_release_id: number | null;
  previous_release_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface AppCertDbRow {
  id: number;
  package_name: string;
  sha256_fingerprint: string;
  label: string;
  active: number;
  added_reason: string;
  added_by: string;
  created_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
}

export interface ReleaseDbRow {
  id: number;
  package_name: string;
  version_code: number | null;
  version_name: string;
  released_at: string;
  changelog_i18n: string | null;
  state: ReleaseState;
  variants_are_user_choice: number;
  validation_report: string;
  quarantine_reasons: string | null;
  promoted_by: string | null;
  superseded_at: string | null;
  created_at: string;
}

export interface ReleaseVariantDbRow {
  id: number;
  release_id: number;
  sha256: string;
  size_bytes: number;
  abis: string;
  min_sdk: number;
  target_sdk: number;
  label_i18n: string | null;
  note_i18n: string | null;
  upstream_url: string;
  r2_key: string;
  r2_present: number;
  r2_gc_after: string | null;
}

export interface AppAssetDbRow {
  id: number;
  package_name: string;
  kind: AssetKind;
  sort_order: number;
  raw_r2_key: string;
  webp_sha256: string;
  thumb_webp_sha256: string | null;
  width: number;
  height: number;
  source_url: string;
  rights_basis: string;
  created_at: string;
}

export interface CategoryDbRow {
  id: CategoryId;
  name_i18n: string;
  description_i18n: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface CapabilityTagDbRow {
  tag: string;
  label_i18n: string;
  min_client_version_code: number;
  created_at: string;
}

export interface ClientReleaseDbRow {
  id: number;
  version_code: number;
  version_name: string;
  released_at: string;
  changelog_i18n: string;
  sha256: string;
  size_bytes: number;
  min_sdk: number;
  upstream_url: string;
  r2_key: string;
  is_current: number;
  min_supported_version_code: number;
}

export interface PublishHistoryDbRow {
  id: number;
  generated_at: string;
  schema_version: number;
  min_client_version_code: number;
  key_id: string;
  catalog_sha256: string;
  pages_deployment_id: string | null;
  apk_base_url: string;
  entry_count: number;
  trigger: string;
  created_at: string;
}

export interface AuditLogDbRow {
  id: number;
  actor: string;
  action: string;
  target_type: string;
  target_id: string;
  reason: string | null;
  diff_json: string;
  created_at: string;
}

export interface OpsAlertDbRow {
  id: number;
  severity: AlertSeverity;
  kind: string;
  package_name: string | null;
  summary: string;
  details_json: string;
  status: AlertStatus;
  emailed_at: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface CrashReportSummaryDbRow {
  id: number;
  crash_kind: CrashKind;
  error_summary: string;
  error_message: string;
  has_stack_trace: number;
  has_logcat: number;
  logcat_bytes: number;
  logcat_source: LogcatSource;
  app_version_name: string | null;
  app_version_code: number | null;
  app_package_name: string | null;
  channel: string | null;
  platform: string;
  android_sdk_int: number | null;
  device_manufacturer: string | null;
  device_model: string | null;
  device_board: string | null;
  supported_abis: string;
  has_pservice_bridge: number;
  occurred_at: string;
  created_at: string;
}

export interface CrashReportDbRow {
  id: number;
  crash_kind: CrashKind;
  error_summary: string;
  error_message: string;
  stack_trace: string | null;
  logcat: string | null;
  logcat_source: LogcatSource;
  app_version_name: string | null;
  app_version_code: number | null;
  app_package_name: string | null;
  channel: string | null;
  platform: string;
  android_sdk_int: number | null;
  device_manufacturer: string | null;
  device_model: string | null;
  device_board: string | null;
  supported_abis: string;
  has_pservice_bridge: number;
  occurred_at: string;
  created_at: string;
}

interface StoreSettingsDbRow {
  value_json: string;
  updated_by: string;
  updated_at: string;
}

export async function getAppRow(
  db: D1Database,
  packageName: string,
): Promise<AppDbRow | null> {
  return queryOne<AppDbRow>(db, SELECT_APP_BY_PACKAGE_SQL, [packageName]);
}

export async function getCategoryRow(
  db: D1Database,
  id: CategoryId,
): Promise<CategoryDbRow | null> {
  return queryOne<CategoryDbRow>(db, SELECT_CATEGORY_BY_ID_SQL, [id]);
}

export async function loadReleasesWithVariants(
  db: D1Database,
  packageName: string,
): Promise<Array<AdminReleaseWithVariants>> {
  const [releaseRows, variantRows] = await Promise.all([
    queryAll<ReleaseDbRow>(db, SELECT_RELEASES_FOR_APP_SQL, [packageName]),
    queryAll<ReleaseVariantDbRow>(db, SELECT_VARIANTS_FOR_APP_SQL, [
      packageName,
    ]),
  ]);

  const variantsByRelease = new Map<number, Array<AdminReleaseVariant>>();
  for (const row of variantRows) {
    const mapped = mapReleaseVariantRow(row);
    const list = variantsByRelease.get(row.release_id);
    if (list !== undefined) {
      list.push(mapped);
    } else {
      variantsByRelease.set(row.release_id, [mapped]);
    }
  }

  return releaseRows.map((row) => ({
    ...mapReleaseRow(row),
    variants: variantsByRelease.get(row.id) ?? [],
  }));
}

export async function loadReleaseWithVariantsById(
  db: D1Database,
  releaseRow: ReleaseDbRow,
): Promise<AdminReleaseWithVariants> {
  const variantRows = await queryAll<ReleaseVariantDbRow>(
    db,
    SELECT_VARIANTS_BY_RELEASE_SQL,
    [releaseRow.id],
  );
  return {
    ...mapReleaseRow(releaseRow),
    variants: variantRows.map(mapReleaseVariantRow),
  };
}

export async function loadStoreRuntimeSettings(
  db: D1Database,
): Promise<StoreRuntimeSettings> {
  const row = await queryOne<StoreSettingsDbRow>(
    db,
    SELECT_STORE_SETTINGS_SQL,
    [STORE_RUNTIME_SETTINGS_KEY],
  );
  const defaults: StoreRuntimeSettings = {
    mode: "normal",
    normalApkBaseUrl: DEFAULT_NORMAL_APK_BASE_URL,
    degradeApkBaseUrl: DEFAULT_DEGRADE_APK_BASE_URL,
    statsUrl: DEFAULT_STORE_STATS_URL,
    pagesProject: null,
    updatedBy: null,
    updatedAt: null,
  };

  if (row === null) {
    return defaults;
  }

  const parsed = parseJsonSafe(row.value_json);
  if (!isPlainObject(parsed)) {
    return {
      ...defaults,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    };
  }

  const mode: DegradeMode = parsed.mode === "degrade" ? "degrade" : "normal";
  const normalApkBaseUrl =
    typeof parsed.normalApkBaseUrl === "string" &&
    parsed.normalApkBaseUrl.trim().length > 0
      ? parsed.normalApkBaseUrl
      : defaults.normalApkBaseUrl;
  const degradeApkBaseUrl =
    typeof parsed.degradeApkBaseUrl === "string" &&
    parsed.degradeApkBaseUrl.trim().length > 0
      ? parsed.degradeApkBaseUrl
      : defaults.degradeApkBaseUrl;
  const statsUrl =
    typeof parsed.statsUrl === "string" && parsed.statsUrl.trim().length > 0
      ? parsed.statsUrl
      : defaults.statsUrl;
  const pagesProject =
    typeof parsed.pagesProject === "string" &&
    parsed.pagesProject.trim().length > 0
      ? parsed.pagesProject
      : null;

  return {
    mode,
    normalApkBaseUrl,
    degradeApkBaseUrl,
    statsUrl,
    pagesProject,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function resolveActiveApkBaseUrl(
  settings: StoreRuntimeSettings,
): string {
  switch (settings.mode) {
    case "normal":
      return settings.normalApkBaseUrl;
    case "degrade":
      return settings.degradeApkBaseUrl;
    default:
      return assertNever(settings.mode);
  }
}

export function mapAppRow(row: AppDbRow): AdminApp {
  return {
    packageName: row.package_name,
    slug: row.slug,
    status: row.status,
    rehostMode: row.rehost_mode,
    landingReason:
      row.landing_reason_i18n === null
        ? null
        : parseLocalized(row.landing_reason_i18n),
    landingUrl: row.landing_url,
    name: parseLocalized(row.name_i18n),
    summary: parseLocalized(row.summary_i18n),
    description: parseLocalizedStringArray(row.description_i18n),
    compatNotes:
      row.compat_notes_i18n === null
        ? null
        : parseLocalizedStringArray(row.compat_notes_i18n),
    publisher: row.publisher,
    homepageUrl: row.homepage_url,
    primaryCategory: row.primary_category,
    searchTags: parseStringArray(row.search_tags),
    capabilities: parseStringArray(row.capabilities),
    backdropColors: parseBackdropColors(row.backdrop_colors),
    backdropAngle: Number(row.backdrop_angle),
    iconScale: Number(row.icon_scale),
    seedRank: Number(row.seed_rank),
    editorialPin: row.editorial_pin === null ? null : Number(row.editorial_pin),
    githubStars:
      row.github_stars === null || row.github_stars === undefined
        ? null
        : Number(row.github_stars),
    githubStarsUpdatedAt: row.github_stars_updated_at ?? null,
    sourceType: row.source_type,
    sourceConfig: parseJsonObject(row.source_config),
    licenseSpdx: row.license_spdx,
    licenseNotes: row.license_notes,
    approvedReleaseId:
      row.approved_release_id === null ? null : Number(row.approved_release_id),
    previousReleaseId:
      row.previous_release_id === null ? null : Number(row.previous_release_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapAppCertRow(row: AppCertDbRow): AdminAppCert {
  return {
    id: Number(row.id),
    packageName: row.package_name,
    sha256Fingerprint: row.sha256_fingerprint,
    label: row.label,
    active: Number(row.active) === 1,
    addedReason: row.added_reason,
    addedBy: row.added_by,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    revokedReason: row.revoked_reason,
  };
}

export function mapReleaseRow(row: ReleaseDbRow): AdminRelease {
  return {
    id: Number(row.id),
    packageName: row.package_name,
    versionCode: row.version_code === null ? null : Number(row.version_code),
    versionName: row.version_name,
    releasedAt: row.released_at,
    changelog:
      row.changelog_i18n === null
        ? null
        : parseLocalizedStringArray(row.changelog_i18n),
    state: row.state,
    variantsAreUserChoice: Number(row.variants_are_user_choice) === 1,
    validationReport: parseJsonObject(row.validation_report),
    quarantineReasons:
      row.quarantine_reasons === null
        ? null
        : parseStringArray(row.quarantine_reasons),
    promotedBy: row.promoted_by,
    supersededAt: row.superseded_at,
    createdAt: row.created_at,
  };
}

export function mapReleaseVariantRow(
  row: ReleaseVariantDbRow,
): AdminReleaseVariant {
  return {
    id: Number(row.id),
    releaseId: Number(row.release_id),
    sha256: row.sha256,
    sizeBytes: Number(row.size_bytes),
    abis: parseStringArray(row.abis),
    minSdk: Number(row.min_sdk),
    targetSdk: Number(row.target_sdk),
    label: row.label_i18n === null ? null : parseLocalized(row.label_i18n),
    note: row.note_i18n === null ? null : parseLocalized(row.note_i18n),
    upstreamUrl: row.upstream_url,
    r2Key: row.r2_key,
    r2Present: Number(row.r2_present) === 1,
    r2GcAfter: row.r2_gc_after,
  };
}

export function mapAppAssetRow(row: AppAssetDbRow): AdminAppAsset {
  return {
    id: Number(row.id),
    packageName: row.package_name,
    kind: row.kind,
    sortOrder: Number(row.sort_order),
    rawR2Key: row.raw_r2_key,
    webpSha256: row.webp_sha256,
    thumbWebpSha256: row.thumb_webp_sha256,
    width: Number(row.width),
    height: Number(row.height),
    sourceUrl: row.source_url,
    rightsBasis: row.rights_basis,
    createdAt: row.created_at,
  };
}

export function mapCategoryRow(row: CategoryDbRow): AdminCategory {
  return {
    id: row.id,
    name: parseLocalized(row.name_i18n),
    description:
      row.description_i18n === null
        ? null
        : parseLocalized(row.description_i18n),
    sortOrder: Number(row.sort_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapCapabilityTagRow(
  row: CapabilityTagDbRow,
): AdminCapabilityTag {
  return {
    tag: row.tag,
    label: parseLocalized(row.label_i18n),
    minClientVersionCode: Number(row.min_client_version_code),
    createdAt: row.created_at,
  };
}

export function mapClientReleaseRow(
  row: ClientReleaseDbRow,
): AdminClientRelease {
  return {
    id: Number(row.id),
    versionCode: Number(row.version_code),
    versionName: row.version_name,
    releasedAt: row.released_at,
    changelog: parseLocalizedStringArray(row.changelog_i18n),
    sha256: row.sha256,
    sizeBytes: Number(row.size_bytes),
    minSdk: Number(row.min_sdk),
    upstreamUrl: row.upstream_url,
    r2Key: row.r2_key,
    isCurrent: Number(row.is_current) === 1,
    minSupportedVersionCode: Number(row.min_supported_version_code),
  };
}

export function mapPublishHistoryRow(
  row: PublishHistoryDbRow,
): PublishHistoryRecord {
  return {
    id: Number(row.id),
    generatedAt: row.generated_at,
    schemaVersion: Number(row.schema_version),
    minClientVersionCode: Number(row.min_client_version_code),
    keyId: row.key_id,
    catalogSha256: row.catalog_sha256,
    pagesDeploymentId: row.pages_deployment_id,
    apkBaseUrl: row.apk_base_url,
    entryCount: Number(row.entry_count),
    trigger: row.trigger,
    createdAt: row.created_at,
  };
}

export function mapAuditLogRow(row: AuditLogDbRow): AuditLogRecord {
  return {
    id: Number(row.id),
    actor: row.actor,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    diff: parseJsonObject(row.diff_json),
    createdAt: row.created_at,
  };
}

export function mapOpsAlertRow(row: OpsAlertDbRow): OpsAlertRecord {
  return {
    id: Number(row.id),
    severity: row.severity,
    kind: row.kind,
    packageName: row.package_name,
    summary: row.summary,
    details: parseJsonObject(row.details_json),
    status: row.status,
    emailedAt: row.emailed_at,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

export function mapCrashReportSummaryRow(
  row: CrashReportSummaryDbRow,
): CrashReportSummary {
  return {
    id: Number(row.id),
    crashKind: row.crash_kind,
    errorSummary: row.error_summary,
    errorMessage: row.error_message,
    hasStackTrace: Number(row.has_stack_trace) === 1,
    hasLogcat: Number(row.has_logcat) === 1,
    logcatBytes: Number(row.logcat_bytes),
    logcatSource: row.logcat_source,
    appVersionName: row.app_version_name,
    appVersionCode:
      row.app_version_code === null ? null : Number(row.app_version_code),
    appPackageName: row.app_package_name,
    channel: row.channel,
    platform: row.platform,
    androidSdkInt:
      row.android_sdk_int === null ? null : Number(row.android_sdk_int),
    deviceManufacturer: row.device_manufacturer,
    deviceModel: row.device_model,
    deviceBoard: row.device_board,
    supportedAbis: parseStringArray(row.supported_abis),
    hasPServiceBridge: Number(row.has_pservice_bridge) === 1,
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
  };
}

export function mapCrashReportRow(row: CrashReportDbRow): CrashReportRecord {
  const stackTrace = row.stack_trace;
  const logcat = row.logcat;
  const logcatBytes =
    logcat === null ? 0 : new TextEncoder().encode(logcat).byteLength;
  return {
    id: Number(row.id),
    crashKind: row.crash_kind,
    errorSummary: row.error_summary,
    errorMessage: row.error_message,
    hasStackTrace: stackTrace !== null && stackTrace.length > 0,
    hasLogcat: logcat !== null && logcat.length > 0,
    logcatBytes,
    logcatSource: row.logcat_source,
    appVersionName: row.app_version_name,
    appVersionCode:
      row.app_version_code === null ? null : Number(row.app_version_code),
    appPackageName: row.app_package_name,
    channel: row.channel,
    platform: row.platform,
    androidSdkInt:
      row.android_sdk_int === null ? null : Number(row.android_sdk_int),
    deviceManufacturer: row.device_manufacturer,
    deviceModel: row.device_model,
    deviceBoard: row.device_board,
    supportedAbis: parseStringArray(row.supported_abis),
    hasPServiceBridge: Number(row.has_pservice_bridge) === 1,
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
    stackTrace,
    logcat,
  };
}

function parseJsonSafe(raw: string): JsonValue | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isJsonValue(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseJsonObject(raw: string): JsonObject {
  const parsed = parseJsonSafe(raw);
  return isJsonObjectValue(parsed) ? parsed : {};
}

function parseStringArray(raw: string): Array<string> {
  const parsed = parseJsonSafe(raw);
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed.filter((item): item is string => typeof item === "string");
}

function parseLocalized(raw: string): Localized {
  const parsed = parseJsonSafe(raw);
  if (!isPlainObject(parsed) || typeof parsed.en !== "string") {
    return { en: "" };
  }
  const result: Localized = { en: parsed.en };
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
}

function parseLocalizedStringArray(raw: string): Localized<Array<string>> {
  const parsed = parseJsonSafe(raw);
  if (!isPlainObject(parsed) || !Array.isArray(parsed.en)) {
    return { en: [] };
  }
  const enItems = parsed.en.filter(
    (item): item is string => typeof item === "string",
  );
  const result: Localized<Array<string>> = { en: enItems };
  for (const [key, value] of Object.entries(parsed)) {
    if (Array.isArray(value)) {
      result[key] = value.filter(
        (item): item is string => typeof item === "string",
      );
    }
  }
  return result;
}

function parseBackdropColors(raw: string): [string] | [string, string] {
  const items = parseStringArray(raw);
  if (items.length >= 2) {
    return [items[0], items[1]];
  }
  if (items.length === 1) {
    return [items[0]];
  }
  return ["#1a1a1a"];
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
