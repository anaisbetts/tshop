import { ADMIN_PATHS, isAdminErrorBody } from "@tshop/shared";
import type {
  AddCertRequest,
  AddCertResponse,
  AdminErrorCode,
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
  DeleteReleaseResponse,
  GetAppResponse,
  GetCategoryResponse,
  GetDegradeSettingsResponse,
  JsonObject,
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
  ListPublishHistoryQuery,
  ListPublishHistoryResponse,
  ListReleasesResponse,
  MutateAppResponse,
  MutateCategoryResponse,
  PromoteReleaseRequest,
  PromoteReleaseResponse,
  PublishBundle,
  PublishBundleRequest,
  PublishReceiptRequest,
  PublishReceiptResponse,
  RestoreCheckBlobsRequest,
  RestoreCheckBlobsResponse,
  RevokeCertRequest,
  RevokeCertResponse,
  RollbackAppRequest,
  RollbackAppResponse,
  RunGcRequest,
  RunGcResponse,
  SetCurrentClientReleaseResponse,
  UpdateAlertRequest,
  UpdateAlertResponse,
  UpdateAppRequest,
  UpdateAppStatusRequest,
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
} from "@tshop/shared";
import { isUnknownJsonObject } from "./args";
import { normalizeBaseUrl } from "./config";

const USER_AGENT = "tshop-cli/0.1.0";

export interface AdminClientOptions {
  baseUrl: string;
  token?: string | null;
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
  private readonly fetchFn: typeof fetch;

  constructor(options: AdminClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.token = options.token ?? null;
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

  listApps(query: ListAppsQuery = {}): Promise<ListAppsResponse> {
    return this.requestJson(
      "GET",
      ADMIN_PATHS.APPS,
      isListAppsResponse,
      undefined,
      {
        status: query.status,
        category: query.category,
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
    return this.requestBytes("GET", ADMIN_PATHS.assetArt(filename));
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
      { limit: query.limit !== undefined ? String(query.limit) : undefined },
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
        limit: query.limit !== undefined ? String(query.limit) : undefined,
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
  ): Promise<Uint8Array> {
    const response = await this.requestStream(method, path, query);
    return new Uint8Array(await response.arrayBuffer());
  }

  private async requestStream(
    method: string,
    path: string,
    query?: Record<string, string | undefined>,
  ): Promise<Response> {
    const headers = this.buildHeaders();
    const response = await this.fetchFn(this.buildUrl(path, query), {
      method,
      headers,
    });
    if (!response.ok) {
      throw await parseErrorResponse(response);
    }
    return response;
  }

  private buildHeaders(): Headers {
    const headers = new Headers();
    headers.set("User-Agent", USER_AGENT);
    if (this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    return headers;
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | undefined>,
  ): string {
    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value.length > 0) {
          url.searchParams.set(key, value);
        }
      }
    }
    return url.toString();
  }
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

function isAuthExchangeResponse(value: unknown): value is AuthExchangeResponse {
  return (
    isUnknownJsonObject(value) &&
    typeof value.token === "string" &&
    typeof value.tokenId === "string" &&
    typeof value.actor === "string" &&
    typeof value.expiresAt === "string"
  );
}

function isAuthWhoamiResponse(value: unknown): value is AuthWhoamiResponse {
  return (
    isUnknownJsonObject(value) &&
    typeof value.actor === "string" &&
    typeof value.authKind === "string" &&
    (typeof value.expiresAt === "string" || value.expiresAt === null)
  );
}

function isAuthLogoutResponse(value: unknown): value is AuthLogoutResponse {
  return (
    isUnknownJsonObject(value) &&
    value.ok === true &&
    (typeof value.revokedTokenId === "string" || value.revokedTokenId === null)
  );
}

function isListAppsResponse(value: unknown): value is ListAppsResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.apps);
}

function isGetAppResponse(value: unknown): value is GetAppResponse {
  return (
    isUnknownJsonObject(value) &&
    isUnknownJsonObject(value.app) &&
    Array.isArray(value.certs) &&
    Array.isArray(value.releases) &&
    Array.isArray(value.assets)
  );
}

