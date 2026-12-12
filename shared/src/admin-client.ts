import { ADMIN_PATHS, isAdminErrorBody } from "./admin-api";
import type {
  AddCertRequest,
  AddCertResponse,
  AdminErrorCode,
  AdminOverviewResponse,
  ApkUploadCompleteRequest,
  ApkUploadCompleteResponse,
  ApkUploadInitRequest,
  ApkUploadInitResponse,
  ApkUploadPartResponse,
  ApkUploadSingleResponse,
  AuthExchangeRequest,
  AuthExchangeResponse,
  AuthLogoutResponse,
  AuthWhoamiResponse,
  BulkUpdateGitHubStarsRequest,
  BulkUpdateGitHubStarsResponse,
  BulkUpdateSearchTagsRequest,
  BulkUpdateSearchTagsResponse,
  CatalogDumpResponse,
  CatalogRestoreRequest,
  CatalogRestoreResponse,
  CreateAppRequest,
  CreateAssetRequest,
  CreateAssetResponse,
  CreateCapabilityTagRequest,
  CreateCapabilityTagResponse,
  CreateCategoryRequest,
  CreateClientReleaseRequest,
  CreateClientReleaseResponse,
  CreateReleaseRequest,
  CreateReleaseResponse,
  DeleteAppRequest,
  DeleteAppResponse,
  DeleteAssetResponse,
  DeleteCapabilityTagResponse,
  DeleteCategoryResponse,
  DeleteCrashReportResponse,
  DeleteReleaseResponse,
  GetAppResponse,
  GetCategoryResponse,
  GetCrashReportResponse,
  GetDegradeSettingsResponse,
  ListAlertsQuery,
  ListAlertsResponse,
  ListAppsQuery,
  ListAppsResponse,
  ListAssetsResponse,
  ListAuditLogQuery,
  ListAuditLogResponse,
  ListCapabilityTagsResponse,
  ListCategoriesResponse,
  ListCertsResponse,
  ListClientReleasesResponse,
  ListCrashReportsQuery,
  ListCrashReportsResponse,
  ListPublishHistoryQuery,
  ListPublishHistoryResponse,
  ListQuarantinedReleasesResponse,
  ListReleasesResponse,
  ListTokensQuery,
  ListTokensResponse,
  MutateAppResponse,
  MutateCategoryResponse,
  PromoteReleaseRequest,
  PromoteReleaseResponse,
  PublishBundle,
  PublishBundleRequest,
  PublishReceiptRequest,
  PublishReceiptResponse,
  RejectReleaseRequest,
  RejectReleaseResponse,
  ReorderAppAssetsRequest,
  ReorderAppAssetsResponse,
  RestoreCheckBlobsRequest,
  RestoreCheckBlobsResponse,
  RevokeCertRequest,
  RevokeCertResponse,
  RevokeTokenResponse,
  RollbackAppRequest,
  RollbackAppResponse,
  RunGcRequest,
  RunGcResponse,
  SetCurrentClientReleaseResponse,
  UpdateAlertRequest,
  UpdateAlertResponse,
  UpdateAppRequest,
  UpdateAppStatusRequest,
  UpdateCapabilityTagRequest,
  UpdateCapabilityTagResponse,
  UpdateCategoryRequest,
  UpdateDegradeSettingsRequest,
  UpdateDegradeSettingsResponse,
  UploadAssetResponse,
  UploadBackupRequest,
  UploadBackupResponse,
  UploadR2ArtifactsRequest,
  UploadR2ArtifactsResponse,
  VerifyApksRequest,
  VerifyApksResponse,
} from "./admin-api";
import type { JsonObject } from "./types";

const USER_AGENT = "tshop-cli/0.1.0";

export type AdminRequestCredentials = "omit" | "same-origin" | "include";

export interface AdminClientOptions {
  baseUrl: string;
  token?: string | null;
  credentials?: AdminRequestCredentials;
  extraHeaders?: Record<string, string>;
  fetchFn?: typeof fetch;
}

