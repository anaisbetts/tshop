import { INSTALL_FAILURE_REASONS } from "./types";
import type {
  AlertSeverity,
  AlertStatus,
  AppStatus,
  AssetKind,
  CategoryId,
  DownloadIntent,
  InstallFailureReason,
  JsonObject,
  Localized,
  RehostMode,
  ReleaseState,
  SourceType,
} from "./types";

export const APK_SINGLE_SHOT_MAX_BYTES = 50 * 1024 * 1024;
export const APK_MULTIPART_CHUNK_BYTES = 25 * 1024 * 1024;

export const DEFAULT_NORMAL_APK_BASE_URL = "/apk";
export const DEFAULT_DEGRADE_APK_BASE_URL = "https://cdn.tshop.local";
export const DEFAULT_STORE_STATS_URL = "/stats";

export const DUMP_FORMAT_VERSION = 1 as const;

export const DUMP_CATALOG_TABLES = [
  "categories",
  "apps",
  "app_certs",
  "capability_tags",
  "releases",
  "release_variants",
  "app_assets",
  "client_releases",
  "store_settings",
] as const;

export const DUMP_ANALYTICS_TABLES = [
  "completions",
  "install_failures",
] as const;

export const CRASH_REPORT_PATH = "/api/crash-reports";
export const CRASH_REPORT_MAX_BODY_BYTES = 512 * 1024;
export const CRASH_REPORT_MAX_SUMMARY_CHARS = 512;
export const CRASH_REPORT_MAX_MESSAGE_CHARS = 8 * 1024;
export const CRASH_REPORT_MAX_STACK_CHARS = 64 * 1024;
export const CRASH_REPORT_MAX_LOGCAT_CHARS = 200 * 1024;
export const CRASH_REPORT_RETENTION_DAYS = 30;

export const APP_SUGGESTION_PATH = "/api/app-suggestions";
export const APP_SUGGESTION_MAX_BODY_BYTES = 16 * 1024;
export const APP_SUGGESTION_MAX_NAME_CHARS = 120;
export const APP_SUGGESTION_MAX_URL_CHARS = 500;
export const APP_SUGGESTION_MAX_DESCRIPTION_CHARS = 2000;