function isMutateAppResponse(value: unknown): value is MutateAppResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.app);
}

function isDeleteAppResponse(value: unknown): value is DeleteAppResponse {
  return (
    isUnknownJsonObject(value) &&
    value.deleted === true &&
    typeof value.packageName === "string"
  );
}

function isListCertsResponse(value: unknown): value is ListCertsResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.certs);
}

function isAddCertResponse(value: unknown): value is AddCertResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.cert);
}

function isRevokeCertResponse(value: unknown): value is RevokeCertResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.cert);
}

function isListReleasesResponse(value: unknown): value is ListReleasesResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.releases);
}

function isCreateReleaseResponse(
  value: unknown,
): value is CreateReleaseResponse {
  return (
    isUnknownJsonObject(value) &&
    isUnknownJsonObject(value.release) &&
    typeof value.promoted === "boolean"
  );
}

function isPromoteReleaseResponse(
  value: unknown,
): value is PromoteReleaseResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.release);
}

function isRollbackAppResponse(value: unknown): value is RollbackAppResponse {
  return (
    isUnknownJsonObject(value) &&
    isUnknownJsonObject(value.app) &&
    typeof value.activeReleaseId === "number" &&
    typeof value.rolledBackReleaseId === "number"
  );
}

function isDeleteReleaseResponse(
  value: unknown,
): value is DeleteReleaseResponse {
  return (
    isUnknownJsonObject(value) &&
    value.deleted === true &&
    typeof value.releaseId === "number"
  );
}

function isApkUploadSingleResponse(
  value: unknown,
): value is ApkUploadSingleResponse {
  return (
    isUnknownJsonObject(value) &&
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
    isUnknownJsonObject(value) &&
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
    isUnknownJsonObject(value) &&
    typeof value.partNumber === "number" &&
    typeof value.etag === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isApkUploadCompleteResponse(
  value: unknown,
): value is ApkUploadCompleteResponse {
  return (
    isUnknownJsonObject(value) &&
    typeof value.sha256 === "string" &&
    typeof value.r2Key === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isListAssetsResponse(value: unknown): value is ListAssetsResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.assets);
}

function isUploadAssetResponse(value: unknown): value is UploadAssetResponse {
  return (
    isUnknownJsonObject(value) &&
    typeof value.key === "string" &&
    typeof value.sha256 === "string" &&
    typeof value.sizeBytes === "number" &&
    typeof value.contentType === "string"
  );
}

function isCreateAssetResponse(value: unknown): value is CreateAssetResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.asset);
}

function isDeleteAssetResponse(value: unknown): value is DeleteAssetResponse {
  return (
    isUnknownJsonObject(value) &&
    value.deleted === true &&
    typeof value.assetId === "number"
  );
}

function isListCategoriesResponse(
  value: unknown,
): value is ListCategoriesResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.categories);
}

function isGetCategoryResponse(value: unknown): value is GetCategoryResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.category);
}

function isMutateCategoryResponse(
  value: unknown,
): value is MutateCategoryResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.category);
}

function isDeleteCategoryResponse(
  value: unknown,
): value is DeleteCategoryResponse {
  return (
    isUnknownJsonObject(value) &&
    value.deleted === true &&
    typeof value.id === "string"
  );
}

function isListCapabilityTagsResponse(
  value: unknown,
): value is ListCapabilityTagsResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.capabilityTags);
}

function isCreateCapabilityTagResponse(
  value: unknown,
): value is CreateCapabilityTagResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.capabilityTag);
}

function isDeleteCapabilityTagResponse(
  value: unknown,
): value is DeleteCapabilityTagResponse {
  return (
    isUnknownJsonObject(value) &&
    value.deleted === true &&
    typeof value.tag === "string"
  );
}

function isListClientReleasesResponse(
  value: unknown,
): value is ListClientReleasesResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.clientReleases);
}

