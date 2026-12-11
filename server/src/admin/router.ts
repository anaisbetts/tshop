import { ADMIN_PATHS } from "@tshop/shared";
import { adminCorsPreflightResponse } from "../http";
import type { AdminEnv, WaitUntilContext } from "../types";
import {
  authenticateRequest,
  handleAuthCli,
  handleAuthExchange,
  handleAuthLogout,
  handleAuthWhoami,
} from "./auth";
import type { AuthContext } from "./auth";
import { adminError, decodePathSegment, parsePositiveIntParam } from "./http";
import {
  handleAppItem,
  handleAppStatus,
  handleAppsCollection,
  handleBulkGitHubStars,
  handleBulkSearchTags,
} from "./routes/apps";
import {
  handleAppAssetsCollection,
  handleDeleteAppAsset,
  handleReorderAppAssets,
  handleStreamAdminArt,
} from "./routes/assets";
import {
  handleCategoriesCollection,
  handleCategoryItem,
} from "./routes/categories";
import { handleAppCertsCollection, handleRevokeAppCert } from "./routes/certs";
import {
  handleCrashReportItem,
  handleCrashReportsCollection,
} from "./routes/crash-reports";
import {
  handleCatalogDump,
  handleCatalogRestore,
  handleDumpApk,
  handleDumpAsset,
  handleRestoreCheckBlobs,
} from "./routes/dump";
import { handleRunGc } from "./routes/gc";
import {
  handleAlertItem,
  handleAlertsCollection,
  handleAuditLog,
  handleCapabilityTagItem,
  handleCapabilityTagsCollection,
  handleClientReleasesCollection,
  handleDegradeSettings,
  handleOverview,
  handlePublishHistory,
  handleRevokeToken,
  handleSetCurrentClientRelease,
  handleTokensCollection,
} from "./routes/ops";
import {
  handlePublishBackup,
  handlePublishBundle,
  handlePublishR2Artifacts,
  handlePublishReceipt,
  handlePublishVerifyApks,
} from "./routes/publish";
import {
  handleAppReleasesCollection,
  handleDeleteAppRelease,
  handleListQuarantinedReleases,
  handlePromoteAppRelease,
  handleRejectAppRelease,
  handleRollbackApp,
} from "./routes/releases";
import {
  handleUploadApkComplete,
  handleUploadApkInit,
  handleUploadApkPart,
  handleUploadApkSingle,
  handleUploadAsset,
} from "./routes/uploads";

const ADMIN_API_PREFIX = "/api/admin/";
const APPS_PREFIX = "/api/admin/apps/";
const UPLOAD_APK_PREFIX = "/api/admin/uploads/apk/";
const ASSET_ART_PREFIX = "/api/admin/assets/art/";
const CATEGORIES_PREFIX = "/api/admin/categories/";
const CAPABILITY_TAGS_PREFIX = "/api/admin/capability-tags/";
const CLIENT_RELEASES_PREFIX = "/api/admin/client-releases/";
const ALERTS_PREFIX = "/api/admin/alerts/";
const CRASH_REPORTS_PREFIX = "/api/admin/crash-reports/";
const TOKENS_PREFIX = "/api/admin/tokens/";
const PUBLISH_BACKUP_PREFIX = "/api/admin/publish/backup/";
const DUMP_APK_PREFIX = "/api/admin/dump/apk/";