export const ADMIN_PATHS = {
  AUTH_CLI: "/auth/cli",
  AUTH_EXCHANGE: "/api/auth/exchange",
  AUTH_WHOAMI: "/api/auth/whoami",
  AUTH_LOGOUT: "/api/auth/logout",

  APPS: "/api/admin/apps",
  APPS_SEARCH_TAGS: "/api/admin/apps/search-tags",
  APPS_GITHUB_STARS: "/api/admin/apps/github-stars",
  app: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}`,
  appStatus: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/status`,

  appCerts: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/certs`,
  revokeAppCert: (packageName: string, certId: number): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/certs/${certId}/revoke`,

  appReleases: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/releases`,
  appRelease: (packageName: string, releaseId: number): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/releases/${releaseId}`,
  promoteAppRelease: (packageName: string, releaseId: number): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/releases/${releaseId}/promote`,
  rejectAppRelease: (packageName: string, releaseId: number): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/releases/${releaseId}/reject`,
  rollbackApp: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/rollback`,
  QUARANTINED_RELEASES: "/api/admin/releases/quarantined",

  uploadApkSingle: (sha256: string): string =>
    `/api/admin/uploads/apk/${encodeURIComponent(sha256)}`,
  UPLOAD_APK_INIT: "/api/admin/uploads/apk/init",
  uploadApkPart: (sha256: string, partNumber: number): string =>
    `/api/admin/uploads/apk/${encodeURIComponent(sha256)}/parts/${partNumber}`,
  uploadApkComplete: (sha256: string): string =>
    `/api/admin/uploads/apk/${encodeURIComponent(sha256)}/complete`,

  appAssets: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/assets`,
  reorderAppAssets: (packageName: string): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/assets/reorder`,
  appAsset: (packageName: string, assetId: number): string =>
    `/api/admin/apps/${encodeURIComponent(packageName)}/assets/${assetId}`,
  UPLOAD_ASSET: "/api/admin/uploads/asset",
  assetArt: (filename: string): string =>
    `/api/admin/assets/art/${encodeURIComponent(filename)}`,

  CATEGORIES: "/api/admin/categories",
  category: (id: string): string =>
    `/api/admin/categories/${encodeURIComponent(id)}`,

  CAPABILITY_TAGS: "/api/admin/capability-tags",
  capabilityTag: (tag: string): string =>
    `/api/admin/capability-tags/${encodeURIComponent(tag)}`,

  CLIENT_RELEASES: "/api/admin/client-releases",
  setCurrentClientRelease: (versionCode: number): string =>
    `/api/admin/client-releases/${versionCode}/set-current`,

  OVERVIEW: "/api/admin/overview",
  TOKENS: "/api/admin/tokens",
  token: (tokenId: string): string =>
    `/api/admin/tokens/${encodeURIComponent(tokenId)}`,

  SETTINGS_DEGRADE: "/api/admin/settings/degrade",
  GC: "/api/admin/gc",
  PUBLISH_HISTORY: "/api/admin/publish-history",
  AUDIT_LOG: "/api/admin/audit-log",
  ALERTS: "/api/admin/alerts",
  alert: (id: number): string => `/api/admin/alerts/${id}`,
  CRASH_REPORTS: "/api/admin/crash-reports",
  crashReport: (id: number): string => `/api/admin/crash-reports/${id}`,

  PUBLISH_BUNDLE: "/api/admin/publish/bundle",
  PUBLISH_VERIFY_APKS: "/api/admin/publish/verify-apks",
  PUBLISH_R2_ARTIFACTS: "/api/admin/publish/r2-artifacts",
  publishBackup: (date: string): string =>
    `/api/admin/publish/backup/${encodeURIComponent(date)}`,
  PUBLISH_RECEIPT: "/api/admin/publish/receipt",

  DUMP: "/api/admin/dump",
  dumpApk: (sha256: string): string =>
    `/api/admin/dump/apk/${encodeURIComponent(sha256)}`,
  DUMP_ASSET: "/api/admin/dump/asset",
  RESTORE_CHECK_BLOBS: "/api/admin/restore/check-blobs",
  RESTORE: "/api/admin/restore",
} as const;

const INSTALL_FAILURE_REASON_SET: ReadonlySet<string> = new Set(
  INSTALL_FAILURE_REASONS,
);
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const PACKAGE_NAME_PATTERN =
  /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CATEGORY_ID_MAX_LENGTH = 64;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ART_FILENAME_PATTERN = /^[a-f0-9]{64}\.(webp|png|jpg|jpeg)$/;
const RAW_ASSET_KEY_PATTERN = /^raw\/[A-Za-z0-9._/-]{1,200}$/;
const GITHUB_REPO_SLUG_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_RESERVED_OWNERS = new Set([
  "about",
  "account",
  "collections",
  "enterprise",
  "events",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "security",
  "settings",
  "signup",
  "sponsors",
  "topics",
  "trending",
]);
const LOOPBACK_CALLBACK_PATH = "/callback";
export const MANUAL_AUTH_MODE = "manual";
export const MANUAL_AUTH_REDIRECT_URI = "urn:ietf:wg:oauth:2.0:oob";

export type AdminErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "bad_request"
  | "conflict"
  | "method_not_allowed"
  | "reason_required"
  | "validation_failed"
  | "invariant_failed"
  | "internal_error"
  | "not_implemented";

export interface AdminApiErrorBody {
  error: AdminErrorCode;
  message: string;
  details?: JsonObject;
}

export type AuthKind =
  | "cf_access"
  | "cli_token"
  | "job_token"
  | "ci_client_release"
  | "catalog_sync"
  | "dev";

export interface AuthExchangeRequest {
  code: string;
  state: string;
}

export interface AuthExchangeResponse {
  token: string;
  tokenId: string;
  actor: string;
  expiresAt: string;
}

export interface AuthWhoamiResponse {
  actor: string;
  authKind: AuthKind;
  expiresAt: string | null;
  jobId?: string;
}

export interface AuthLogoutResponse {
  ok: true;
  revokedTokenId: string | null;
}

export interface AdminApp {
  packageName: string;
  slug: string;
  status: AppStatus;
  rehostMode: RehostMode;
  landingReason: Localized | null;
  landingUrl: string | null;
  name: Localized;
  summary: Localized;
  description: Localized<Array<string>>;
  compatNotes: Localized<Array<string>> | null;
  publisher: string;
  homepageUrl: string;
  primaryCategory: CategoryId;
  searchTags: Array<string>;
  capabilities: Array<string>;
  backdropColors: [string] | [string, string];
  backdropAngle: number;
  iconScale: number;
  seedRank: number;
  editorialPin: number | null;
  githubStars: number | null;
  githubStarsUpdatedAt: string | null;
  sourceType: SourceType;
  sourceConfig: JsonObject;
  licenseSpdx: string;
  licenseNotes: string | null;
  approvedReleaseId: number | null;
  previousReleaseId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAppCert {
  id: number;
  packageName: string;
  sha256Fingerprint: string;
  label: string;
  active: boolean;
  addedReason: string;
  addedBy: string;
  createdAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
}

export interface AdminReleaseVariant {
  id: number;
  releaseId: number;
  sha256: string;
  sizeBytes: number;
  abis: Array<string>;
  minSdk: number;
  targetSdk: number;
  label: Localized | null;
  note: Localized | null;
  upstreamUrl: string;
  r2Key: string;
  r2Present: boolean;
  r2GcAfter: string | null;
}

export interface AdminRelease {
  id: number;
  packageName: string;
  versionCode: number | null;
  versionName: string;
  releasedAt: string;
  changelog: Localized<Array<string>> | null;
  state: ReleaseState;
  variantsAreUserChoice: boolean;
  validationReport: JsonObject;
  quarantineReasons: Array<string> | null;
  promotedBy: string | null;
  supersededAt: string | null;
  createdAt: string;
}

export interface AdminReleaseWithVariants extends AdminRelease {
  variants: Array<AdminReleaseVariant>;
}

export interface AdminAppAsset {
  id: number;
  packageName: string;
  kind: AssetKind;
  sortOrder: number;
  rawR2Key: string;
  webpSha256: string;
  thumbWebpSha256: string | null;
  width: number;
  height: number;
  sourceUrl: string;
  rightsBasis: string;
  createdAt: string;
}

export interface AdminCategory {
  id: CategoryId;
  name: Localized;
  description: Localized | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCapabilityTag {
  tag: string;
  label: Localized;
  minClientVersionCode: number;
  createdAt: string;
}

export interface AdminClientRelease {
  id: number;
  versionCode: number;
  versionName: string;
  releasedAt: string;
  changelog: Localized<Array<string>>;
  sha256: string;
  sizeBytes: number;
  minSdk: number;
  upstreamUrl: string;
  r2Key: string;
  isCurrent: boolean;
  minSupportedVersionCode: number;
}

export type DegradeMode = "normal" | "degrade";

export interface StoreRuntimeSettings {
  mode: DegradeMode;
  normalApkBaseUrl: string;
  degradeApkBaseUrl: string;
  statsUrl: string;
  pagesProject: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface PublishHistoryRecord {
  id: number;
  generatedAt: string;
  schemaVersion: number;
  minClientVersionCode: number;
  keyId: string;
  catalogSha256: string;
  pagesDeploymentId: string | null;
  apkBaseUrl: string;
  entryCount: number;
  trigger: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  diff: JsonObject;
  createdAt: string;
}

export interface OpsAlertRecord {
  id: number;
  severity: AlertSeverity;
  kind: string;
  packageName: string | null;
  summary: string;
  details: JsonObject;
  status: AlertStatus;
  emailedAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ListAppsQuery {
  status?: AppStatus;
  category?: CategoryId;
  rehostMode?: RehostMode;
  needsAttention?: boolean;
  includeSummary?: boolean;
}

export interface AdminAppSummary {
  approvedRelease: {
    id: number;
    versionCode: number | null;
    versionName: string;
    releasedAt: string;
  } | null;
  quarantinedCount: number;
  iconWebpSha256: string | null;
}

export interface ListAppsResponse {
  apps: Array<AdminApp>;
  summaries?: Record<string, AdminAppSummary>;
}

export interface GetAppResponse {
  app: AdminApp;
  certs: Array<AdminAppCert>;
  releases: Array<AdminReleaseWithVariants>;
  assets: Array<AdminAppAsset>;
}

export interface CreateAppRequest {
  packageName: string;
  slug: string;
  rehostMode: RehostMode;
  landingReason?: Localized | null;
  landingUrl?: string | null;
  name: Localized;
  summary: Localized;
  description: Localized<Array<string>>;
  compatNotes?: Localized<Array<string>> | null;
  publisher: string;
  homepageUrl: string;
  primaryCategory: CategoryId;
  searchTags?: Array<string>;
  capabilities?: Array<string>;
  backdropColors: [string] | [string, string];
  backdropAngle?: number;
  iconScale?: number;
  seedRank: number;
  editorialPin?: number | null;
  githubStars?: number | null;
  sourceType?: SourceType;
  sourceConfig?: JsonObject;
  licenseSpdx: string;
  licenseNotes?: string | null;
}

export interface UpdateAppRequest extends Partial<
  Omit<CreateAppRequest, "packageName">
> {
  /** Incrementally merge alias keywords into existing searchTags (mutually exclusive with searchTags). */
  addSearchTags?: Array<string>;
  /** Incrementally remove alias keywords from existing searchTags (mutually exclusive with searchTags). */
  removeSearchTags?: Array<string>;
  reason?: string;
}

export type SearchTagUpdateMode = "merge" | "replace";

export type BulkSearchTagsStatus = "updated" | "unchanged" | "not_found";

export interface BulkSearchTagsItem {
  /** Android packageName or catalog slug. */
  app: string;
  /** Alias keywords to add (in merge mode) or set (in replace mode). */
  searchTags?: Array<string>;
  /** Alias keywords to remove (only allowed in merge mode). */
  removeSearchTags?: Array<string>;
}

export interface BulkUpdateSearchTagsRequest {
  mode?: SearchTagUpdateMode;
  dryRun?: boolean;
  reason?: string;
  items: Array<BulkSearchTagsItem>;
}

export interface BulkSearchTagsResultItem {
  input: string;
  packageName: string | null;
  slug: string | null;
  status: BulkSearchTagsStatus;
  before: Array<string>;
  after: Array<string>;
  added: Array<string>;
  removed: Array<string>;
}

export interface SearchTagDiff {
  added: Array<string>;
  removed: Array<string>;
  changed: boolean;
}

export interface BulkUpdateSearchTagsResponse {
  dryRun: boolean;
  mode: SearchTagUpdateMode;
  updatedCount: number;
  unchangedCount: number;
  notFoundCount: number;
  results: Array<BulkSearchTagsResultItem>;
}

export type BulkGitHubStarsStatus = "updated" | "unchanged" | "not_found";

export interface BulkGitHubStarsItem {
  /** Android packageName or catalog slug. */
  app: string;
  /** Non-negative GitHub star count, or null to clear. */
  githubStars: number | null;
}

export interface BulkUpdateGitHubStarsRequest {
  dryRun?: boolean;
  reason?: string;
  items: Array<BulkGitHubStarsItem>;
}

export interface BulkGitHubStarsResultItem {
  input: string;
  packageName: string | null;
  slug: string | null;
  status: BulkGitHubStarsStatus;
  before: number | null;
  after: number | null;
}

export interface BulkUpdateGitHubStarsResponse {
  dryRun: boolean;
  updatedCount: number;
  unchangedCount: number;
  notFoundCount: number;
  results: Array<BulkGitHubStarsResultItem>;
}

export interface ResolvedAppGitHubRepo {
  repo: string;
  origin: "sourceConfig" | "homepageUrl";
}

export interface UpdateAppStatusRequest {
  status: AppStatus;
  reason?: string;
  immediateGc?: boolean;
}

export interface DeleteAppRequest {
  reason: string;
}

export interface MutateAppResponse {
  app: AdminApp;
}

export interface DeleteAppResponse {
  deleted: true;
  packageName: string;
}

export interface ListCertsResponse {
  certs: Array<AdminAppCert>;
}

export interface AddCertRequest {
  sha256Fingerprint: string;
  label: string;
  reason: string;
}

export interface AddCertResponse {
  cert: AdminAppCert;
}

export interface RevokeCertRequest {
  reason: string;
}

export interface RevokeCertResponse {
  cert: AdminAppCert;
}

export interface ListReleasesResponse {
  releases: Array<AdminReleaseWithVariants>;
}

export interface CreateReleaseVariantInput {
  sha256: string;
  sizeBytes: number;
  abis: Array<string>;
  minSdk: number;
  targetSdk: number;
  label?: Localized | null;
  note?: Localized | null;
  upstreamUrl: string;
}

export interface CreateReleaseRequest {
  versionCode: number | null;
  versionName: string;
  releasedAt: string;
  changelog?: Localized<Array<string>> | null;
  variantsAreUserChoice?: boolean;
  validationReport?: JsonObject;
  quarantineReasons?: Array<string> | null;
  state?: ReleaseState;
  promote?: boolean;
  overrideQuarantine?: boolean;
  reason?: string;
  allowAddCert?: AddCertRequest;
  variants: Array<CreateReleaseVariantInput>;
}

export interface CreateReleaseResponse {
  release: AdminReleaseWithVariants;
  promoted: boolean;
  addedCert?: AdminAppCert;
}

export interface PromoteReleaseRequest {
  overrideQuarantine?: boolean;
  reason?: string;
}

export interface PromoteReleaseResponse {
  release: AdminReleaseWithVariants;
  previousReleaseId: number | null;
}

export interface RejectReleaseRequest {
  reason: string;
}

export interface RejectReleaseResponse {
  release: AdminReleaseWithVariants;
}

export interface QuarantinedReleaseAppSummary {
  packageName: string;
  slug: string;
  name: Localized;
  primaryCategory: CategoryId;
  status: AppStatus;
  rehostMode: RehostMode;
  backdropColors: [string] | [string, string];
  backdropAngle: number;
  iconScale: number;
  iconWebpSha256: string | null;
}

export interface QuarantinedReleaseItem {
  release: AdminReleaseWithVariants;
  app: QuarantinedReleaseAppSummary;
}

export interface ListQuarantinedReleasesResponse {
  releases: Array<QuarantinedReleaseItem>;
}

export interface RollbackAppRequest {
  reason: string;
}

export interface RollbackAppResponse {
  app: AdminApp;
  activeReleaseId: number;
  rolledBackReleaseId: number;
}

export interface DeleteReleaseResponse {
  deleted: true;
  releaseId: number;
}

export interface ApkUploadSingleResponse {
  sha256: string;
  r2Key: string;
  sizeBytes: number;
  alreadyExisted: boolean;
}

export interface ApkUploadInitRequest {
  sha256: string;
  sizeBytes: number;
}

export interface ApkUploadInitResponse {
  uploadId: string;
  key: string;
  sha256: string;
  alreadyExisted: boolean;
}

export interface ApkUploadPartResponse {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface ApkUploadCompletedPart {
  partNumber: number;
  etag: string;
}

export interface ApkUploadCompleteRequest {
  uploadId: string;
  sizeBytes: number;
  parts: Array<ApkUploadCompletedPart>;
}

export interface ApkUploadCompleteResponse {
  sha256: string;
  r2Key: string;
  sizeBytes: number;
}

export interface ListAssetsResponse {
  assets: Array<AdminAppAsset>;
}

export interface UploadAssetResponse {
  key: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
}

export interface CreateAssetRequest {
  kind: AssetKind;
  sortOrder?: number;
  rawR2Key: string;
  webpSha256: string;
  thumbWebpSha256?: string | null;
  width: number;
  height: number;
  sourceUrl: string;
  rightsBasis: string;
}

export interface CreateAssetResponse {
  asset: AdminAppAsset;
}

export interface DeleteAssetResponse {
  deleted: true;
  assetId: number;
}

export interface AssetMetadataUpdateInput {
  assetId: number;
  sourceUrl?: string;
  rightsBasis?: string;
}

export interface ReorderAppAssetsRequest {
  assetIds?: Array<number>;
  updates?: Array<AssetMetadataUpdateInput>;
}

export interface ReorderAppAssetsResponse {
  assets: Array<AdminAppAsset>;
}

export interface ListCategoriesResponse {
  categories: Array<AdminCategory>;
}

export interface GetCategoryResponse {
  category: AdminCategory;
}

export interface CreateCategoryRequest {
  id: CategoryId;
  name: Localized;
  description?: Localized | null;
  sortOrder?: number;
}

export interface UpdateCategoryRequest {
  name?: Localized;
  description?: Localized | null;
  sortOrder?: number;
  reason?: string;
}

export interface MutateCategoryResponse {
  category: AdminCategory;
}

export interface DeleteCategoryResponse {
  deleted: true;
  id: CategoryId;
}

export interface ListCapabilityTagsResponse {
  capabilityTags: Array<AdminCapabilityTag>;
}

export interface CreateCapabilityTagRequest {
  tag: string;
  label: Localized;
  minClientVersionCode: number;
}

export interface CreateCapabilityTagResponse {
  capabilityTag: AdminCapabilityTag;
}

export interface UpdateCapabilityTagRequest {
  label?: Localized;
  minClientVersionCode?: number;
  reason?: string;
}

export interface UpdateCapabilityTagResponse {
  capabilityTag: AdminCapabilityTag;
}

export interface DeleteCapabilityTagResponse {
  deleted: true;
  tag: string;
}

export interface ListClientReleasesResponse {
  clientReleases: Array<AdminClientRelease>;
}

export interface CreateClientReleaseRequest {
  versionCode: number;
  versionName: string;
  releasedAt: string;
  changelog: Localized<Array<string>>;
  sha256: string;
  sizeBytes: number;
  minSdk: number;
  upstreamUrl: string;
  minSupportedVersionCode: number;
  setCurrent?: boolean;
}

export interface CreateClientReleaseResponse {
  clientRelease: AdminClientRelease;
}

export interface SetCurrentClientReleaseResponse {
  clientRelease: AdminClientRelease;
}

export interface GetDegradeSettingsResponse {
  settings: StoreRuntimeSettings;
  activeApkBaseUrl: string;
}

export interface UpdateDegradeSettingsRequest {
  mode?: DegradeMode;
  normalApkBaseUrl?: string;
  degradeApkBaseUrl?: string;
  statsUrl?: string;
  pagesProject?: string | null;
  reason: string;
}

export interface UpdateDegradeSettingsResponse {
  settings: StoreRuntimeSettings;
  activeApkBaseUrl: string;
}

export interface RunGcRequest {
  dryRun?: boolean;
}

export interface GcCandidate {
  variantId: number;
  releaseId: number;
  packageName: string;
  sha256: string;
  r2Key: string;
  r2GcAfter: string;
}

export interface GcPrunedRelease {
  releaseId: number;
  packageName: string;
  versionCode: number | null;
  versionName: string;
  state: ReleaseState;
}

export interface GcClientReleaseCandidate {
  id: number;
  versionCode: number;
  versionName: string;
  sha256: string;
  r2Key: string;
  releasedAt: string;
}

export interface GcPrunedCrashReport {
  id: number;
  crashKind: CrashKind;
  errorSummary: string;
  createdAt: string;
}

export interface RunGcResponse {
  dryRun: boolean;
  deletedCount: number;
  candidates: Array<GcCandidate>;
  orphanedApkKeys?: Array<string>;
  prunedReleases?: Array<GcPrunedRelease>;
  prunedClientReleases?: Array<GcClientReleaseCandidate>;
  prunedCatalogKeys?: Array<string>;
  prunedBackupKeys?: Array<string>;
  orphanedAssetKeys?: Array<string>;
  prunedCrashReportsCount?: number;
  prunedCrashReports?: Array<GcPrunedCrashReport>;
}

export interface ListPublishHistoryQuery {
  limit?: number;
  cursor?: number;
}

export interface ListPublishHistoryResponse {
  history: Array<PublishHistoryRecord>;
  nextCursor?: number | null;
}

export interface ListAuditLogQuery {
  packageName?: string;
  action?: string;
  actor?: string;
  limit?: number;
  cursor?: number;
}

export interface ListAuditLogResponse {
  entries: Array<AuditLogRecord>;
  nextCursor?: number | null;
}

export interface ListAlertsQuery {
  status?: AlertStatus;
  severity?: AlertSeverity;
  limit?: number;
  cursor?: number;
}

export interface ListAlertsResponse {
  alerts: Array<OpsAlertRecord>;
  nextCursor?: number | null;
}

export interface UpdateAlertRequest {
  status: AlertStatus;
}

export interface UpdateAlertResponse {
  alert: OpsAlertRecord;
}

export interface AdminOverviewResponse {
  apps: {
    total: number;
    published: number;
    draft: number;
    delisted: number;
  };
  quarantinedReleasesCount: number;
  openAlerts: {
    total: number;
    critical: number;
    warning: number;
    info: number;
  };
  latestPublish: PublishHistoryRecord | null;
  latestMutationAt: string | null;
  hasUnpublishedChanges: boolean;
  crashReportsCount?: number;
}

export type CrashKind = "flutter" | "dart" | "android" | "unknown";

export type LogcatSource = "pservice_root" | "app_logcat" | "talker" | "none";

export interface SubmitCrashReportRequest {
  crashKind?: CrashKind;
  errorSummary?: string;
  errorMessage: string;
  stackTrace?: string | null;
  logcat?: string | null;
  logcatSource?: LogcatSource;
  appVersionName?: string | null;
  appVersionCode?: number | null;
  appPackageName?: string | null;
  channel?: string | null;
  platform?: string;
  androidSdkInt?: number | null;
  deviceManufacturer?: string | null;
  deviceModel?: string | null;
  deviceBoard?: string | null;
  supportedAbis?: Array<string>;
  hasPServiceBridge?: boolean;
  occurredAt?: string;
}

export interface SubmitCrashReportResponse {
  id: number;
  createdAt: string;
}

export type AppSuggestionEmailStatus = "sent" | "skipped" | "failed";

export interface SubmitAppSuggestionRequest {
  appName: string;
  homepageUrl: string;
  whatsCool: string;
  website?: string;
}

export interface SubmitAppSuggestionResponse {
  id: number;
  createdAt: string;
}

export interface CrashReportSummary {
  id: number;
  crashKind: CrashKind;
  errorSummary: string;
  errorMessage: string;
  hasStackTrace: boolean;
  hasLogcat: boolean;
  logcatBytes: number;
  logcatSource: LogcatSource;
  appVersionName: string | null;
  appVersionCode: number | null;
  appPackageName: string | null;
  channel: string | null;
  platform: string;
  androidSdkInt: number | null;
  deviceManufacturer: string | null;
  deviceModel: string | null;
  deviceBoard: string | null;
  supportedAbis: Array<string>;
  hasPServiceBridge: boolean;
  occurredAt: string;
  createdAt: string;
}

export interface CrashReportRecord extends CrashReportSummary {
  stackTrace: string | null;
  logcat: string | null;
}

export interface ListCrashReportsQuery {
  crashKind?: CrashKind;
  channel?: string;
  appVersionCode?: number;
  search?: string;
  since?: string;
  until?: string;
  limit?: number;
  cursor?: number;
}

export interface ListCrashReportsResponse {
  crashReports: Array<CrashReportSummary>;
  totalCount: number;
  nextCursor?: number | null;
}

export interface GetCrashReportResponse {
  crashReport: CrashReportRecord;
}

export interface DeleteCrashReportResponse {
  deleted: true;
  id: number;
}

export type CliTokenStatus = "active" | "expired" | "revoked";

export interface AdminCliToken {
  id: string;
  actor: string;
  label: string | null;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: CliTokenStatus;
}

export interface ListTokensQuery {
  includeRevoked?: boolean;
}

export interface ListTokensResponse {
  tokens: Array<AdminCliToken>;
}

export interface RevokeTokenResponse {
  revoked: true;
  tokenId: string;
}

export interface PublishAppRow {
  package_name: string;
  slug: string;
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
  github_stars?: number | null;
  approved_release_id: number | null;
  created_at: string;
}

export interface PublishCertRow {
  package_name: string;
  sha256_fingerprint: string;
}

export interface PublishCategoryRow {
  id: CategoryId;
  name_i18n: string;
  description_i18n: string | null;
  sort_order: number;
}

export interface PublishCapabilityTagRow {
  tag: string;
  label_i18n: string;
  min_client_version_code: number;
}

export interface PublishReleaseRow {
  id: number;
  package_name: string;
  version_code: number | null;
  version_name: string;
  released_at: string;
  changelog_i18n: string | null;
  state: string;
  variants_are_user_choice: number;
}

export interface PublishVariantRow {
  release_id: number;
  sha256: string;
  size_bytes: number;
  abis: string;
  min_sdk: number;
  target_sdk: number;
  label_i18n: string | null;
  note_i18n: string | null;
  upstream_url: string;
}

export interface PublishAssetRow {
  package_name: string;
  kind: AssetKind;
  sort_order: number;
  webp_sha256: string;
  thumb_webp_sha256: string | null;
  width: number;
  height: number;
}

export interface PublishClientReleaseRow {
  version_code: number;
  version_name: string;
  released_at: string;
  changelog_i18n: string;
  sha256: string;
  size_bytes: number;
  min_sdk: number;
  upstream_url: string;
  min_supported_version_code: number;
}

export interface PublishCompletionRow {
  sha256: string;
  utc_day: string;
  intent: DownloadIntent;
  n: number;
}

export interface PublishInstallFailureRow {
  package_name: string;
  sha256: string;
  utc_day: string;
  intent: DownloadIntent;
  reason: InstallFailureReason;
  android_release: string;
  sdk_int: number;
  build_info: string;
  n: number;
}

export interface PublishBackupSnapshot {
  exportedAt: string;
  catalogTables: Record<string, Array<JsonObject>>;
  analyticsTables: Record<string, Array<JsonObject>>;
}

export interface PublishBundleRequest {
  includeBackup?: boolean;
}

export interface PublishBundle {
  fetchedAt: string;
  settings: StoreRuntimeSettings;
  activeApkBaseUrl: string;
  previousPublish: PublishHistoryRecord | null;
  apps: Array<PublishAppRow>;
  categories: Array<PublishCategoryRow>;
  certs: Array<PublishCertRow>;
  capabilityTags: Array<PublishCapabilityTagRow>;
  releases: Array<PublishReleaseRow>;
  variants: Array<PublishVariantRow>;
  assets: Array<PublishAssetRow>;
  currentClientRelease: PublishClientReleaseRow | null;
  completions: Array<PublishCompletionRow>;
  installFailures: Array<PublishInstallFailureRow>;
  artFiles: Array<string>;
  backup?: PublishBackupSnapshot;
}

export interface VerifyApkSpec {
  sha256: string;
  expectedSizeBytes: number;
}

export interface VerifyApksRequest {
  apks: Array<VerifyApkSpec>;
}

export interface VerifyApkResult {
  sha256: string;
  exists: boolean;
  sizeBytes: number | null;
  expectedSizeBytes: number;
  sizeMatches: boolean;
}

export interface VerifyApksResponse {
  results: Array<VerifyApkResult>;
  allValid: boolean;
}

export interface UploadR2ArtifactsRequest {
  catalogSha256: string;
  catalogJson: string;
  pointerJson: string;
  statsJson: string;
  statsHtml: string;
}

export interface UploadR2ArtifactsResponse {
  ok: true;
  uploadedKeys: Array<string>;
}

export interface UploadBackupRequest {
  date: string;
  catalogJson: string;
  analyticsJson: string;
  catalogSql?: string;
  analyticsSql?: string;
}

export interface UploadBackupResponse {
  ok: true;
  uploadedKeys: Array<string>;
}

export interface PublishAnomalyAlertInput {
  packageName: string;
  utcDay: string;
  rawDemand: number;
  clampedDemand: number;
  ceiling: number;
  trailingMedian: number;
  rawInstalls: number;
  rawUpdates: number;
}

export interface PublishReceiptRequest {
  generatedAt: string;
  schemaVersion: 1;
  minClientVersionCode: number;
  keyId: string;
  catalogSha256: string;
  pagesDeploymentId: string | null;
  apkBaseUrl: string;
  entryCount: number;
  trigger: string;
  anomalies?: Array<PublishAnomalyAlertInput>;
  jobId?: string;
}

export interface PublishReceiptResponse {
  publishHistory: PublishHistoryRecord;
  alertsCreated: number;
  jobUpdated: boolean;
}

export type DumpCatalogTableName = (typeof DUMP_CATALOG_TABLES)[number];
export type DumpAnalyticsTableName = (typeof DUMP_ANALYTICS_TABLES)[number];
export type DumpBlobKind = "apk" | "art" | "raw";

export interface DumpBlobEntry {
  kind: DumpBlobKind;
  r2Key: string;
  localPath: string;
  sha256: string | null;
  sizeBytes: number | null;
  exists: boolean;
  contentType: string | null;
}

export interface CatalogDumpResponse {
  formatVersion: 1;
  dumpedAt: string;
  catalogTables: Record<DumpCatalogTableName, Array<JsonObject>>;
  analyticsTables: Record<DumpAnalyticsTableName, Array<JsonObject>>;
  blobs: Array<DumpBlobEntry>;
}

export interface CatalogDumpManifest {
  formatVersion: 1;
  dumpedAt: string;
  sourceUrl: string;
  tableCounts: Record<string, number>;
  blobs: Array<DumpBlobEntry>;
}

export interface RestoreBlobCheckSpec {
  kind: DumpBlobKind;
  r2Key: string;
  expectedSizeBytes: number;
}

export interface RestoreCheckBlobsRequest {
  blobs: Array<RestoreBlobCheckSpec>;
}

export interface RestoreBlobCheckResult {
  kind: DumpBlobKind;
  r2Key: string;
  exists: boolean;
  sizeBytes: number | null;
  expectedSizeBytes: number;
  sizeMatches: boolean;
}

export interface RestoreCheckBlobsResponse {
  results: Array<RestoreBlobCheckResult>;
  missingCount: number;
}

export interface CatalogRestoreRequest {
  formatVersion: 1;
  force?: boolean;
  includeSettings?: boolean;
  catalogOnly?: boolean;
  reason?: string;
  catalogTables: Partial<Record<DumpCatalogTableName, Array<JsonObject>>>;
  analyticsTables?: Partial<Record<DumpAnalyticsTableName, Array<JsonObject>>>;
}

export interface CatalogRestoreResponse {
  ok: true;
  restoredAt: string;
  replacedExisting: boolean;
  settingsRestored: boolean;
  catalogOnly: boolean;
  tableCounts: Record<string, number>;
  currentClientSynced: boolean;
}

export function dumpBlobLocalPath(kind: DumpBlobKind, r2Key: string): string {
  switch (kind) {
    case "apk":
      return `blobs/apks/${r2Key}`;
    case "art": {
      const filename = r2Key.startsWith("public/art/")
        ? r2Key.slice("public/art/".length)
        : r2Key;
      return `blobs/art/${filename}`;
    }
    case "raw": {
      const suffix = r2Key.startsWith("raw/")
        ? r2Key.slice("raw/".length)
        : r2Key;
      return `blobs/raw/${suffix}`;
    }
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unsupported dump blob kind: ${String(exhaustive)}`);
    }
  }
}