function isCreateClientReleaseResponse(
  value: unknown,
): value is CreateClientReleaseResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.clientRelease);
}

function isSetCurrentClientReleaseResponse(
  value: unknown,
): value is SetCurrentClientReleaseResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.clientRelease);
}

function isDegradeSettingsResponse(
  value: unknown,
): value is GetDegradeSettingsResponse {
  return (
    isUnknownJsonObject(value) &&
    isUnknownJsonObject(value.settings) &&
    typeof value.activeApkBaseUrl === "string"
  );
}

function isRunGcResponse(value: unknown): value is RunGcResponse {
  return (
    isUnknownJsonObject(value) &&
    typeof value.dryRun === "boolean" &&
    typeof value.deletedCount === "number" &&
    Array.isArray(value.candidates)
  );
}

function isListPublishHistoryResponse(
  value: unknown,
): value is ListPublishHistoryResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.history);
}

function isListAuditLogResponse(value: unknown): value is ListAuditLogResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.entries);
}

function isListAlertsResponse(value: unknown): value is ListAlertsResponse {
  return isUnknownJsonObject(value) && Array.isArray(value.alerts);
}

function isUpdateAlertResponse(value: unknown): value is UpdateAlertResponse {
  return isUnknownJsonObject(value) && isUnknownJsonObject(value.alert);
}

function isPublishBundle(value: unknown): value is PublishBundle {
  return (
    isUnknownJsonObject(value) &&
    typeof value.fetchedAt === "string" &&
    isUnknownJsonObject(value.settings) &&
    typeof value.activeApkBaseUrl === "string" &&
    Array.isArray(value.apps) &&
    Array.isArray(value.categories) &&
    Array.isArray(value.certs) &&
    Array.isArray(value.capabilityTags) &&
    Array.isArray(value.releases) &&
    Array.isArray(value.variants) &&
    Array.isArray(value.assets) &&
    Array.isArray(value.completions) &&
    Array.isArray(value.artFiles)
  );
}

function isVerifyApksResponse(value: unknown): value is VerifyApksResponse {
  return (
    isUnknownJsonObject(value) &&
    Array.isArray(value.results) &&
    typeof value.allValid === "boolean"
  );
}

function isUploadR2ArtifactsResponse(
  value: unknown,
): value is UploadR2ArtifactsResponse {
  return (
    isUnknownJsonObject(value) &&
    value.ok === true &&
    Array.isArray(value.uploadedKeys)
  );
}

function isUploadBackupResponse(value: unknown): value is UploadBackupResponse {
  return (
    isUnknownJsonObject(value) &&
    value.ok === true &&
    Array.isArray(value.uploadedKeys)
  );
}

function isPublishReceiptResponse(
  value: unknown,
): value is PublishReceiptResponse {
  return (
    isUnknownJsonObject(value) &&
    isUnknownJsonObject(value.publishHistory) &&
    typeof value.alertsCreated === "number" &&
    typeof value.jobUpdated === "boolean"
  );
}

function isCatalogDumpResponse(value: unknown): value is CatalogDumpResponse {
  return (
    isUnknownJsonObject(value) &&
    value.formatVersion === 1 &&
    typeof value.dumpedAt === "string" &&
    isUnknownJsonObject(value.catalogTables) &&
    isUnknownJsonObject(value.analyticsTables) &&
    Array.isArray(value.blobs)
  );
}

function isRestoreCheckBlobsResponse(
  value: unknown,
): value is RestoreCheckBlobsResponse {
  return (
    isUnknownJsonObject(value) &&
    Array.isArray(value.results) &&
    typeof value.missingCount === "number"
  );
}

function isCatalogRestoreResponse(
  value: unknown,
): value is CatalogRestoreResponse {
  return (
    isUnknownJsonObject(value) &&
    value.ok === true &&
    typeof value.restoredAt === "string" &&
    typeof value.replacedExisting === "boolean" &&
    typeof value.settingsRestored === "boolean" &&
    isUnknownJsonObject(value.tableCounts) &&
    typeof value.currentClientSynced === "boolean"
  );
}