export async function handleAdminRequest(
  request: Request,
  env: AdminEnv,
  ctx?: WaitUntilContext,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return adminCorsPreflightResponse();
  }

  const pathname = new URL(request.url).pathname;

  if (pathname === ADMIN_PATHS.AUTH_CLI) {
    return handleAuthCli(request, env);
  }
  if (pathname === ADMIN_PATHS.AUTH_EXCHANGE) {
    return handleAuthExchange(request, env);
  }
  if (pathname === ADMIN_PATHS.AUTH_WHOAMI) {
    return handleAuthWhoami(request, env, ctx);
  }
  if (pathname === ADMIN_PATHS.AUTH_LOGOUT) {
    return handleAuthLogout(request, env, ctx);
  }

  if (isPublishScopedPath(pathname)) {
    const authResult = await authenticateRequest(request, env, "publish", ctx);
    if (!authResult.ok) {
      return authResult.response;
    }
    return dispatchPublishRoute(pathname, request, env, authResult.auth);
  }

  if (isApkUploadScopedPath(pathname)) {
    const authResult = await authenticateRequest(
      request,
      env,
      "apk_upload",
      ctx,
    );
    if (!authResult.ok) {
      return authResult.response;
    }
    return dispatchApkUploadRoute(pathname, request, env);
  }

  if (isClientReleaseScopedPath(pathname)) {
    const authResult = await authenticateRequest(
      request,
      env,
      "client_release",
      ctx,
    );
    if (!authResult.ok) {
      return authResult.response;
    }
    return dispatchClientReleaseRoute(pathname, request, env, authResult.auth);
  }

  if (isCatalogSyncScopedPath(pathname)) {
    const authResult = await authenticateRequest(
      request,
      env,
      "catalog_sync",
      ctx,
    );
    if (!authResult.ok) {
      return authResult.response;
    }
    return dispatchCatalogSyncRoute(pathname, request, env, authResult.auth);
  }

  if (pathname.startsWith(ADMIN_API_PREFIX)) {
    const authResult = await authenticateRequest(request, env, "admin", ctx);
    if (!authResult.ok) {
      return authResult.response;
    }
    return dispatchAdminRoute(pathname, request, env, authResult.auth);
  }

  return adminError("not_found", `Route "${pathname}" not found.`, 404);
}

function isPublishScopedPath(pathname: string): boolean {
  return (
    pathname === ADMIN_PATHS.PUBLISH_BUNDLE ||
    pathname === ADMIN_PATHS.PUBLISH_VERIFY_APKS ||
    pathname === ADMIN_PATHS.PUBLISH_R2_ARTIFACTS ||
    pathname === ADMIN_PATHS.PUBLISH_RECEIPT ||
    pathname.startsWith(PUBLISH_BACKUP_PREFIX) ||
    pathname.startsWith(ASSET_ART_PREFIX)
  );
}

function isApkUploadScopedPath(pathname: string): boolean {
  return (
    pathname === ADMIN_PATHS.UPLOAD_APK_INIT ||
    pathname.startsWith(UPLOAD_APK_PREFIX)
  );
}

function isClientReleaseScopedPath(pathname: string): boolean {
  return (
    pathname === ADMIN_PATHS.CLIENT_RELEASES ||
    pathname.startsWith(CLIENT_RELEASES_PREFIX)
  );
}

function isCatalogSyncScopedPath(pathname: string): boolean {
  return (
    pathname === ADMIN_PATHS.DUMP ||
    pathname === ADMIN_PATHS.DUMP_ASSET ||
    pathname.startsWith(DUMP_APK_PREFIX) ||
    pathname === ADMIN_PATHS.RESTORE_CHECK_BLOBS ||
    pathname === ADMIN_PATHS.RESTORE ||
    pathname === ADMIN_PATHS.UPLOAD_ASSET
  );
}

async function dispatchApkUploadRoute(
  pathname: string,
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  if (pathname === ADMIN_PATHS.UPLOAD_APK_INIT) {
    return handleUploadApkInit(request, env);
  }

  if (pathname.startsWith(UPLOAD_APK_PREFIX)) {
    return dispatchApkUploadSubroute(
      pathname.slice(UPLOAD_APK_PREFIX.length),
      request,
      env,
    );
  }

  return adminError("not_found", `Route "${pathname}" not found.`, 404);
}