export function isValidDumpBlobKey(kind: DumpBlobKind, r2Key: string): boolean {
  if (r2Key.includes("..") || r2Key.startsWith("/") || r2Key.includes("\\")) {
    return false;
  }
  switch (kind) {
    case "apk":
      return r2Key.endsWith(".apk") && isValidSha256(r2Key.slice(0, -4));
    case "art":
      return (
        r2Key.startsWith("public/art/") &&
        isValidArtFilename(r2Key.slice("public/art/".length))
      );
    case "raw":
      return RAW_ASSET_KEY_PATTERN.test(r2Key);
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unsupported dump blob kind: ${String(exhaustive)}`);
    }
  }
}

export function isValidInstallFailureReason(
  value: string,
): value is InstallFailureReason {
  return INSTALL_FAILURE_REASON_SET.has(value);
}

export function isValidSha256(value: string): boolean {
  return SHA256_HEX_PATTERN.test(value);
}

export function isValidPackageName(value: string): boolean {
  return PACKAGE_NAME_PATTERN.test(value);
}

export function isValidSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

export function isValidCategoryId(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= CATEGORY_ID_MAX_LENGTH &&
    SLUG_PATTERN.test(value)
  );
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed);
}

export function isValidArtFilename(filename: string): boolean {
  return ART_FILENAME_PATTERN.test(filename);
}

export function isValidAssetUploadKey(key: string): boolean {
  if (key.includes("..")) {
    return false;
  }
  if (key.startsWith("public/art/")) {
    return ART_FILENAME_PATTERN.test(key.slice("public/art/".length));
  }
  return RAW_ASSET_KEY_PATTERN.test(key);
}

export function isValidLoopbackRedirectUri(rawUri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUri);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") {
    return false;
  }
  if (parsed.hostname !== "127.0.0.1") {
    return false;
  }
  if (parsed.pathname !== LOOPBACK_CALLBACK_PATH) {
    return false;
  }
  const port = Number.parseInt(parsed.port, 10);
  return Number.isInteger(port) && port >= 1 && port <= 65_535;
}

export function normalizeLocalizedString(input: string | Localized): Localized {
  if (typeof input === "string") {
    return { en: input };
  }
  return input;
}

export function normalizeLocalizedStringArray(
  input: Array<string> | Localized<Array<string>>,
): Localized<Array<string>> {
  if (Array.isArray(input)) {
    return { en: input };
  }
  return input;
}

export function normalizeSearchTags(
  tags: ReadonlyArray<string>,
): Array<string> {
  const result: Array<string> = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const normalized = raw.trim().replaceAll(/\s+/g, " ");
    if (normalized.length === 0) {
      continue;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

export function mergeSearchTags(
  existing: ReadonlyArray<string>,
  changes: {
    add?: ReadonlyArray<string>;
    remove?: ReadonlyArray<string>;
  },
): Array<string> {
  const removeSet = new Set(
    normalizeSearchTags(changes.remove ?? []).map((tag) => tag.toLowerCase()),
  );
  const base = normalizeSearchTags(existing).filter(
    (tag) => !removeSet.has(tag.toLowerCase()),
  );
  if (!changes.add || changes.add.length === 0) {
    return base;
  }
  return normalizeSearchTags([...base, ...changes.add]);
}

export function diffSearchTags(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): SearchTagDiff {
  const beforeKeys = new Set(before.map((tag) => tag.toLowerCase()));
  const afterKeys = new Set(after.map((tag) => tag.toLowerCase()));
  const added = after.filter((tag) => !beforeKeys.has(tag.toLowerCase()));
  const removed = before.filter((tag) => !afterKeys.has(tag.toLowerCase()));
  const changed =
    before.length !== after.length ||
    before.some((tag, idx) => tag !== after[idx]);
  return { added, removed, changed };
}

export function parseGitHubRepo(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Direct "owner/repo" slug.
  if (!trimmed.includes("://")) {
    const cleaned = trimmed.replaceAll(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
    if (!GITHUB_REPO_SLUG_PATTERN.test(cleaned)) {
      return null;
    }
    const [owner] = cleaned.split("/");
    if (!owner || GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) {
      return null;
    }
    return cleaned;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    return null;
  }

  const segments = parsed.pathname
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length < 2) {
    return null;
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, "");
  if (GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) {
    return null;
  }

  const candidate = `${owner}/${repo}`;
  return GITHUB_REPO_SLUG_PATTERN.test(candidate) ? candidate : null;
}

export function resolveAppGitHubRepo(app: {
  sourceType: SourceType;
  sourceConfig: JsonObject;
  homepageUrl: string;
}): ResolvedAppGitHubRepo | null {
  const configuredRepo = app.sourceConfig.repo;
  if (typeof configuredRepo === "string") {
    const parsed = parseGitHubRepo(configuredRepo);
    if (parsed !== null) {
      return { repo: parsed, origin: "sourceConfig" };
    }
  }

  const fromHomepage = parseGitHubRepo(app.homepageUrl);
  if (fromHomepage !== null) {
    return { repo: fromHomepage, origin: "homepageUrl" };
  }

  return null;
}

export function isAdminErrorBody(value: unknown): value is AdminApiErrorBody {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "error" in value &&
    typeof value.error === "string" &&
    "message" in value &&
    typeof value.message === "string"
  );
}