type ResponseGuard<T> = (value: unknown) => value is T;

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: AdminErrorCode | "http_error";
  readonly details?: JsonObject;

  constructor(
    status: number,
    code: AdminErrorCode | "http_error",
    message: string,
    details?: JsonObject,
  ) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class AdminClient {
  readonly baseUrl: string;
  private readonly token: string | null;
  private readonly credentials: AdminRequestCredentials | undefined;
  private readonly extraHeaders: Record<string, string> | undefined;
  private readonly fetchFn: typeof fetch;

  constructor(options: AdminClientOptions) {
    this.baseUrl =
      options.baseUrl === "" ? "" : normalizeAdminBaseUrl(options.baseUrl);
    this.token = options.token ?? null;
    this.credentials = options.credentials;
    this.extraHeaders = options.extraHeaders;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  exchangeAuthCode(body: AuthExchangeRequest): Promise<AuthExchangeResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.AUTH_EXCHANGE,
      isAuthExchangeResponse,
      body,
    );
  }

  whoami(): Promise<AuthWhoamiResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.AUTH_WHOAMI,
      isAuthWhoamiResponse,
    );
  }

  logout(): Promise<AuthLogoutResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.AUTH_LOGOUT,
      isAuthLogoutResponse,
    );
  }

  getOverview(): Promise<AdminOverviewResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.OVERVIEW,
      isAdminOverviewResponse,
    );
  }

  listApps(query: ListAppsQuery = {}): Promise<ListAppsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.APPS,
      isListAppsResponse,
      undefined,
      {
        status: query.status,
        category: query.category,
        rehostMode: query.rehostMode,
        needsAttention: query.needsAttention ? "1" : undefined,
        includeSummary: query.includeSummary ? "1" : undefined,
      },
    );
  }

  getApp(packageName: string): Promise<GetAppResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.app(packageName),
      isGetAppResponse,
    );
  }

  createApp(body: CreateAppRequest): Promise<MutateAppResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.APPS,
      isMutateAppResponse,
      body,
    );
  }

  updateApp(
    packageName: string,
    body: UpdateAppRequest,
  ): Promise<MutateAppResponse> {
    return this.requestJson(
      "PATCH",
      ADMIN_PATHS.app(packageName),
      isMutateAppResponse,
      body,
    );
  }

  bulkUpdateSearchTags(
    body: BulkUpdateSearchTagsRequest,
  ): Promise<BulkUpdateSearchTagsResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.APPS_SEARCH_TAGS,
      isBulkUpdateSearchTagsResponse,
      body,
    );
  }

  bulkUpdateGitHubStars(
    body: BulkUpdateGitHubStarsRequest,
  ): Promise<BulkUpdateGitHubStarsResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.APPS_GITHUB_STARS,
      isBulkUpdateGitHubStarsResponse,
      body,
    );
  }

  updateAppStatus(
    packageName: string,
    body: UpdateAppStatusRequest,
  ): Promise<MutateAppResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.appStatus(packageName),
      isMutateAppResponse,
      body,
    );
  }

  deleteApp(
    packageName: string,
    body: DeleteAppRequest,
  ): Promise<DeleteAppResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.app(packageName),
      isDeleteAppResponse,
      body,
    );
  }

  listCerts(packageName: string): Promise<ListCertsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.appCerts(packageName),
      isListCertsResponse,
    );
  }

  addCert(packageName: string, body: AddCertRequest): Promise<AddCertResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.appCerts(packageName),
      isAddCertResponse,
      body,
    );
  }

  revokeCert(
    packageName: string,
    certId: number,
    body: RevokeCertRequest,
  ): Promise<RevokeCertResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.revokeAppCert(packageName, certId),
      isRevokeCertResponse,
      body,
    );
  }

  listReleases(packageName: string): Promise<ListReleasesResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.appReleases(packageName),
      isListReleasesResponse,
    );
  }

  listQuarantinedReleases(): Promise<ListQuarantinedReleasesResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.QUARANTINED_RELEASES,
      isListQuarantinedReleasesResponse,
    );
  }

  createRelease(
    packageName: string,
    body: CreateReleaseRequest,
  ): Promise<CreateReleaseResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.appReleases(packageName),
      isCreateReleaseResponse,
      body,
    );
  }

  promoteRelease(
    packageName: string,
    releaseId: number,
    body: PromoteReleaseRequest = {},
  ): Promise<PromoteReleaseResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.promoteAppRelease(packageName, releaseId),
      isPromoteReleaseResponse,
      body,
    );
  }

  rejectRelease(
    packageName: string,
    releaseId: number,
    body: RejectReleaseRequest,
  ): Promise<RejectReleaseResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.rejectAppRelease(packageName, releaseId),
      isRejectReleaseResponse,
      body,
    );
  }

  rollbackApp(
    packageName: string,
    body: RollbackAppRequest,
  ): Promise<RollbackAppResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.rollbackApp(packageName),
      isRollbackAppResponse,
      body,
    );
  }

  deleteRelease(
    packageName: string,
    releaseId: number,
  ): Promise<DeleteReleaseResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.appRelease(packageName, releaseId),
      isDeleteReleaseResponse,
    );
  }

  uploadApkSingle(
    sha256: string,
    bytes: Uint8Array,
  ): Promise<ApkUploadSingleResponse> {
    return this.requestBinary(
      "PUT",
      ADMIN_PATHS.uploadApkSingle(sha256),
      bytes,
      "application/vnd.android.package-archive",
      isApkUploadSingleResponse,
    );
  }

  initApkMultipart(body: ApkUploadInitRequest): Promise<ApkUploadInitResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.UPLOAD_APK_INIT,
      isApkUploadInitResponse,
      body,
    );
  }

  uploadApkPart(
    sha256: string,
    partNumber: number,
    uploadId: string,
    chunk: Uint8Array,
  ): Promise<ApkUploadPartResponse> {
    return this.requestBinary(
      "PUT",
      ADMIN_PATHS.uploadApkPart(sha256, partNumber),
      chunk,
      "application/octet-stream",
      isApkUploadPartResponse,
      { uploadId },
    );
  }

  completeApkMultipart(
    sha256: string,
    body: ApkUploadCompleteRequest,
  ): Promise<ApkUploadCompleteResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.uploadApkComplete(sha256),
      isApkUploadCompleteResponse,
      body,
    );
  }

  listAssets(packageName: string): Promise<ListAssetsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.appAssets(packageName),
      isListAssetsResponse,
    );
  }

  uploadAssetBytes(
    key: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<UploadAssetResponse> {
    return this.requestBinary(
      "PUT",
      ADMIN_PATHS.UPLOAD_ASSET,
      bytes,
      contentType,
      isUploadAssetResponse,
      { key },
    );
  }

  createAsset(
    packageName: string,
    body: CreateAssetRequest,
  ): Promise<CreateAssetResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.appAssets(packageName),
      isCreateAssetResponse,
      body,
    );
  }

  reorderAssets(
    packageName: string,
    body: ReorderAppAssetsRequest,
  ): Promise<ReorderAppAssetsResponse> {
    return this.requestJson(
      "PATCH",
      ADMIN_PATHS.reorderAppAssets(packageName),
      isReorderAppAssetsResponse,
      body,
    );
  }

  deleteAsset(
    packageName: string,
    assetId: number,
  ): Promise<DeleteAssetResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.appAsset(packageName, assetId),
      isDeleteAssetResponse,
    );
  }

  downloadArtFile(filename: string): Promise<Uint8Array> {
    return this.requestBytes(
      "GET",
      `/art/${encodeURIComponent(filename)}`,
      undefined,
      false,
    );
  }

  downloadArtResponse(filename: string): Promise<Response> {
    return this.requestStream(
      "GET",
      `/art/${encodeURIComponent(filename)}`,
      undefined,
      false,
    );
  }

  listCategories(): Promise<ListCategoriesResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.CATEGORIES,
      isListCategoriesResponse,
    );
  }

  getCategory(id: string): Promise<GetCategoryResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.category(id),
      isGetCategoryResponse,
    );
  }

  createCategory(body: CreateCategoryRequest): Promise<MutateCategoryResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.CATEGORIES,
      isMutateCategoryResponse,
      body,
    );
  }

  updateCategory(
    id: string,
    body: UpdateCategoryRequest,
  ): Promise<MutateCategoryResponse> {
    return this.requestJson(
      "PATCH",
      ADMIN_PATHS.category(id),
      isMutateCategoryResponse,
      body,
    );
  }

  deleteCategory(id: string): Promise<DeleteCategoryResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.category(id),
      isDeleteCategoryResponse,
    );
  }

  listCapabilityTags(): Promise<ListCapabilityTagsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.CAPABILITY_TAGS,
      isListCapabilityTagsResponse,
    );
  }

  createCapabilityTag(
    body: CreateCapabilityTagRequest,
  ): Promise<CreateCapabilityTagResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.CAPABILITY_TAGS,
      isCreateCapabilityTagResponse,
      body,
    );
  }

  updateCapabilityTag(
    tag: string,
    body: UpdateCapabilityTagRequest,
  ): Promise<UpdateCapabilityTagResponse> {
    return this.requestJson(
      "PATCH",
      ADMIN_PATHS.capabilityTag(tag),
      isUpdateCapabilityTagResponse,
      body,
    );
  }

  deleteCapabilityTag(tag: string): Promise<DeleteCapabilityTagResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.capabilityTag(tag),
      isDeleteCapabilityTagResponse,
    );
  }

  listClientReleases(): Promise<ListClientReleasesResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.CLIENT_RELEASES,
      isListClientReleasesResponse,
    );
  }

  createClientRelease(
    body: CreateClientReleaseRequest,
  ): Promise<CreateClientReleaseResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.CLIENT_RELEASES,
      isCreateClientReleaseResponse,
      body,
    );
  }

  setCurrentClientRelease(
    versionCode: number,
  ): Promise<SetCurrentClientReleaseResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.setCurrentClientRelease(versionCode),
      isSetCurrentClientReleaseResponse,
    );
  }

  getDegradeSettings(): Promise<GetDegradeSettingsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.SETTINGS_DEGRADE,
      isDegradeSettingsResponse,
    );
  }

  updateDegradeSettings(
    body: UpdateDegradeSettingsRequest,
  ): Promise<UpdateDegradeSettingsResponse> {
    return this.requestJson(
      "PUT",
      ADMIN_PATHS.SETTINGS_DEGRADE,
      isDegradeSettingsResponse,
      body,
    );
  }

  runGc(body: RunGcRequest = {}): Promise<RunGcResponse> {
    return this.requestJson("POST", ADMIN_PATHS.GC, isRunGcResponse, body);
  }

  listPublishHistory(
    query: ListPublishHistoryQuery = {},
  ): Promise<ListPublishHistoryResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.PUBLISH_HISTORY,
      isListPublishHistoryResponse,
      undefined,
      {
        limit: query.limit !== undefined ? String(query.limit) : undefined,
        cursor: query.cursor !== undefined ? String(query.cursor) : undefined,
      },
    );
  }

  listAuditLog(query: ListAuditLogQuery = {}): Promise<ListAuditLogResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.AUDIT_LOG,
      isListAuditLogResponse,
      undefined,
      {
        packageName: query.packageName,
        action: query.action,
        actor: query.actor,
        limit: query.limit !== undefined ? String(query.limit) : undefined,
        cursor: query.cursor !== undefined ? String(query.cursor) : undefined,
      },
    );
  }

  listAlerts(query: ListAlertsQuery = {}): Promise<ListAlertsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.ALERTS,
      isListAlertsResponse,
      undefined,
      {
        status: query.status,
        severity: query.severity,
        limit: query.limit !== undefined ? String(query.limit) : undefined,
        cursor: query.cursor !== undefined ? String(query.cursor) : undefined,
      },
    );
  }

  updateAlert(
    id: number,
    body: UpdateAlertRequest,
  ): Promise<UpdateAlertResponse> {
    return this.requestJson(
      "PATCH",
      ADMIN_PATHS.alert(id),
      isUpdateAlertResponse,
      body,
    );
  }

  listCrashReports(
    query: ListCrashReportsQuery = {},
  ): Promise<ListCrashReportsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.CRASH_REPORTS,
      isListCrashReportsResponse,
      undefined,
      {
        crashKind: query.crashKind,
        channel: query.channel,
        appVersionCode:
          query.appVersionCode !== undefined
            ? String(query.appVersionCode)
            : undefined,
        search: query.search,
        since: query.since,
        until: query.until,
        limit: query.limit !== undefined ? String(query.limit) : undefined,
        cursor: query.cursor !== undefined ? String(query.cursor) : undefined,
      },
    );
  }

  getCrashReport(id: number): Promise<GetCrashReportResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.crashReport(id),
      isGetCrashReportResponse,
    );
  }

  deleteCrashReport(id: number): Promise<DeleteCrashReportResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.crashReport(id),
      isDeleteCrashReportResponse,
    );
  }

  listTokens(query: ListTokensQuery = {}): Promise<ListTokensResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.TOKENS,
      isListTokensResponse,
      undefined,
      {
        includeRevoked: query.includeRevoked ? "1" : undefined,
      },
    );
  }

  revokeToken(tokenId: string): Promise<RevokeTokenResponse> {
    return this.requestJson(
      "DELETE",
      ADMIN_PATHS.token(tokenId),
      isRevokeTokenResponse,
    );
  }

  fetchPublishBundle(body: PublishBundleRequest = {}): Promise<PublishBundle> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.PUBLISH_BUNDLE,
      isPublishBundle,
      body,
    );
  }

  verifyPublishApks(body: VerifyApksRequest): Promise<VerifyApksResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.PUBLISH_VERIFY_APKS,
      isVerifyApksResponse,
      body,
    );
  }

  uploadPublishR2Artifacts(
    body: UploadR2ArtifactsRequest,
  ): Promise<UploadR2ArtifactsResponse> {
    return this.requestJson(
      "PUT",
      ADMIN_PATHS.PUBLISH_R2_ARTIFACTS,
      isUploadR2ArtifactsResponse,
      body,
    );
  }

  uploadPublishBackup(
    date: string,
    body: UploadBackupRequest,
  ): Promise<UploadBackupResponse> {
    return this.requestJson(
      "PUT",
      ADMIN_PATHS.publishBackup(date),
      isUploadBackupResponse,
      body,
    );
  }

  postPublishReceipt(
    body: PublishReceiptRequest,
  ): Promise<PublishReceiptResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.PUBLISH_RECEIPT,
      isPublishReceiptResponse,
      body,
    );
  }

  fetchCatalogDump(): Promise<CatalogDumpResponse> {
    return this.requestJson("GET", ADMIN_PATHS.DUMP, isCatalogDumpResponse);
  }

  downloadDumpApkResponse(sha256: string): Promise<Response> {
    return this.requestStream("GET", ADMIN_PATHS.dumpApk(sha256));
  }

  downloadDumpAssetResponse(key: string): Promise<Response> {
    return this.requestStream("GET", ADMIN_PATHS.DUMP_ASSET, { key });
  }

  checkRestoreBlobs(
    body: RestoreCheckBlobsRequest,
  ): Promise<RestoreCheckBlobsResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.RESTORE_CHECK_BLOBS,
      isRestoreCheckBlobsResponse,
      body,
    );
  }

  restoreCatalog(body: CatalogRestoreRequest): Promise<CatalogRestoreResponse> {
    return this.requestJson(
      "POST",
      ADMIN_PATHS.RESTORE,
      isCatalogRestoreResponse,
      body,
    );
  }

  private async requestJson<T>(
    method: string,
    path: string,
    guard: ResponseGuard<T>,
    body?: unknown,
    query?: Record<string, string | undefined>,
  ): Promise<T> {
    const headers = this.buildHeaders();
    headers.set("Accept", "application/json");
    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      serializedBody = JSON.stringify(body);
    }

    const response = await this.fetchFn(this.buildUrl(path, query), {
      method,
      headers,
      body: serializedBody,
      credentials: this.credentials,
    });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    const parsed: unknown = await response.json();
    if (!guard(parsed)) {
      throw new Error(`Unexpected JSON response shape from ${method} ${path}.`);
    }
    return parsed;
  }

  private async requestBinary<T>(
    method: string,
    path: string,
    bytes: Uint8Array,
    contentType: string,
    guard: ResponseGuard<T>,
    query?: Record<string, string | undefined>,
  ): Promise<T> {
    const headers = this.buildHeaders();
    headers.set("Accept", "application/json");
    headers.set("Content-Type", contentType);
    const bodyBlob = new Blob([new Uint8Array(bytes)], { type: contentType });

    const response = await this.fetchFn(this.buildUrl(path, query), {
      method,
      headers,
      body: bodyBlob,
      credentials: this.credentials,
    });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    const parsed: unknown = await response.json();
    if (!guard(parsed)) {
      throw new Error(`Unexpected JSON response shape from ${method} ${path}.`);
    }
    return parsed;
  }

  private async requestBytes(
    method: string,
    path: string,
    query?: Record<string, string | undefined>,
    includeAuth = true,
  ): Promise<Uint8Array> {
    const response = await this.requestStream(method, path, query, includeAuth);
    return new Uint8Array(await response.arrayBuffer());
  }

  private async requestStream(
    method: string,
    path: string,
    query?: Record<string, string | undefined>,
    includeAuth = true,
  ): Promise<Response> {
    const headers = this.buildHeaders(includeAuth);
    const response = await this.fetchFn(this.buildUrl(path, query), {
      method,
      headers,
      credentials: includeAuth ? this.credentials : "omit",
    });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    return response;
  }

  private buildHeaders(includeAuth = true): Headers {
    const headers = new Headers();
    headers.set("User-Agent", USER_AGENT);
    if (includeAuth && this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    if (this.extraHeaders) {
      for (const [key, value] of Object.entries(this.extraHeaders)) {
        headers.set(key, value);
      }
    }
    return headers;
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | undefined>,
  ): string {
    const queryEntries = query
      ? Object.entries(query).filter(
          (entry): entry is [string, string] =>
            entry[1] !== undefined && entry[1].length > 0,
        )
      : [];

    if (this.baseUrl === "") {
      if (queryEntries.length === 0) {
        return path;
      }
      const params = new URLSearchParams(queryEntries);
      return `${path}?${params.toString()}`;
    }

    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of queryEntries) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }
}