async function dispatchClientReleaseRoute(
  pathname: string,
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (pathname === ADMIN_PATHS.CLIENT_RELEASES) {
    return handleClientReleasesCollection(request, env, auth);
  }

  if (pathname.startsWith(CLIENT_RELEASES_PREFIX)) {
    const segments = pathname.slice(CLIENT_RELEASES_PREFIX.length).split("/");
    if (segments.length === 2 && segments[1] === "set-current") {
      const versionCode = parsePositiveIntParam(segments[0]);
      if (versionCode === null) {
        return adminError(
          "bad_request",
          `Invalid client release versionCode "${segments[0]}".`,
          400,
        );
      }
      return handleSetCurrentClientRelease(request, env, auth, versionCode);
    }
  }

  return adminError("not_found", `Route "${pathname}" not found.`, 404);
}

async function dispatchCatalogSyncRoute(
  pathname: string,
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (pathname === ADMIN_PATHS.DUMP) {
    return handleCatalogDump(request, env);
  }

  if (pathname === ADMIN_PATHS.DUMP_ASSET) {
    return handleDumpAsset(request, env);
  }

  if (pathname.startsWith(DUMP_APK_PREFIX)) {
    const rawSha256 = pathname.slice(DUMP_APK_PREFIX.length);
    if (!rawSha256.includes("/")) {
      const sha256 = decodePathSegment(rawSha256);
      if (sha256 === null || sha256.length === 0) {
        return adminError("bad_request", "Malformed APK sha256 in path.", 400);
      }
      return handleDumpApk(request, env, sha256);
    }
  }

  if (pathname === ADMIN_PATHS.RESTORE_CHECK_BLOBS) {
    return handleRestoreCheckBlobs(request, env);
  }

  if (pathname === ADMIN_PATHS.RESTORE) {
    return handleCatalogRestore(request, env, auth);
  }

  if (pathname === ADMIN_PATHS.UPLOAD_ASSET) {
    return handleUploadAsset(request, env);
  }

  return adminError("not_found", `Route "${pathname}" not found.`, 404);
}

async function dispatchPublishRoute(
  pathname: string,
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (pathname === ADMIN_PATHS.PUBLISH_BUNDLE) {
    return handlePublishBundle(request, env);
  }
  if (pathname === ADMIN_PATHS.PUBLISH_VERIFY_APKS) {
    return handlePublishVerifyApks(request, env);
  }
  if (pathname === ADMIN_PATHS.PUBLISH_R2_ARTIFACTS) {
    return handlePublishR2Artifacts(request, env, auth);
  }
  if (pathname === ADMIN_PATHS.PUBLISH_RECEIPT) {
    return handlePublishReceipt(request, env, auth);
  }

  if (pathname.startsWith(PUBLISH_BACKUP_PREFIX)) {
    const rawDate = pathname.slice(PUBLISH_BACKUP_PREFIX.length);
    if (!rawDate.includes("/")) {
      const date = decodePathSegment(rawDate);
      if (date === null) {
        return adminError("bad_request", "Malformed backup date path.", 400);
      }
      return handlePublishBackup(request, env, auth, date);
    }
  }

  if (pathname.startsWith(ASSET_ART_PREFIX)) {
    const rawFilename = pathname.slice(ASSET_ART_PREFIX.length);
    if (!rawFilename.includes("/")) {
      const filename = decodePathSegment(rawFilename);
      if (filename === null) {
        return adminError("bad_request", "Malformed art filename.", 400);
      }
      return handleStreamAdminArt(request, env, filename);
    }
  }

  return adminError("not_found", `Route "${pathname}" not found.`, 404);
}