export { AdminClient as AdminApiClient };

export function normalizeAdminBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    throw new Error(`Invalid admin URL "${rawUrl}".`, { cause: error });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Admin URL must use http:// or https://, got "${rawUrl}".`);
  }
  return trimmed.replace(/\/+$/, "");
}

async function parseErrorResponse(response: Response): Promise<AdminApiError> {
  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    if (isAdminErrorBody(parsed)) {
      return new AdminApiError(
        response.status,
        parsed.error,
        parsed.message,
        parsed.details,
      );
    }
  } catch {
    // Non-JSON error response; fall back to HTTP status text.
  }

  const fallback =
    text.trim().length > 0
      ? text.trim()
      : response.statusText || `HTTP ${response.status}`;
  return new AdminApiError(response.status, "http_error", fallback);
}

function isPlainRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAuthExchangeResponse(value: unknown): value is AuthExchangeResponse {
  return (
    isPlainRecord(value) &&
    typeof value.token === "string" &&
    typeof value.tokenId === "string" &&
    typeof value.actor === "string" &&
    typeof value.expiresAt === "string"
  );
}

function isAuthWhoamiResponse(value: unknown): value is AuthWhoamiResponse {
  return (
    isPlainRecord(value) &&
    typeof value.actor === "string" &&
    typeof value.authKind === "string" &&
    (typeof value.expiresAt === "string" || value.expiresAt === null)
  );
}