async function dispatchAdminRoute(
  pathname: string,
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  if (pathname === ADMIN_PATHS.OVERVIEW) {
    return handleOverview(request, env);
  }

  if (pathname === ADMIN_PATHS.QUARANTINED_RELEASES) {
    return handleListQuarantinedReleases(request, env);
  }

  if (pathname === ADMIN_PATHS.TOKENS) {
    return handleTokensCollection(request, env);
  }

  if (pathname.startsWith(TOKENS_PREFIX)) {
    const rawTokenId = pathname.slice(TOKENS_PREFIX.length);
    if (!rawTokenId.includes("/")) {
      const tokenId = decodePathSegment(rawTokenId);
      if (tokenId === null || tokenId.length === 0) {
        return adminError("bad_request", "Malformed token id.", 400);
      }
      return handleRevokeToken(request, env, auth, tokenId);
    }
  }

  if (pathname === ADMIN_PATHS.APPS) {
    return handleAppsCollection(request, env, auth);
  }

  if (pathname === ADMIN_PATHS.APPS_SEARCH_TAGS) {
    return handleBulkSearchTags(request, env, auth);
  }

  if (pathname === ADMIN_PATHS.APPS_GITHUB_STARS) {
    return handleBulkGitHubStars(request, env, auth);
  }

  if (pathname.startsWith(APPS_PREFIX)) {
    return dispatchAppSubroute(
      pathname.slice(APPS_PREFIX.length),
      request,
      env,
      auth,
    );
  }

  if (pathname === ADMIN_PATHS.CATEGORIES) {
    return handleCategoriesCollection(request, env, auth);
  }

  if (pathname.startsWith(CATEGORIES_PREFIX)) {
    const rawId = pathname.slice(CATEGORIES_PREFIX.length);
    if (!rawId.includes("/")) {
      const categoryId = decodePathSegment(rawId);
      if (categoryId === null || categoryId.length === 0) {
        return adminError("bad_request", "Malformed category id.", 400);
      }
      return handleCategoryItem(request, env, auth, categoryId);
    }
  }

  if (pathname === ADMIN_PATHS.CAPABILITY_TAGS) {
    return handleCapabilityTagsCollection(request, env, auth);
  }

  if (pathname.startsWith(CAPABILITY_TAGS_PREFIX)) {
    const rawTag = pathname.slice(CAPABILITY_TAGS_PREFIX.length);
    if (!rawTag.includes("/")) {
      const tag = decodePathSegment(rawTag);
      if (tag === null) {
        return adminError("bad_request", "Malformed capability tag.", 400);
      }
      return handleCapabilityTagItem(request, env, auth, tag);
    }
  }

  if (pathname === ADMIN_PATHS.SETTINGS_DEGRADE) {
    return handleDegradeSettings(request, env, auth);
  }

  if (pathname === ADMIN_PATHS.GC) {
    return handleRunGc(request, env, auth);
  }

  if (pathname === ADMIN_PATHS.PUBLISH_HISTORY) {
    return handlePublishHistory(request, env);
  }

  if (pathname === ADMIN_PATHS.AUDIT_LOG) {
    return handleAuditLog(request, env);
  }

  if (pathname === ADMIN_PATHS.ALERTS) {
    return handleAlertsCollection(request, env);
  }

  if (pathname === ADMIN_PATHS.CRASH_REPORTS) {
    return handleCrashReportsCollection(request, env);
  }

  if (pathname.startsWith(CRASH_REPORTS_PREFIX)) {
    const rawId = pathname.slice(CRASH_REPORTS_PREFIX.length);
    if (!rawId.includes("/")) {
      const crashReportId = parsePositiveIntParam(rawId);
      if (crashReportId === null) {
        return adminError(
          "bad_request",
          `Invalid crash report id "${rawId}".`,
          400,
        );
      }
      return handleCrashReportItem(request, env, auth, crashReportId);
    }
  }

  if (pathname.startsWith(ALERTS_PREFIX)) {
    const rawId = pathname.slice(ALERTS_PREFIX.length);
    if (!rawId.includes("/")) {
      const alertId = parsePositiveIntParam(rawId);
      if (alertId === null) {
        return adminError("bad_request", `Invalid alert id "${rawId}".`, 400);
      }
      return handleAlertItem(request, env, auth, alertId);
    }
  }

  return adminError("not_found", `Route "${pathname}" not found.`, 404);
}

async function dispatchAppSubroute(
  subpath: string,
  request: Request,
  env: AdminEnv,
  auth: AuthContext,
): Promise<Response> {
  const segments = subpath.split("/");
  const packageName = decodePathSegment(segments[0] ?? "");
  if (packageName === null || packageName.length === 0) {
    return adminError("bad_request", "Malformed package name in path.", 400);
  }

  if (segments.length === 1) {
    return handleAppItem(request, env, auth, packageName);
  }

  if (segments.length === 2) {
    switch (segments[1]) {
      case "status":
        return handleAppStatus(request, env, auth, packageName);
      case "certs":
        return handleAppCertsCollection(request, env, auth, packageName);
      case "releases":
        return handleAppReleasesCollection(request, env, auth, packageName);
      case "rollback":
        return handleRollbackApp(request, env, auth, packageName);
      case "assets":
        return handleAppAssetsCollection(request, env, auth, packageName);
      default:
        return adminError("not_found", "App subroute not found.", 404);
    }
  }

  if (segments.length === 3) {
    if (segments[1] === "releases") {
      const releaseId = parsePositiveIntParam(segments[2]);
      if (releaseId === null) {
        return adminError(
          "bad_request",
          `Invalid release id "${segments[2]}".`,
          400,
        );
      }
      return handleDeleteAppRelease(request, env, auth, packageName, releaseId);
    }

    if (segments[1] === "assets") {
      if (segments[2] === "reorder") {
        return handleReorderAppAssets(request, env, auth, packageName);
      }
      const assetId = parsePositiveIntParam(segments[2]);
      if (assetId === null) {
        return adminError(
          "bad_request",
          `Invalid asset id "${segments[2]}".`,
          400,
        );
      }
      return handleDeleteAppAsset(request, env, auth, packageName, assetId);
    }
  }

  if (segments.length === 4) {
    if (segments[1] === "certs" && segments[3] === "revoke") {
      const certId = parsePositiveIntParam(segments[2]);
      if (certId === null) {
        return adminError(
          "bad_request",
          `Invalid cert id "${segments[2]}".`,
          400,
        );
      }
      return handleRevokeAppCert(request, env, auth, packageName, certId);
    }

    if (
      segments[1] === "releases" &&
      (segments[3] === "promote" || segments[3] === "reject")
    ) {
      const releaseId = parsePositiveIntParam(segments[2]);
      if (releaseId === null) {
        return adminError(
          "bad_request",
          `Invalid release id "${segments[2]}".`,
          400,
        );
      }
      if (segments[3] === "reject") {
        return handleRejectAppRelease(
          request,
          env,
          auth,
          packageName,
          releaseId,
        );
      }
      return handlePromoteAppRelease(
        request,
        env,
        auth,
        packageName,
        releaseId,
      );
    }
  }

  return adminError("not_found", "App subroute not found.", 404);
}

async function dispatchApkUploadSubroute(
  subpath: string,
  request: Request,
  env: AdminEnv,
): Promise<Response> {
  const segments = subpath.split("/");
  const sha256 = decodePathSegment(segments[0] ?? "");
  if (sha256 === null || sha256.length === 0) {
    return adminError("bad_request", "Malformed sha256 in upload path.", 400);
  }

  if (segments.length === 1) {
    return handleUploadApkSingle(request, env, sha256);
  }

  if (segments.length === 2 && segments[1] === "complete") {
    return handleUploadApkComplete(request, env, sha256);
  }

  if (segments.length === 3 && segments[1] === "parts") {
    const partNumber = parsePositiveIntParam(segments[2]);
    if (partNumber === null) {
      return adminError(
        "bad_request",
        `Invalid part number "${segments[2]}".`,
        400,
      );
    }
    return handleUploadApkPart(request, env, sha256, partNumber);
  }

  return adminError("not_found", "Upload route not found.", 404);
}