function isAuthLogoutResponse(value: unknown): value is AuthLogoutResponse {
  return (
    isPlainRecord(value) &&
    value.ok === true &&
    (typeof value.revokedTokenId === "string" || value.revokedTokenId === null)
  );
}

function isAdminOverviewResponse(
  value: unknown,
): value is AdminOverviewResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.apps) &&
    typeof value.quarantinedReleasesCount === "number" &&
    isPlainRecord(value.openAlerts) &&
    typeof value.hasUnpublishedChanges === "boolean"
  );
}

function isListAppsResponse(value: unknown): value is ListAppsResponse {
  return isPlainRecord(value) && Array.isArray(value.apps);
}

function isGetAppResponse(value: unknown): value is GetAppResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.app) &&
    Array.isArray(value.certs) &&
    Array.isArray(value.releases) &&
    Array.isArray(value.assets)
  );
}

function isMutateAppResponse(value: unknown): value is MutateAppResponse {
  return isPlainRecord(value) && isPlainRecord(value.app);
}

function isBulkUpdateSearchTagsResponse(
  value: unknown,
): value is BulkUpdateSearchTagsResponse {
  return (
    isPlainRecord(value) &&
    typeof value.dryRun === "boolean" &&
    (value.mode === "merge" || value.mode === "replace") &&
    typeof value.updatedCount === "number" &&
    typeof value.unchangedCount === "number" &&
    typeof value.notFoundCount === "number" &&
    Array.isArray(value.results)
  );
}

function isBulkUpdateGitHubStarsResponse(
  value: unknown,
): value is BulkUpdateGitHubStarsResponse {
  return (
    isPlainRecord(value) &&
    typeof value.dryRun === "boolean" &&
    typeof value.updatedCount === "number" &&
    typeof value.unchangedCount === "number" &&
    typeof value.notFoundCount === "number" &&
    Array.isArray(value.results)
  );
}

function isDeleteAppResponse(value: unknown): value is DeleteAppResponse {
  return (
    isPlainRecord(value) &&
    value.deleted === true &&
    typeof value.packageName === "string"
  );
}

function isListCertsResponse(value: unknown): value is ListCertsResponse {
  return isPlainRecord(value) && Array.isArray(value.certs);
}

function isAddCertResponse(value: unknown): value is AddCertResponse {
  return isPlainRecord(value) && isPlainRecord(value.cert);
}

function isRevokeCertResponse(value: unknown): value is RevokeCertResponse {
  return isPlainRecord(value) && isPlainRecord(value.cert);
}

function isListReleasesResponse(value: unknown): value is ListReleasesResponse {
  return isPlainRecord(value) && Array.isArray(value.releases);
}

function isListQuarantinedReleasesResponse(
  value: unknown,
): value is ListQuarantinedReleasesResponse {
  return isPlainRecord(value) && Array.isArray(value.releases);
}

function isCreateReleaseResponse(
  value: unknown,
): value is CreateReleaseResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.release) &&
    typeof value.promoted === "boolean"
  );
}

function isPromoteReleaseResponse(
  value: unknown,
): value is PromoteReleaseResponse {
  return isPlainRecord(value) && isPlainRecord(value.release);
}

function isRejectReleaseResponse(
  value: unknown,
): value is RejectReleaseResponse {
  return isPlainRecord(value) && isPlainRecord(value.release);
}

function isRollbackAppResponse(value: unknown): value is RollbackAppResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.app) &&
    typeof value.activeReleaseId === "number" &&
    typeof value.rolledBackReleaseId === "number"
  );
}

function isDeleteReleaseResponse(
  value: unknown,
): value is DeleteReleaseResponse {
  return (
    isPlainRecord(value) &&
    value.deleted === true &&
    typeof value.releaseId === "number"
  );
}

function isApkUploadSingleResponse(
  value: unknown,
): value is ApkUploadSingleResponse {
  return (
    isPlainRecord(value) &&
    typeof value.sha256 === "string" &&
    typeof value.r2Key === "string" &&
    typeof value.sizeBytes === "number" &&
    typeof value.alreadyExisted === "boolean"
  );
}

function isApkUploadInitResponse(
  value: unknown,
): value is ApkUploadInitResponse {
  return (
    isPlainRecord(value) &&
    typeof value.uploadId === "string" &&
    typeof value.key === "string" &&
    typeof value.sha256 === "string" &&
    typeof value.alreadyExisted === "boolean"
  );
}

function isApkUploadPartResponse(
  value: unknown,
): value is ApkUploadPartResponse {
  return (
    isPlainRecord(value) &&
    typeof value.partNumber === "number" &&
    typeof value.etag === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isApkUploadCompleteResponse(
  value: unknown,
): value is ApkUploadCompleteResponse {
  return (
    isPlainRecord(value) &&
    typeof value.sha256 === "string" &&
    typeof value.r2Key === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isListAssetsResponse(value: unknown): value is ListAssetsResponse {
  return isPlainRecord(value) && Array.isArray(value.assets);
}

function isUploadAssetResponse(value: unknown): value is UploadAssetResponse {
  return (
    isPlainRecord(value) &&
    typeof value.key === "string" &&
    typeof value.sha256 === "string" &&
    typeof value.sizeBytes === "number" &&
    typeof value.contentType === "string"
  );
}

function isCreateAssetResponse(value: unknown): value is CreateAssetResponse {
  return isPlainRecord(value) && isPlainRecord(value.asset);
}

function isReorderAppAssetsResponse(
  value: unknown,
): value is ReorderAppAssetsResponse {
  return isPlainRecord(value) && Array.isArray(value.assets);
}

function isDeleteAssetResponse(value: unknown): value is DeleteAssetResponse {
  return (
    isPlainRecord(value) &&
    value.deleted === true &&
    typeof value.assetId === "number"
  );
}

function isListCategoriesResponse(
  value: unknown,
): value is ListCategoriesResponse {
  return isPlainRecord(value) && Array.isArray(value.categories);
}

function isGetCategoryResponse(value: unknown): value is GetCategoryResponse {
  return isPlainRecord(value) && isPlainRecord(value.category);
}

function isMutateCategoryResponse(
  value: unknown,
): value is MutateCategoryResponse {
  return isPlainRecord(value) && isPlainRecord(value.category);
}

function isDeleteCategoryResponse(
  value: unknown,
): value is DeleteCategoryResponse {
  return (
    isPlainRecord(value) &&
    value.deleted === true &&
    typeof value.id === "string"
  );
}

function isListCapabilityTagsResponse(
  value: unknown,
): value is ListCapabilityTagsResponse {
  return isPlainRecord(value) && Array.isArray(value.capabilityTags);
}

function isCreateCapabilityTagResponse(
  value: unknown,
): value is CreateCapabilityTagResponse {
  return isPlainRecord(value) && isPlainRecord(value.capabilityTag);
}

function isUpdateCapabilityTagResponse(
  value: unknown,
): value is UpdateCapabilityTagResponse {
  return isPlainRecord(value) && isPlainRecord(value.capabilityTag);
}

function isDeleteCapabilityTagResponse(
  value: unknown,
): value is DeleteCapabilityTagResponse {
  return (
    isPlainRecord(value) &&
    value.deleted === true &&
    typeof value.tag === "string"
  );
}

function isListClientReleasesResponse(
  value: unknown,
): value is ListClientReleasesResponse {
  return isPlainRecord(value) && Array.isArray(value.clientReleases);
}

function isCreateClientReleaseResponse(
  value: unknown,
): value is CreateClientReleaseResponse {
  return isPlainRecord(value) && isPlainRecord(value.clientRelease);
}

function isSetCurrentClientReleaseResponse(
  value: unknown,
): value is SetCurrentClientReleaseResponse {
  return isPlainRecord(value) && isPlainRecord(value.clientRelease);
}

function isDegradeSettingsResponse(
  value: unknown,
): value is GetDegradeSettingsResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.settings) &&
    typeof value.activeApkBaseUrl === "string"
  );
}

function isRunGcResponse(value: unknown): value is RunGcResponse {
  return (
    isPlainRecord(value) &&
    typeof value.dryRun === "boolean" &&
    typeof value.deletedCount === "number" &&
    Array.isArray(value.candidates) &&
    (value.orphanedApkKeys === undefined ||
      Array.isArray(value.orphanedApkKeys)) &&
    (value.prunedReleases === undefined ||
      Array.isArray(value.prunedReleases)) &&
    (value.prunedClientReleases === undefined ||
      Array.isArray(value.prunedClientReleases)) &&
    (value.prunedCatalogKeys === undefined ||
      Array.isArray(value.prunedCatalogKeys)) &&
    (value.prunedBackupKeys === undefined ||
      Array.isArray(value.prunedBackupKeys)) &&
    (value.orphanedAssetKeys === undefined ||
      Array.isArray(value.orphanedAssetKeys)) &&
    (value.prunedCrashReportsCount === undefined ||
      typeof value.prunedCrashReportsCount === "number") &&
    (value.prunedCrashReports === undefined ||
      Array.isArray(value.prunedCrashReports))
  );
}

function isListPublishHistoryResponse(
  value: unknown,
): value is ListPublishHistoryResponse {
  return isPlainRecord(value) && Array.isArray(value.history);
}

function isListAuditLogResponse(value: unknown): value is ListAuditLogResponse {
  return isPlainRecord(value) && Array.isArray(value.entries);
}

function isListAlertsResponse(value: unknown): value is ListAlertsResponse {
  return isPlainRecord(value) && Array.isArray(value.alerts);
}

function isUpdateAlertResponse(value: unknown): value is UpdateAlertResponse {
  return isPlainRecord(value) && isPlainRecord(value.alert);
}

function isListCrashReportsResponse(
  value: unknown,
): value is ListCrashReportsResponse {
  return (
    isPlainRecord(value) &&
    Array.isArray(value.crashReports) &&
    typeof value.totalCount === "number"
  );
}

function isGetCrashReportResponse(
  value: unknown,
): value is GetCrashReportResponse {
  return isPlainRecord(value) && isPlainRecord(value.crashReport);
}

function isDeleteCrashReportResponse(
  value: unknown,
): value is DeleteCrashReportResponse {
  return (
    isPlainRecord(value) &&
    value.deleted === true &&
    typeof value.id === "number"
  );
}

function isListTokensResponse(value: unknown): value is ListTokensResponse {
  return isPlainRecord(value) && Array.isArray(value.tokens);
}

function isRevokeTokenResponse(value: unknown): value is RevokeTokenResponse {
  return (
    isPlainRecord(value) &&
    value.revoked === true &&
    typeof value.tokenId === "string"
  );
}

function isPublishBundle(value: unknown): value is PublishBundle {
  return (
    isPlainRecord(value) &&
    typeof value.fetchedAt === "string" &&
    isPlainRecord(value.settings) &&
    typeof value.activeApkBaseUrl === "string" &&
    Array.isArray(value.apps) &&
    Array.isArray(value.categories) &&
    Array.isArray(value.certs) &&
    Array.isArray(value.capabilityTags) &&
    Array.isArray(value.releases) &&
    Array.isArray(value.variants) &&
    Array.isArray(value.assets) &&
    Array.isArray(value.completions) &&
    Array.isArray(value.installFailures) &&
    Array.isArray(value.artFiles)
  );
}

function isVerifyApksResponse(value: unknown): value is VerifyApksResponse {
  return (
    isPlainRecord(value) &&
    Array.isArray(value.results) &&
    typeof value.allValid === "boolean"
  );
}

function isUploadR2ArtifactsResponse(
  value: unknown,
): value is UploadR2ArtifactsResponse {
  return (
    isPlainRecord(value) &&
    value.ok === true &&
    Array.isArray(value.uploadedKeys)
  );
}

function isUploadBackupResponse(value: unknown): value is UploadBackupResponse {
  return (
    isPlainRecord(value) &&
    value.ok === true &&
    Array.isArray(value.uploadedKeys)
  );
}

function isPublishReceiptResponse(
  value: unknown,
): value is PublishReceiptResponse {
  return (
    isPlainRecord(value) &&
    isPlainRecord(value.publishHistory) &&
    typeof value.alertsCreated === "number"
  );
}

function isCatalogDumpResponse(value: unknown): value is CatalogDumpResponse {
  return (
    isPlainRecord(value) &&
    value.formatVersion === 1 &&
    typeof value.dumpedAt === "string" &&
    isPlainRecord(value.catalogTables) &&
    isPlainRecord(value.analyticsTables) &&
    Array.isArray(value.blobs)
  );
}

function isRestoreCheckBlobsResponse(
  value: unknown,
): value is RestoreCheckBlobsResponse {
  return (
    isPlainRecord(value) &&
    Array.isArray(value.results) &&
    typeof value.missingCount === "number"
  );
}

function isCatalogRestoreResponse(
  value: unknown,
): value is CatalogRestoreResponse {
  return (
    isPlainRecord(value) &&
    value.ok === true &&
    typeof value.restoredAt === "string" &&
    typeof value.replacedExisting === "boolean" &&
    typeof value.settingsRestored === "boolean" &&
    (value.catalogOnly === undefined ||
      typeof value.catalogOnly === "boolean") &&
    isPlainRecord(value.tableCounts) &&
    typeof value.currentClientSynced === "boolean"
  );
}
