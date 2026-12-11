import {
  DEFAULT_DEGRADE_APK_BASE_URL,
  DEFAULT_NORMAL_APK_BASE_URL,
  DEFAULT_STORE_STATS_URL,
  DUMP_FORMAT_VERSION,
  diffSearchTags,
  dumpBlobLocalPath,
  isValidArtFilename,
  isValidSha256,
  mergeSearchTags,
  normalizeSearchTags,
  sha256Hex,
} from "@tshop/shared";
import type {
  AdminApp,
  AdminAppAsset,
  AdminAppCert,
  AdminCapabilityTag,
  AdminCategory,
  AdminClientRelease,
  AdminReleaseWithVariants,
  AuditLogRecord,
  BulkGitHubStarsResultItem,
  BulkSearchTagsResultItem,
  BulkUpdateGitHubStarsRequest,
  BulkUpdateGitHubStarsResponse,
  BulkUpdateSearchTagsRequest,
  BulkUpdateSearchTagsResponse,
  CatalogDumpResponse,
  CatalogRestoreRequest,
  CatalogRestoreResponse,
  CrashReportRecord,
  DumpBlobEntry,
  DumpBlobKind,
  JsonObject,
  OpsAlertRecord,
  PublishBundle,
  PublishCompletionRow,
  PublishHistoryRecord,
  PublishInstallFailureRow,
  RestoreCheckBlobsRequest,
  RestoreCheckBlobsResponse,
  SearchTagUpdateMode,
  StoreRuntimeSettings,
  VerifyApkResult,
} from "@tshop/shared";
import type { CliDeps } from "../src/args";
import { runCli } from "../src/bin";

export interface MockJobRecord {
  id: string;
  token: string;
  actor: string;
  status: "pending" | "running" | "succeeded" | "failed";
}

export interface MockAdminState {
  validTokens: Map<
    string,
    { tokenId: string; actor: string; expiresAt: string }
  >;
  revokedTokens: Set<string>;
  authCodes: Map<string, { state: string; actor: string; used: boolean }>;
  jobs: Map<string, MockJobRecord>;
  apps: Map<string, AdminApp>;
  categories: Map<string, AdminCategory>;
  certs: Map<string, Array<AdminAppCert>>;
  releases: Map<string, Array<AdminReleaseWithVariants>>;
  assets: Map<string, Array<AdminAppAsset>>;
  capabilityTags: Map<string, AdminCapabilityTag>;
  clientReleases: Map<number, AdminClientRelease>;
  settings: StoreRuntimeSettings;
  apks: Map<string, Uint8Array>;
  multipartUploads: Map<
    string,
    { key: string; parts: Map<number, { etag: string; bytes: Uint8Array }> }
  >;
  assetObjects: Map<string, { bytes: Uint8Array; contentType: string }>;
  r2Artifacts: Map<string, string>;
  backups: Map<string, Map<string, string>>;
  completions: Array<PublishCompletionRow>;
  installFailures: Array<PublishInstallFailureRow>;
  publishHistory: Array<PublishHistoryRecord>;
  auditLog: Array<AuditLogRecord>;
  alerts: Array<OpsAlertRecord>;
  crashReports: Array<CrashReportRecord>;
  nextId: number;
  requests: Array<{ method: string; path: string }>;
}

export interface MockAdminHarness {
  state: MockAdminState;
  fetchFn: typeof fetch;
}

export interface CliRunCapture {
  exitCode: number;
  stdout: string;
  stderr: string;
  stdoutLines: Array<string>;
  stderrLines: Array<string>;
}

export function createMockAdminHarness(
  options: {
    cliToken?: string;
    actor?: string;
    job?: MockJobRecord;
  } = {},
): MockAdminHarness {
  const cliToken = options.cliToken ?? "tshop_cli_test_token";
  const actor = options.actor ?? "ops@tshop.example";
  const expiresAt = "2027-01-01T00:00:00.000Z";

  const seededTimestamp = "2026-01-01T00:00:00.000Z";
  const state: MockAdminState = {
    validTokens: new Map([[cliToken, { tokenId: "tok-1", actor, expiresAt }]]),
    revokedTokens: new Set(),
    authCodes: new Map(),
    jobs: new Map(),
    apps: new Map(),
    categories: new Map([
      [
        "emulators",
        {
          id: "emulators",
          name: { en: "Emulators" },
          description: null,
          sortOrder: 10,
          createdAt: seededTimestamp,
          updatedAt: seededTimestamp,
        },
      ],
      [
        "frontends",
        {
          id: "frontends",
          name: { en: "Frontends" },
          description: null,
          sortOrder: 20,
          createdAt: seededTimestamp,
          updatedAt: seededTimestamp,
        },
      ],
      [
        "games",
        {
          id: "games",
          name: { en: "Games" },
          description: null,
          sortOrder: 30,
          createdAt: seededTimestamp,
          updatedAt: seededTimestamp,
        },
      ],
      [
        "utilities",
        {
          id: "utilities",
          name: { en: "Utilities" },
          description: null,
          sortOrder: 40,
          createdAt: seededTimestamp,
          updatedAt: seededTimestamp,
        },
      ],
    ]),
    certs: new Map(),
    releases: new Map(),
    assets: new Map(),
    capabilityTags: new Map(),
    clientReleases: new Map(),
    settings: {
      mode: "normal",
      normalApkBaseUrl: DEFAULT_NORMAL_APK_BASE_URL,
      degradeApkBaseUrl: DEFAULT_DEGRADE_APK_BASE_URL,
      statsUrl: DEFAULT_STORE_STATS_URL,
      pagesProject: null,
      updatedBy: null,
      updatedAt: null,
    },
    apks: new Map(),
    multipartUploads: new Map(),
    assetObjects: new Map(),
    r2Artifacts: new Map(),
    backups: new Map(),
    completions: [],
    installFailures: [],
    publishHistory: [],
    auditLog: [],
    alerts: [],
    crashReports: [],
    nextId: 1,
    requests: [],
  };

  if (options.job) {
    state.jobs.set(options.job.token, options.job);
  }

  const fetchImpl = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const request = isRequestObject(input)
      ? input
      : new Request(String(input), init);
    return handleMockRequest(state, request);
  };

  return { state, fetchFn: fetchImpl as typeof fetch };
}

export async function runCliCapture(
  argv: ReadonlyArray<string>,
  deps: CliDeps = {},
): Promise<CliRunCapture> {
  const stdoutLines: Array<string> = [];
  const stderrLines: Array<string> = [];
  const exitCode = await runCli(argv, {
    ...deps,
    stdout: (line) => {
      stdoutLines.push(line);
      deps.stdout?.(line);
    },
    stderr: (line) => {
      stderrLines.push(line);
      deps.stderr?.(line);
    },
  });
  return {
    exitCode,
    stdout: stdoutLines.join("\n"),
    stderr: stderrLines.join("\n"),
    stdoutLines,
    stderrLines,
  };
}

async function handleMockRequest(
  state: MockAdminState,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  state.requests.push({ method, path });

  // /auth/cli loopback redirect or manual code page
  if (path === "/auth/cli" && method === "GET") {
    const stateParam = url.searchParams.get("state") ?? "";
    const mode = url.searchParams.get("mode") ?? "";
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    const code = `tshop_code_${state.nextId++}`;
    state.authCodes.set(code, {
      state: stateParam,
      actor: "dev@localhost",
      used: false,
    });
    if (mode === "manual") {
      return new Response(
        `<!doctype html><code id="auth-code">${code}</code>`,
        {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        },
      );
    }
    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    target.searchParams.set("state", stateParam);
    return new Response(null, {
      status: 302,
      headers: { Location: target.toString() },
    });
  }

  // /api/auth/exchange
  if (path === "/api/auth/exchange" && method === "POST") {
    const body = (await request.json()) as { code: string; state: string };
    const rec = state.authCodes.get(body.code);
    if (!rec || rec.used || rec.state !== body.state) {
      return errJson("unauthorized", "Invalid auth code.", 401);
    }
    rec.used = true;
    const token = `tshop_cli_exchanged_${state.nextId++}`;
    const tokenId = `tok-${state.nextId++}`;
    const expiresAt = "2027-01-01T00:00:00.000Z";
    state.validTokens.set(token, { tokenId, actor: rec.actor, expiresAt });
    return okJson({ token, tokenId, actor: rec.actor, expiresAt });
  }

  // Authenticate Bearer token for all remaining routes.
  const authHeader = request.headers.get("Authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";

  const cliAuth = state.validTokens.get(bearer);
  const jobAuth = state.jobs.get(bearer);
  const isPublishPath =
    path.startsWith("/api/admin/publish/") ||
    path.startsWith("/api/admin/assets/art/");

  if (path === "/api/auth/whoami" && method === "GET") {
    if (cliAuth && !state.revokedTokens.has(bearer)) {
      return okJson({
        actor: cliAuth.actor,
        authKind: "cli_token",
        expiresAt: cliAuth.expiresAt,
      });
    }
    if (jobAuth) {
      return okJson({
        actor: jobAuth.actor,
        authKind: "job_token",
        jobId: jobAuth.id,
        expiresAt: "2027-01-01T00:00:00.000Z",
      });
    }
    return errJson("unauthorized", "Invalid bearer token.", 401);
  }

  if (path === "/api/auth/logout" && method === "POST") {
    if (cliAuth && !state.revokedTokens.has(bearer)) {
      state.revokedTokens.add(bearer);
      return okJson({ ok: true, revokedTokenId: cliAuth.tokenId });
    }
    return errJson("unauthorized", "Invalid bearer token.", 401);
  }

  let actor: string;
  let activeJob: MockJobRecord | undefined;
  if (cliAuth && !state.revokedTokens.has(bearer)) {
    actor = cliAuth.actor;
  } else if (jobAuth) {
    if (!isPublishPath) {
      return errJson(
        "forbidden",
        "Publish job tokens are not permitted on admin endpoints.",
        403,
      );
    }
    actor = jobAuth.actor;
    activeJob = jobAuth;
  } else {
    return errJson("unauthorized", "Authentication required.", 401);
  }

  // --- Publish routes ---
  if (path === "/api/admin/publish/bundle" && method === "POST") {
    const body = (await request.json()) as { includeBackup?: boolean };
    return okJson(buildPublishBundle(state, body.includeBackup === true));
  }

  if (path === "/api/admin/publish/verify-apks" && method === "POST") {
    const body = (await request.json()) as {
      apks: Array<{ sha256: string; expectedSizeBytes: number }>;
    };
    const results: Array<VerifyApkResult> = body.apks.map((spec) => {
      const bytes = state.apks.get(`${spec.sha256}.apk`);
      if (!bytes) {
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
        sizeBytes: bytes.byteLength,
        expectedSizeBytes: spec.expectedSizeBytes,
        sizeMatches: bytes.byteLength === spec.expectedSizeBytes,
      };
    });
    return okJson({
      results,
      allValid: results.every((r) => r.exists && r.sizeMatches),
    });
  }

  if (path === "/api/admin/publish/r2-artifacts" && method === "PUT") {
    const body = (await request.json()) as {
      catalogSha256: string;
      catalogJson: string;
      pointerJson: string;
      statsJson: string;
      statsHtml: string;
    };
    const keys = [
      `public/catalog/catalog-${body.catalogSha256}.json`,
      "public/stats/stats.json",
      "public/stats/index.html",
      "public/pointer.json",
    ];
    state.r2Artifacts.set(keys[0], body.catalogJson);
    state.r2Artifacts.set(keys[1], body.statsJson);
    state.r2Artifacts.set(keys[2], body.statsHtml);
    state.r2Artifacts.set(keys[3], body.pointerJson);
    return okJson({ ok: true, uploadedKeys: keys });
  }

  if (path.startsWith("/api/admin/publish/backup/") && method === "PUT") {
    const date = decodeURIComponent(
      path.slice("/api/admin/publish/backup/".length),
    );
    const body = (await request.json()) as {
      catalogJson: string;
      analyticsJson: string;
      catalogSql?: string;
      analyticsSql?: string;
    };
    const entry = new Map<string, string>([
      [`backups/${date}/catalog.json`, body.catalogJson],
      [`backups/${date}/analytics.json`, body.analyticsJson],
    ]);
    if (body.catalogSql) {
      entry.set(`backups/${date}/catalog.sql`, body.catalogSql);
    }
    if (body.analyticsSql) {
      entry.set(`backups/${date}/analytics.sql`, body.analyticsSql);
    }
    state.backups.set(date, entry);
    return okJson({ ok: true, uploadedKeys: [...entry.keys()] });
  }

  if (path === "/api/admin/publish/receipt" && method === "POST") {
    const body = (await request.json()) as {
      generatedAt: string;
      schemaVersion: 1;
      minClientVersionCode: number;
      keyId: string;
      catalogSha256: string;
      pagesDeploymentId: string | null;
      apkBaseUrl: string;
      entryCount: number;
      trigger: string;
      anomalies?: Array<JsonObject>;
      jobId?: string;
    };
    const record: PublishHistoryRecord = {
      id: state.nextId++,
      generatedAt: body.generatedAt,
      schemaVersion: 1,
      minClientVersionCode: body.minClientVersionCode,
      keyId: body.keyId,
      catalogSha256: body.catalogSha256,
      pagesDeploymentId: body.pagesDeploymentId,
      apkBaseUrl: body.apkBaseUrl,
      entryCount: body.entryCount,
      trigger: body.trigger,
      createdAt: new Date().toISOString(),
    };
    state.publishHistory.unshift(record);
    let jobUpdated = false;
    const targetJobId = activeJob?.id ?? body.jobId;
    if (targetJobId) {
      for (const job of state.jobs.values()) {
        if (job.id === targetJobId) {
          job.status = "succeeded";
          jobUpdated = true;
        }
      }
    }
    const alertsCreated = body.anomalies?.length ?? 0;
    return okJson({ publishHistory: record, alertsCreated, jobUpdated }, 201);
  }

  if (path.startsWith("/api/admin/assets/art/") && method === "GET") {
    const filename = decodeURIComponent(
      path.slice("/api/admin/assets/art/".length),
    );
    const obj = state.assetObjects.get(`public/art/${filename}`);
    if (!obj) {
      return errJson("not_found", `Art file ${filename} not found.`, 404);
    }
    return new Response(new Uint8Array(obj.bytes), {
      status: 200,
      headers: { "Content-Type": obj.contentType },
    });
  }

  // --- Apps ---
  if (path === "/api/admin/apps" && method === "GET") {
    const statusFilter = url.searchParams.get("status");
    const catFilter = url.searchParams.get("category");
    const apps = [...state.apps.values()].filter((app) => {
      if (statusFilter && app.status !== statusFilter) {
        return false;
      }
      if (catFilter && app.primaryCategory !== catFilter) {
        return false;
      }
      return true;
    });
    return okJson({ apps });
  }

  if (path === "/api/admin/apps" && method === "POST") {
    const body = (await request.json()) as Partial<AdminApp> & {
      packageName: string;
      slug: string;
    };
    const now = new Date().toISOString();
    const app: AdminApp = {
      packageName: body.packageName,
      slug: body.slug,
      status: "draft",
      rehostMode: body.rehostMode ?? "rehost",
      landingReason: body.landingReason ?? null,
      landingUrl: body.landingUrl ?? null,
      name: body.name ?? { en: body.slug },
      summary: body.summary ?? { en: "Summary" },
      description: body.description ?? { en: ["Desc"] },
      compatNotes: body.compatNotes ?? null,
      publisher: body.publisher ?? "Pub",
      homepageUrl: body.homepageUrl ?? "https://example.org",
      primaryCategory: body.primaryCategory ?? "utilities",
      searchTags: normalizeSearchTags(body.searchTags ?? []),
      capabilities: body.capabilities ?? [],
      backdropColors: body.backdropColors ?? ["#112233"],
      backdropAngle: body.backdropAngle ?? 160,
      iconScale: body.iconScale ?? 1,
      seedRank: body.seedRank ?? 100,
      editorialPin: body.editorialPin ?? null,
      githubStars: body.githubStars ?? null,
      githubStarsUpdatedAt:
        body.githubStars !== undefined && body.githubStars !== null
          ? now
          : null,
      sourceType: body.sourceType ?? "none",
      sourceConfig: body.sourceConfig ?? {},
      licenseSpdx: body.licenseSpdx ?? "MIT",
      licenseNotes: body.licenseNotes ?? null,
      approvedReleaseId: null,
      previousReleaseId: null,
      createdAt: now,
      updatedAt: now,
    };
    state.apps.set(app.packageName, app);
    pushAudit(state, actor, "app.create", "app", app.packageName, null);
    return okJson({ app }, 201);
  }

  if (path === "/api/admin/apps/search-tags" && method === "POST") {
    return handleMockBulkSearchTags(state, actor, request);
  }

  if (path === "/api/admin/apps/github-stars" && method === "POST") {
    return handleMockBulkGitHubStars(state, actor, request);
  }

  if (path.startsWith("/api/admin/apps/")) {
    return handleAppRoute(state, actor, method, path, request);
  }

  // --- Uploads ---
  if (path === "/api/admin/uploads/apk/init" && method === "POST") {
    const body = (await request.json()) as {
      sha256: string;
      sizeBytes: number;
    };
    const key = `${body.sha256}.apk`;
    const existing = state.apks.get(key);
    if (existing && existing.byteLength === body.sizeBytes) {
      return okJson({
        uploadId: "",
        key,
        sha256: body.sha256,
        alreadyExisted: true,
      });
    }
    const uploadId = `mp-${state.nextId++}`;
    state.multipartUploads.set(uploadId, { key, parts: new Map() });
    return okJson({
      uploadId,
      key,
      sha256: body.sha256,
      alreadyExisted: false,
    });
  }

  if (path.startsWith("/api/admin/uploads/apk/")) {
    const sub = path.slice("/api/admin/uploads/apk/".length).split("/");
    const sha256 = decodeURIComponent(sub[0] ?? "");
    if (sub.length === 1 && method === "PUT") {
      const bytes = new Uint8Array(await request.arrayBuffer());
      const key = `${sha256}.apk`;
      const existed = state.apks.has(key);
      state.apks.set(key, bytes);
      return okJson({
        sha256,
        r2Key: key,
        sizeBytes: bytes.byteLength,
        alreadyExisted: existed,
      });
    }
    if (sub.length === 3 && sub[1] === "parts" && method === "PUT") {
      const partNumber = Number.parseInt(sub[2], 10);
      const uploadId = url.searchParams.get("uploadId") ?? "";
      const mp = state.multipartUploads.get(uploadId);
      if (!mp) {
        return errJson("not_found", "Upload not found", 404);
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      const etag = sha256Hex(bytes).slice(0, 16);
      mp.parts.set(partNumber, { etag, bytes });
      return okJson({ partNumber, etag, sizeBytes: bytes.byteLength });
    }
    if (sub.length === 2 && sub[1] === "complete" && method === "POST") {
      const body = (await request.json()) as {
        uploadId: string;
        sizeBytes: number;
        parts: Array<{ partNumber: number; etag: string }>;
      };
      const mp = state.multipartUploads.get(body.uploadId);
      if (!mp) {
        return errJson("not_found", "Upload not found", 404);
      }
      const ordered = [...body.parts].sort(
        (a, b) => a.partNumber - b.partNumber,
      );
      let total = 0;
      const chunks: Array<Uint8Array> = [];
      for (const p of ordered) {
        const stored = mp.parts.get(p.partNumber);
        if (stored) {
          chunks.push(stored.bytes);
          total += stored.bytes.byteLength;
        }
      }
      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }
      state.apks.set(mp.key, combined);
      state.multipartUploads.delete(body.uploadId);
      return okJson({ sha256, r2Key: mp.key, sizeBytes: combined.byteLength });
    }
  }

  if (path === "/api/admin/uploads/asset" && method === "PUT") {
    const key = url.searchParams.get("key") ?? "";
    const bytes = new Uint8Array(await request.arrayBuffer());
    const contentType =
      request.headers.get("Content-Type") ?? "application/octet-stream";
    state.assetObjects.set(key, { bytes, contentType });
    return okJson({
      key,
      sha256: sha256Hex(bytes),
      sizeBytes: bytes.byteLength,
      contentType,
    });
  }

  // --- Ops routes ---
  if (path === "/api/admin/categories") {
    if (method === "GET") {
      const sorted = [...state.categories.values()].sort((a, b) =>
        a.sortOrder !== b.sortOrder
          ? a.sortOrder - b.sortOrder
          : a.id.localeCompare(b.id),
      );
      return okJson({ categories: sorted });
    }
    if (method === "POST") {
      const body = (await request.json()) as {
        id: string;
        name: { en: string };
        description?: { en: string } | null;
        sortOrder?: number;
      };
      if (state.categories.has(body.id)) {
        return errJson(
          "conflict",
          `Category "${body.id}" already exists.`,
          409,
        );
      }
      const maxOrder = [...state.categories.values()].reduce(
        (max, cat) => Math.max(max, cat.sortOrder),
        0,
      );
      const now = new Date().toISOString();
      const item: AdminCategory = {
        id: body.id,
        name: body.name,
        description: body.description ?? null,
        sortOrder: body.sortOrder ?? maxOrder + 10,
        createdAt: now,
        updatedAt: now,
      };
      state.categories.set(item.id, item);
      return okJson({ category: item }, 201);
    }
  }

  if (path.startsWith("/api/admin/categories/")) {
    const id = decodeURIComponent(path.slice("/api/admin/categories/".length));
    const existing = state.categories.get(id);
    if (!existing) {
      return errJson("not_found", `Category "${id}" not found.`, 404);
    }
    if (method === "GET") {
      return okJson({ category: existing });
    }
    if (method === "PATCH") {
      const body = (await request.json()) as {
        name?: { en: string };
        description?: { en: string } | null;
        sortOrder?: number;
      };
      const updated: AdminCategory = {
        ...existing,
        name: body.name ?? existing.name,
        description:
          body.description !== undefined
            ? body.description
            : existing.description,
        sortOrder: body.sortOrder ?? existing.sortOrder,
        updatedAt: new Date().toISOString(),
      };
      state.categories.set(id, updated);
      return okJson({ category: updated });
    }
    if (method === "DELETE") {
      const referencing = [...state.apps.values()].flatMap((app) =>
        app.primaryCategory === id ? [app.packageName] : [],
      );
      if (referencing.length > 0) {
        return errJson(
          "conflict",
          `Category "${id}" is still used by: ${referencing.join(", ")}.`,
          409,
        );
      }
      state.categories.delete(id);
      return okJson({ deleted: true, id });
    }
  }

  if (path === "/api/admin/capability-tags") {
    if (method === "GET") {
      return okJson({ capabilityTags: [...state.capabilityTags.values()] });
    }
    if (method === "POST") {
      const body = (await request.json()) as {
        tag: string;
        label: { en: string };
        minClientVersionCode: number;
      };
      const item: AdminCapabilityTag = {
        tag: body.tag,
        label: body.label,
        minClientVersionCode: body.minClientVersionCode,
        createdAt: new Date().toISOString(),
      };
      state.capabilityTags.set(item.tag, item);
      return okJson({ capabilityTag: item }, 201);
    }
  }

  if (path.startsWith("/api/admin/capability-tags/")) {
    const tag = decodeURIComponent(
      path.slice("/api/admin/capability-tags/".length),
    );
    if (method === "PATCH") {
      const existing = state.capabilityTags.get(tag);
      if (!existing) {
        return errJson("not_found", `Capability tag "${tag}" not found.`, 404);
      }
      const body = (await request.json()) as {
        label?: { en: string };
        minClientVersionCode?: number;
      };
      const updated: AdminCapabilityTag = {
        ...existing,
        label: body.label ?? existing.label,
        minClientVersionCode:
          body.minClientVersionCode ?? existing.minClientVersionCode,
      };
      state.capabilityTags.set(tag, updated);
      return okJson({ capabilityTag: updated });
    }
    if (method === "DELETE") {
      state.capabilityTags.delete(tag);
      return okJson({ deleted: true, tag });
    }
  }

  if (path === "/api/admin/overview" && method === "GET") {
    const apps = [...state.apps.values()];
    const openAlerts = state.alerts.filter((a) => a.status === "open");
    const quarantinedCount = [...state.releases.values()]
      .flat()
      .filter((r) => r.state === "quarantined").length;
    const latestPublish = state.publishHistory[0] ?? null;
    const latestMutationAt = state.auditLog[0]?.createdAt ?? null;
    return okJson({
      apps: {
        total: apps.length,
        published: apps.filter((a) => a.status === "published").length,
        draft: apps.filter((a) => a.status === "draft").length,
        delisted: apps.filter((a) => a.status === "delisted").length,
      },
      quarantinedReleasesCount: quarantinedCount,
      openAlerts: {
        total: openAlerts.length,
        critical: openAlerts.filter((a) => a.severity === "critical").length,
        warning: openAlerts.filter((a) => a.severity === "warning").length,
        info: openAlerts.filter((a) => a.severity === "info").length,
      },
      latestPublish,
      latestMutationAt,
      hasUnpublishedChanges:
        latestMutationAt !== null &&
        (!latestPublish || latestMutationAt > latestPublish.createdAt),
      crashReportsCount: state.crashReports.length,
    });
  }

  if (path === "/api/admin/crash-reports" && method === "GET") {
    const crashKind = url.searchParams.get("crashKind")?.trim() ?? "";
    const channel = url.searchParams.get("channel")?.trim() ?? "";
    const versionCodeRaw = url.searchParams.get("appVersionCode")?.trim() ?? "";
    const search = url.searchParams.get("search")?.trim().toLowerCase() ?? "";
    const since = url.searchParams.get("since")?.trim() ?? "";
    const until = url.searchParams.get("until")?.trim() ?? "";
    const limitRaw = url.searchParams.get("limit")?.trim() ?? "";
    const cursorRaw = url.searchParams.get("cursor")?.trim() ?? "";

    const filtered = state.crashReports
      .filter((item) => {
        if (crashKind.length > 0 && item.crashKind !== crashKind) {
          return false;
        }
        if (channel.length > 0 && item.channel !== channel) {
          return false;
        }
        if (
          versionCodeRaw.length > 0 &&
          item.appVersionCode !== Number.parseInt(versionCodeRaw, 10)
        ) {
          return false;
        }
        if (search.length > 0) {
          const haystack = [
            item.errorSummary,
            item.errorMessage,
            item.deviceModel ?? "",
            item.appPackageName ?? "",
          ]
            .join("\n")
            .toLowerCase();
          if (!haystack.includes(search)) {
            return false;
          }
        }
        if (since.length > 0 && item.createdAt < since) {
          return false;
        }
        if (until.length > 0 && item.createdAt > until) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmp = b.createdAt.localeCompare(a.createdAt);
        return cmp !== 0 ? cmp : b.id - a.id;
      });

    const totalCount = filtered.length;
    let paged = filtered;
    if (cursorRaw.length > 0) {
      const cursorId = Number.parseInt(cursorRaw, 10);
      const cursorIdx = filtered.findIndex((item) => item.id === cursorId);
      if (cursorIdx >= 0) {
        paged = filtered.slice(cursorIdx + 1);
      }
    }

    const limit =
      limitRaw.length > 0
        ? Number.parseInt(limitRaw, 10)
        : filtered.length || 50;
    const hasMore = paged.length > limit;
    const page = hasMore ? paged.slice(0, limit) : paged;
    const nextCursor = hasMore ? (page.at(-1)?.id ?? null) : null;

    return okJson({
      crashReports: page.map(
        ({ stackTrace: _s, logcat: _l, ...summary }) => summary,
      ),
      totalCount,
      nextCursor,
    });
  }

  if (path.startsWith("/api/admin/crash-reports/")) {
    const id = Number.parseInt(
      path.slice("/api/admin/crash-reports/".length),
      10,
    );
    const idx = state.crashReports.findIndex((item) => item.id === id);
    if (idx === -1) {
      return errJson("not_found", `Crash report ${id} not found.`, 404);
    }
    if (method === "GET") {
      return okJson({ crashReport: state.crashReports[idx] });
    }
    if (method === "DELETE") {
      state.crashReports.splice(idx, 1);
      return okJson({ deleted: true, id });
    }
  }

  if (path === "/api/admin/tokens" && method === "GET") {
    const includeRevoked = url.searchParams.get("includeRevoked") === "1";
    const tokens = [...state.validTokens.entries()].flatMap(
      ([rawToken, info]) => {
        const revoked = state.revokedTokens.has(rawToken);
        if (!includeRevoked && revoked) {
          return [];
        }
        return [
          {
            id: info.tokenId,
            actor: info.actor,
            label: null,
            createdAt: "2026-11-30T00:00:00Z",
            expiresAt: info.expiresAt,
            lastUsedAt: "2026-11-30T01:00:00Z",
            revokedAt: revoked ? "2026-11-30T02:00:00Z" : null,
            status: revoked ? "revoked" : "active",
          },
        ];
      },
    );
    return okJson({ tokens });
  }

  if (path.startsWith("/api/admin/tokens/") && method === "DELETE") {
    const tokenId = decodeURIComponent(path.slice("/api/admin/tokens/".length));
    for (const [rawToken, info] of state.validTokens.entries()) {
      if (info.tokenId === tokenId) {
        state.revokedTokens.add(rawToken);
        return okJson({ revoked: true, tokenId });
      }
    }
    return errJson("not_found", `Token "${tokenId}" not found.`, 404);
  }

  if (path === "/api/admin/client-releases") {
    if (method === "GET") {
      return okJson({ clientReleases: [...state.clientReleases.values()] });
    }
    if (method === "POST") {
      const body = (await request.json()) as Omit<
        AdminClientRelease,
        "id" | "r2Key" | "isCurrent"
      > & { setCurrent?: boolean };
      if (body.setCurrent) {
        for (const existing of state.clientReleases.values()) {
          existing.isCurrent = false;
        }
      }
      const cr: AdminClientRelease = {
        id: state.nextId++,
        versionCode: body.versionCode,
        versionName: body.versionName,
        releasedAt: body.releasedAt,
        changelog: body.changelog,
        sha256: body.sha256,
        sizeBytes: body.sizeBytes,
        minSdk: body.minSdk,
        upstreamUrl: body.upstreamUrl,
        r2Key: `${body.sha256}.apk`,
        isCurrent: body.setCurrent === true,
        minSupportedVersionCode: body.minSupportedVersionCode,
      };
      state.clientReleases.set(cr.versionCode, cr);
      return okJson({ clientRelease: cr }, 201);
    }
  }

  if (
    path.startsWith("/api/admin/client-releases/") &&
    path.endsWith("/set-current") &&
    method === "POST"
  ) {
    const vc = Number.parseInt(
      path
        .slice("/api/admin/client-releases/".length)
        .replace("/set-current", ""),
      10,
    );
    const found = state.clientReleases.get(vc);
    if (!found) {
      return errJson("not_found", "Client release not found", 404);
    }
    for (const existing of state.clientReleases.values()) {
      existing.isCurrent = existing.versionCode === vc;
    }
    return okJson({ clientRelease: found });
  }

  if (path === "/api/admin/settings/degrade") {
    if (method === "GET") {
      return okJson({
        settings: state.settings,
        activeApkBaseUrl:
          state.settings.mode === "degrade"
            ? state.settings.degradeApkBaseUrl
            : state.settings.normalApkBaseUrl,
      });
    }
    if (method === "PUT") {
      const body = (await request.json()) as Partial<StoreRuntimeSettings> & {
        reason: string;
      };
      state.settings = {
        ...state.settings,
        mode: body.mode ?? state.settings.mode,
        normalApkBaseUrl:
          body.normalApkBaseUrl ?? state.settings.normalApkBaseUrl,
        degradeApkBaseUrl:
          body.degradeApkBaseUrl ?? state.settings.degradeApkBaseUrl,
        statsUrl: body.statsUrl ?? state.settings.statsUrl,
        pagesProject:
          body.pagesProject !== undefined
            ? body.pagesProject
            : state.settings.pagesProject,
        updatedBy: actor,
        updatedAt: new Date().toISOString(),
      };
      return okJson({
        settings: state.settings,
        activeApkBaseUrl:
          state.settings.mode === "degrade"
            ? state.settings.degradeApkBaseUrl
            : state.settings.normalApkBaseUrl,
      });
    }
  }

  if (path === "/api/admin/gc" && method === "POST") {
    const body = (await request.json()) as { dryRun?: boolean };
    const dryRun = body.dryRun === true;
    const cutoffIso = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const expiredCrashes = state.crashReports
      .filter((item) => item.createdAt <= cutoffIso)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
    if (!dryRun && expiredCrashes.length > 0) {
      const expiredIds = new Set(expiredCrashes.map((item) => item.id));
      state.crashReports = state.crashReports.filter(
        (item) => !expiredIds.has(item.id),
      );
    }
    return okJson({
      dryRun,
      deletedCount: 0,
      candidates: [],
      orphanedApkKeys: [],
      prunedReleases: [],
      prunedClientReleases: [],
      prunedCatalogKeys: [],
      prunedBackupKeys: [],
      orphanedAssetKeys: [],
      prunedCrashReportsCount: expiredCrashes.length,
      prunedCrashReports: expiredCrashes.map((item) => ({
        id: item.id,
        crashKind: item.crashKind,
        errorSummary: item.errorSummary,
        createdAt: item.createdAt,
      })),
    });
  }

  if (path === "/api/admin/publish-history" && method === "GET") {
    return okJson({ history: state.publishHistory });
  }

  if (path === "/api/admin/audit-log" && method === "GET") {
    return okJson({ entries: state.auditLog });
  }

  if (path === "/api/admin/alerts" && method === "GET") {
    return okJson({ alerts: state.alerts });
  }

  if (path.startsWith("/api/admin/alerts/") && method === "PATCH") {
    const id = Number.parseInt(path.slice("/api/admin/alerts/".length), 10);
    const body = (await request.json()) as {
      status: "open" | "acknowledged" | "resolved";
    };
    const alert = state.alerts.find((a) => a.id === id);
    if (!alert) {
      return errJson("not_found", "Alert not found", 404);
    }
    alert.status = body.status;
    alert.resolvedAt =
      body.status === "resolved" ? new Date().toISOString() : null;
    return okJson({ alert });
  }

  if (path === "/api/admin/dump" && method === "GET") {
    return okJson(buildCatalogDump(state));
  }

  if (path.startsWith("/api/admin/dump/apk/") && method === "GET") {
    const sha256 = decodeURIComponent(
      path.slice("/api/admin/dump/apk/".length),
    ).toLowerCase();
    const bytes = state.apks.get(`${sha256}.apk`);
    if (!bytes) {
      return errJson("not_found", `APK ${sha256}.apk not found`, 404);
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Length": String(bytes.byteLength),
      },
    });
  }

  if (path === "/api/admin/dump/asset" && method === "GET") {
    const key = url.searchParams.get("key") ?? "";
    const asset = state.assetObjects.get(key);
    if (!asset) {
      return errJson("not_found", `Asset ${key} not found`, 404);
    }
    return new Response(new Uint8Array(asset.bytes), {
      status: 200,
      headers: {
        "Content-Type": asset.contentType,
        "Content-Length": String(asset.bytes.byteLength),
      },
    });
  }

  if (path === "/api/admin/restore/check-blobs" && method === "POST") {
    const body = (await request.json()) as RestoreCheckBlobsRequest;
    const results = body.blobs.map((spec) => {
      const bytes =
        spec.kind === "apk"
          ? state.apks.get(spec.r2Key)
          : state.assetObjects.get(spec.r2Key)?.bytes;
      if (!bytes) {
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
        sizeBytes: bytes.byteLength,
        expectedSizeBytes: spec.expectedSizeBytes,
        sizeMatches: bytes.byteLength === spec.expectedSizeBytes,
      };
    });
    const payload: RestoreCheckBlobsResponse = {
      results,
      missingCount: results.filter((r) => !r.exists || !r.sizeMatches).length,
    };
    return okJson(payload);
  }

  if (path === "/api/admin/restore" && method === "POST") {
    const body = (await request.json()) as CatalogRestoreRequest;
    if (body.catalogOnly === true && body.includeSettings === true) {
      return errJson(
        "validation_failed",
        'Field "catalogOnly" cannot be combined with "includeSettings": true.',
        400,
      );
    }
    const hasExisting =
      body.catalogOnly === true
        ? state.apps.size > 0 || state.capabilityTags.size > 0
        : state.apps.size > 0 ||
          state.clientReleases.size > 0 ||
          state.capabilityTags.size > 0 ||
          state.completions.length > 0 ||
          state.installFailures.length > 0;
    if (hasExisting && body.force !== true) {
      return errJson(
        "conflict",
        "Target catalog already contains data. Pass --force to replace it.",
        409,
      );
    }

    const restored = applyMockRestore(state, actor, body, hasExisting);
    return okJson(restored);
  }

  return errJson("not_found", `Unhandled mock route: ${method} ${path}`, 404);
}

async function handleAppRoute(
  state: MockAdminState,
  actor: string,
  method: string,
  path: string,
  request: Request,
): Promise<Response> {
  const segs = path.slice("/api/admin/apps/".length).split("/");
  const pkg = decodeURIComponent(segs[0] ?? "");
  const app = state.apps.get(pkg);
  if (!app) {
    return errJson("not_found", `App "${pkg}" not found.`, 404);
  }

  if (segs.length === 1) {
    if (method === "GET") {
      return okJson({
        app,
        certs: state.certs.get(pkg) ?? [],
        releases: state.releases.get(pkg) ?? [],
        assets: state.assets.get(pkg) ?? [],
      });
    }
    if (method === "PATCH") {
      const body = (await request.json()) as Partial<AdminApp> & {
        addSearchTags?: Array<string>;
        removeSearchTags?: Array<string>;
        reason?: string;
      };
      if (
        body.searchTags !== undefined &&
        (body.addSearchTags !== undefined ||
          body.removeSearchTags !== undefined)
      ) {
        return errJson(
          "bad_request",
          "Cannot combine searchTags with addSearchTags or removeSearchTags in the same request.",
          400,
        );
      }
      let nextSearchTags = app.searchTags;
      if (body.searchTags !== undefined) {
        nextSearchTags = normalizeSearchTags(body.searchTags);
      } else if (
        body.addSearchTags !== undefined ||
        body.removeSearchTags !== undefined
      ) {
        nextSearchTags = mergeSearchTags(app.searchTags, {
          add: body.addSearchTags,
          remove: body.removeSearchTags,
        });
      }
      const {
        addSearchTags: _add,
        removeSearchTags: _remove,
        reason,
        ...appFields
      } = body;
      const now = new Date().toISOString();
      const nextStarsUpdatedAt =
        body.githubStars === undefined
          ? app.githubStarsUpdatedAt
          : body.githubStars === null
            ? null
            : now;
      const updated: AdminApp = {
        ...app,
        ...appFields,
        githubStarsUpdatedAt: nextStarsUpdatedAt,
        searchTags: nextSearchTags,
        packageName: app.packageName,
        updatedAt: now,
      };
      state.apps.set(pkg, updated);
      pushAudit(state, actor, "app.update", "app", pkg, reason ?? null);
      return okJson({ app: updated });
    }
    if (method === "DELETE") {
      const body = (await request.json()) as { reason?: string };
      state.apps.delete(pkg);
      pushAudit(state, actor, "app.delete", "app", pkg, body.reason ?? null);
      return okJson({ deleted: true, packageName: pkg });
    }
  }

  if (segs.length === 2 && segs[1] === "status" && method === "POST") {
    const body = (await request.json()) as {
      status: AdminApp["status"];
      reason?: string;
    };
    app.status = body.status;
    app.updatedAt = new Date().toISOString();
    pushAudit(state, actor, "app.status", "app", pkg, body.reason ?? null);
    return okJson({ app });
  }

  if (segs.length === 2 && segs[1] === "certs") {
    if (method === "GET") {
      return okJson({ certs: state.certs.get(pkg) ?? [] });
    }
    if (method === "POST") {
      const body = (await request.json()) as {
        sha256Fingerprint: string;
        label: string;
        reason: string;
      };
      const cert: AdminAppCert = {
        id: state.nextId++,
        packageName: pkg,
        sha256Fingerprint: body.sha256Fingerprint.toLowerCase(),
        label: body.label,
        active: true,
        addedReason: body.reason,
        addedBy: actor,
        createdAt: new Date().toISOString(),
        revokedAt: null,
        revokedReason: null,
      };
      const list = state.certs.get(pkg) ?? [];
      list.push(cert);
      state.certs.set(pkg, list);
      return okJson({ cert }, 201);
    }
  }

  if (
    segs.length === 4 &&
    segs[1] === "certs" &&
    segs[3] === "revoke" &&
    method === "POST"
  ) {
    const certId = Number.parseInt(segs[2], 10);
    const body = (await request.json()) as { reason: string };
    const cert = (state.certs.get(pkg) ?? []).find((c) => c.id === certId);
    if (!cert) {
      return errJson("not_found", "Cert not found", 404);
    }
    cert.active = false;
    cert.revokedAt = new Date().toISOString();
    cert.revokedReason = body.reason;
    return okJson({ cert });
  }

  if (segs.length === 2 && segs[1] === "releases") {
    if (method === "GET") {
      return okJson({ releases: state.releases.get(pkg) ?? [] });
    }
    if (method === "POST") {
      const body = (await request.json()) as {
        versionCode: number | null;
        versionName: string;
        releasedAt: string;
        changelog?: { en: Array<string> } | null;
        variantsAreUserChoice?: boolean;
        validationReport?: JsonObject;
        quarantineReasons?: Array<string> | null;
        state?: AdminReleaseWithVariants["state"];
        promote?: boolean;
        allowAddCert?: {
          sha256Fingerprint: string;
          label: string;
          reason: string;
        };
        variants: Array<{
          sha256: string;
          sizeBytes: number;
          abis: Array<string>;
          minSdk: number;
          targetSdk: number;
          label?: { en: string } | null;
          note?: { en: string } | null;
          upstreamUrl: string;
        }>;
      };
      let addedCert: AdminAppCert | undefined;
      if (body.allowAddCert) {
        addedCert = {
          id: state.nextId++,
          packageName: pkg,
          sha256Fingerprint: body.allowAddCert.sha256Fingerprint,
          label: body.allowAddCert.label,
          active: true,
          addedReason: body.allowAddCert.reason,
          addedBy: actor,
          createdAt: new Date().toISOString(),
          revokedAt: null,
          revokedReason: null,
        };
        const list = state.certs.get(pkg) ?? [];
        list.push(addedCert);
        state.certs.set(pkg, list);
      }

      const relId = state.nextId++;
      const release: AdminReleaseWithVariants = {
        id: relId,
        packageName: pkg,
        versionCode: body.versionCode,
        versionName: body.versionName,
        releasedAt: body.releasedAt,
        changelog: body.changelog ?? null,
        state: body.promote ? "approved" : (body.state ?? "candidate"),
        variantsAreUserChoice: body.variantsAreUserChoice === true,
        validationReport: body.validationReport ?? {},
        quarantineReasons: body.quarantineReasons ?? null,
        promotedBy: body.promote ? actor : null,
        supersededAt: null,
        createdAt: new Date().toISOString(),
        variants: body.variants.map((v) => ({
          id: state.nextId++,
          releaseId: relId,
          sha256: v.sha256,
          sizeBytes: v.sizeBytes,
          abis: v.abis,
          minSdk: v.minSdk,
          targetSdk: v.targetSdk,
          label: v.label ?? null,
          note: v.note ?? null,
          upstreamUrl: v.upstreamUrl,
          r2Key: `${v.sha256}.apk`,
          r2Present: true,
          r2GcAfter: null,
        })),
      };
      const list = state.releases.get(pkg) ?? [];
      list.unshift(release);
      state.releases.set(pkg, list);
      if (body.promote) {
        app.previousReleaseId = app.approvedReleaseId;
        app.approvedReleaseId = release.id;
      }
      return okJson(
        { release, promoted: body.promote === true, addedCert },
        201,
      );
    }
  }

  if (
    segs.length === 4 &&
    segs[1] === "releases" &&
    segs[3] === "promote" &&
    method === "POST"
  ) {
    const releaseId = Number.parseInt(segs[2], 10);
    const rel = (state.releases.get(pkg) ?? []).find((r) => r.id === releaseId);
    if (!rel) {
      return errJson("not_found", "Release not found", 404);
    }
    const prev = app.approvedReleaseId;
    app.previousReleaseId = prev;
    app.approvedReleaseId = rel.id;
    rel.state = "approved";
    return okJson({ release: rel, previousReleaseId: prev });
  }

  if (
    segs.length === 4 &&
    segs[1] === "releases" &&
    segs[3] === "reject" &&
    method === "POST"
  ) {
    const releaseId = Number.parseInt(segs[2], 10);
    const rel = (state.releases.get(pkg) ?? []).find((r) => r.id === releaseId);
    if (!rel) {
      return errJson("not_found", "Release not found", 404);
    }
    rel.state = "rejected";
    return okJson({ release: rel });
  }

  if (segs.length === 2 && segs[1] === "rollback" && method === "POST") {
    const rolledBackReleaseId = app.approvedReleaseId ?? 0;
    const activeReleaseId = app.previousReleaseId ?? 0;
    app.approvedReleaseId = activeReleaseId;
    app.previousReleaseId = null;
    return okJson({ app, activeReleaseId, rolledBackReleaseId });
  }

  if (segs.length === 3 && segs[1] === "releases" && method === "DELETE") {
    const releaseId = Number.parseInt(segs[2], 10);
    const list = (state.releases.get(pkg) ?? []).filter(
      (r) => r.id !== releaseId,
    );
    state.releases.set(pkg, list);
    return okJson({ deleted: true, releaseId });
  }

  if (segs.length === 2 && segs[1] === "assets") {
    if (method === "GET") {
      return okJson({ assets: state.assets.get(pkg) ?? [] });
    }
    if (method === "POST") {
      const body = (await request.json()) as {
        kind: AdminAppAsset["kind"];
        sortOrder?: number;
        rawR2Key: string;
        webpSha256: string;
        thumbWebpSha256?: string | null;
        width: number;
        height: number;
        sourceUrl: string;
        rightsBasis: string;
      };
      const asset: AdminAppAsset = {
        id: state.nextId++,
        packageName: pkg,
        kind: body.kind,
        sortOrder: body.sortOrder ?? 0,
        rawR2Key: body.rawR2Key,
        webpSha256: body.webpSha256,
        thumbWebpSha256: body.thumbWebpSha256 ?? null,
        width: body.width,
        height: body.height,
        sourceUrl: body.sourceUrl,
        rightsBasis: body.rightsBasis,
        createdAt: new Date().toISOString(),
      };
      const list = state.assets.get(pkg) ?? [];
      list.push(asset);
      state.assets.set(pkg, list);
      return okJson({ asset }, 201);
    }
  }

  if (
    segs.length === 3 &&
    segs[1] === "assets" &&
    segs[2] === "reorder" &&
    method === "PATCH"
  ) {
    const body = (await request.json()) as {
      assetIds?: Array<number>;
      updates?: Array<{
        assetId: number;
        sourceUrl?: string;
        rightsBasis?: string;
      }>;
    };
    const list = state.assets.get(pkg) ?? [];
    if (body.assetIds) {
      body.assetIds.forEach((id, index) => {
        const found = list.find((a) => a.id === id);
        if (found) {
          found.sortOrder = index;
        }
      });
    }
    if (body.updates) {
      for (const patch of body.updates) {
        const found = list.find((a) => a.id === patch.assetId);
        if (found) {
          if (patch.sourceUrl !== undefined) {
            found.sourceUrl = patch.sourceUrl;
          }
          if (patch.rightsBasis !== undefined) {
            found.rightsBasis = patch.rightsBasis;
          }
        }
      }
    }
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    return okJson({ assets: list });
  }

  if (segs.length === 3 && segs[1] === "assets" && method === "DELETE") {
    const assetId = Number.parseInt(segs[2], 10);
    const list = (state.assets.get(pkg) ?? []).filter((a) => a.id !== assetId);
    state.assets.set(pkg, list);
    return okJson({ deleted: true, assetId });
  }

  return errJson("not_found", `Unhandled app route: ${method} ${path}`, 404);
}

async function handleMockBulkSearchTags(
  state: MockAdminState,
  actor: string,
  request: Request,
): Promise<Response> {
  const body = (await request.json()) as Partial<BulkUpdateSearchTagsRequest>;
  const mode: SearchTagUpdateMode = body.mode ?? "merge";
  if (mode !== "merge" && mode !== "replace") {
    return errJson("bad_request", 'mode must be "merge" or "replace".', 400);
  }
  const dryRun = body.dryRun === true;
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return errJson(
      "bad_request",
      "items must be a non-empty array of search-tag updates.",
      400,
    );
  }

  const bySlug = new Map<string, AdminApp>();
  for (const app of state.apps.values()) {
    bySlug.set(app.slug, app);
  }

  const seenPackages = new Set<string>();
  const results: Array<BulkSearchTagsResultItem> = [];
  const pendingUpdates: Array<{ app: AdminApp; nextTags: Array<string> }> = [];

  for (const item of body.items) {
    const ref = typeof item.app === "string" ? item.app.trim() : "";
    if (!ref) {
      return errJson(
        "bad_request",
        "Each item must specify a non-empty app packageName or slug.",
        400,
      );
    }
    const matched = state.apps.get(ref) ?? bySlug.get(ref);
    if (!matched) {
      results.push({
        input: ref,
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

    if (seenPackages.has(matched.packageName)) {
      return errJson(
        "bad_request",
        `Duplicate target app "${matched.packageName}" in bulk search-tags request.`,
        400,
      );
    }
    seenPackages.add(matched.packageName);

    const previousTags = normalizeSearchTags(matched.searchTags);
    const nextTags =
      mode === "replace"
        ? normalizeSearchTags(item.searchTags ?? [])
        : mergeSearchTags(previousTags, {
            add: item.searchTags,
            remove: item.removeSearchTags,
          });
    const diff = diffSearchTags(previousTags, nextTags);
    const changed = diff.changed;
    if (changed) {
      pendingUpdates.push({ app: matched, nextTags });
    }
    results.push({
      input: ref,
      packageName: matched.packageName,
      slug: matched.slug,
      status: changed ? "updated" : "unchanged",
      before: previousTags,
      after: nextTags,
      added: diff.added,
      removed: diff.removed,
    });
  }

  if (!dryRun && pendingUpdates.length > 0) {
    const now = new Date().toISOString();
    for (const update of pendingUpdates) {
      update.app.searchTags = update.nextTags;
      update.app.updatedAt = now;
      pushAudit(
        state,
        actor,
        "app.search_tags.backfill",
        "app",
        update.app.packageName,
        body.reason ?? null,
      );
    }
  }

  const response: BulkUpdateSearchTagsResponse = {
    mode,
    dryRun,
    updatedCount: results.filter((r) => r.status === "updated").length,
    unchangedCount: results.filter((r) => r.status === "unchanged").length,
    notFoundCount: results.filter((r) => r.status === "not_found").length,
    results,
  };
  return okJson(response);
}

async function handleMockBulkGitHubStars(
  state: MockAdminState,
  actor: string,
  request: Request,
): Promise<Response> {
  const body = (await request.json()) as Partial<BulkUpdateGitHubStarsRequest>;
  const dryRun = body.dryRun === true;
  if (!Array.isArray(body.items) || body.items.length === 0) {
    return errJson(
      "bad_request",
      "items must be a non-empty array of github-stars updates.",
      400,
    );
  }

  const bySlug = new Map<string, AdminApp>();
  for (const app of state.apps.values()) {
    bySlug.set(app.slug, app);
  }

  const seenPackages = new Set<string>();
  const results: Array<BulkGitHubStarsResultItem> = [];
  const pendingUpdates: Array<{ app: AdminApp; nextStars: number | null }> = [];

  for (const item of body.items) {
    const ref = typeof item.app === "string" ? item.app.trim() : "";
    if (!ref) {
      return errJson(
        "bad_request",
        "Each item must specify a non-empty app packageName or slug.",
        400,
      );
    }
    if (
      item.githubStars !== null &&
      (typeof item.githubStars !== "number" ||
        !Number.isInteger(item.githubStars) ||
        item.githubStars < 0)
    ) {
      return errJson(
        "bad_request",
        "githubStars must be null or an integer >= 0.",
        400,
      );
    }

    const matched = state.apps.get(ref) ?? bySlug.get(ref);
    if (!matched) {
      results.push({
        input: ref,
        packageName: null,
        slug: null,
        status: "not_found",
        before: null,
        after: item.githubStars,
      });
      continue;
    }

    if (seenPackages.has(matched.packageName)) {
      return errJson(
        "bad_request",
        `Duplicate target app "${matched.packageName}" in bulk github-stars request.`,
        400,
      );
    }
    seenPackages.add(matched.packageName);

    const before = matched.githubStars;
    const after = item.githubStars;
    const changed = before !== after;
    if (changed) {
      pendingUpdates.push({ app: matched, nextStars: after });
    }
    results.push({
      input: ref,
      packageName: matched.packageName,
      slug: matched.slug,
      status: changed ? "updated" : "unchanged",
      before,
      after,
    });
  }

  if (!dryRun && pendingUpdates.length > 0) {
    const now = new Date().toISOString();
    for (const update of pendingUpdates) {
      update.app.githubStars = update.nextStars;
      update.app.githubStarsUpdatedAt = update.nextStars === null ? null : now;
      update.app.updatedAt = now;
      pushAudit(
        state,
        actor,
        "app.github_stars.sync",
        "app",
        update.app.packageName,
        body.reason ?? null,
      );
    }
  }

  const response: BulkUpdateGitHubStarsResponse = {
    dryRun,
    updatedCount: results.filter((r) => r.status === "updated").length,
    unchangedCount: results.filter((r) => r.status === "unchanged").length,
    notFoundCount: results.filter((r) => r.status === "not_found").length,
    results,
  };
  return okJson(response);
}

function buildPublishBundle(
  state: MockAdminState,
  includeBackup: boolean,
): PublishBundle {
  const publishedApps = [...state.apps.values()].filter(
    (app) => app.status === "published",
  );
  const activeApkBaseUrl =
    state.settings.mode === "degrade"
      ? state.settings.degradeApkBaseUrl
      : state.settings.normalApkBaseUrl;

  const currentClient =
    [...state.clientReleases.values()].find((c) => c.isCurrent) ?? null;

  const artFiles: Array<string> = [];
  for (const key of state.assetObjects.keys()) {
    if (key.startsWith("public/art/")) {
      artFiles.push(key.slice("public/art/".length));
    }
  }

  const bundle: PublishBundle = {
    fetchedAt: new Date().toISOString(),
    settings: state.settings,
    activeApkBaseUrl,
    previousPublish: state.publishHistory[0] ?? null,
    apps: publishedApps.map((app) => ({
      package_name: app.packageName,
      slug: app.slug,
      rehost_mode: app.rehostMode,
      landing_reason_i18n: app.landingReason
        ? JSON.stringify(app.landingReason)
        : null,
      landing_url: app.landingUrl,
      name_i18n: JSON.stringify(app.name),
      summary_i18n: JSON.stringify(app.summary),
      description_i18n: JSON.stringify(app.description),
      compat_notes_i18n: app.compatNotes
        ? JSON.stringify(app.compatNotes)
        : null,
      publisher: app.publisher,
      homepage_url: app.homepageUrl,
      primary_category: app.primaryCategory,
      search_tags: JSON.stringify(app.searchTags),
      capabilities: JSON.stringify(app.capabilities),
      backdrop_colors: JSON.stringify(app.backdropColors),
      backdrop_angle: app.backdropAngle,
      icon_scale: app.iconScale,
      seed_rank: app.seedRank,
      editorial_pin: app.editorialPin,
      github_stars: app.githubStars,
      approved_release_id: app.approvedReleaseId,
      created_at: app.createdAt,
    })),
    categories: [...state.categories.values()]
      .sort((a, b) =>
        a.sortOrder !== b.sortOrder
          ? a.sortOrder - b.sortOrder
          : a.id.localeCompare(b.id),
      )
      .map((cat) => ({
        id: cat.id,
        name_i18n: JSON.stringify(cat.name),
        description_i18n: cat.description
          ? JSON.stringify(cat.description)
          : null,
        sort_order: cat.sortOrder,
      })),
    certs: [...state.certs.values()]
      .flat()
      .filter((c) => c.active)
      .map((c) => ({
        package_name: c.packageName,
        sha256_fingerprint: c.sha256Fingerprint,
      })),
    capabilityTags: [...state.capabilityTags.values()].map((t) => ({
      tag: t.tag,
      label_i18n: JSON.stringify(t.label),
      min_client_version_code: t.minClientVersionCode,
    })),
    releases: [...state.releases.values()]
      .flat()
      .filter((r) => r.state === "approved" || r.state === "superseded")
      .map((r) => ({
        id: r.id,
        package_name: r.packageName,
        version_code: r.versionCode,
        version_name: r.versionName,
        released_at: r.releasedAt,
        changelog_i18n: r.changelog ? JSON.stringify(r.changelog) : null,
        state: r.state,
        variants_are_user_choice: r.variantsAreUserChoice ? 1 : 0,
      })),
    variants: [...state.releases.values()]
      .flat()
      .flatMap((r) => r.variants)
      .map((v) => ({
        release_id: v.releaseId,
        sha256: v.sha256,
        size_bytes: v.sizeBytes,
        abis: JSON.stringify(v.abis),
        min_sdk: v.minSdk,
        target_sdk: v.targetSdk,
        label_i18n: v.label ? JSON.stringify(v.label) : null,
        note_i18n: v.note ? JSON.stringify(v.note) : null,
        upstream_url: v.upstreamUrl,
      })),
    assets: [...state.assets.values()].flat().map((a) => ({
      package_name: a.packageName,
      kind: a.kind,
      sort_order: a.sortOrder,
      webp_sha256: a.webpSha256,
      thumb_webp_sha256: a.thumbWebpSha256,
      width: a.width,
      height: a.height,
    })),
    currentClientRelease: currentClient
      ? {
          version_code: currentClient.versionCode,
          version_name: currentClient.versionName,
          released_at: currentClient.releasedAt,
          changelog_i18n: JSON.stringify(currentClient.changelog),
          sha256: currentClient.sha256,
          size_bytes: currentClient.sizeBytes,
          min_sdk: currentClient.minSdk,
          upstream_url: currentClient.upstreamUrl,
          min_supported_version_code: currentClient.minSupportedVersionCode,
        }
      : null,
    completions: state.completions,
    installFailures: state.installFailures,
    artFiles: artFiles.sort(),
  };

  if (includeBackup) {
    bundle.backup = {
      exportedAt: bundle.fetchedAt,
      catalogTables: {
        apps: publishedApps.map((app) => ({
          package_name: app.packageName,
          slug: app.slug,
        })),
      },
      analyticsTables: {
        completions: state.completions.map((c) => ({
          sha256: c.sha256,
          utc_day: c.utc_day,
          intent: c.intent,
          n: c.n,
        })),
        install_failures: state.installFailures.map((row) => ({
          package_name: row.package_name,
          sha256: row.sha256,
          utc_day: row.utc_day,
          intent: row.intent,
          reason: row.reason,
          android_release: row.android_release,
          sdk_int: row.sdk_int,
          build_info: row.build_info,
          n: row.n,
        })),
      },
    };
  }

  return bundle;
}

function buildCatalogDump(state: MockAdminState): CatalogDumpResponse {
  const categories: Array<JsonObject> = [...state.categories.values()].map(
    (c) => ({
      id: c.id,
      name_i18n: JSON.stringify(c.name),
      description_i18n: c.description ? JSON.stringify(c.description) : null,
      sort_order: c.sortOrder,
      created_at: c.createdAt,
      updated_at: c.updatedAt,
    }),
  );

  const apps: Array<JsonObject> = [...state.apps.values()].map((a) => ({
    package_name: a.packageName,
    slug: a.slug,
    status: a.status,
    rehost_mode: a.rehostMode,
    landing_reason_i18n: a.landingReason
      ? JSON.stringify(a.landingReason)
      : null,
    landing_url: a.landingUrl,
    name_i18n: JSON.stringify(a.name),
    summary_i18n: JSON.stringify(a.summary),
    description_i18n: JSON.stringify(a.description),
    compat_notes_i18n: a.compatNotes ? JSON.stringify(a.compatNotes) : null,
    publisher: a.publisher,
    homepage_url: a.homepageUrl,
    primary_category: a.primaryCategory,
    search_tags: JSON.stringify(a.searchTags),
    capabilities: JSON.stringify(a.capabilities),
    backdrop_colors: JSON.stringify(a.backdropColors),
    backdrop_angle: a.backdropAngle,
    icon_scale: a.iconScale,
    seed_rank: a.seedRank,
    editorial_pin: a.editorialPin,
    github_stars: a.githubStars,
    github_stars_updated_at: a.githubStarsUpdatedAt,
    source_type: a.sourceType,
    source_config: JSON.stringify(a.sourceConfig),
    license_spdx: a.licenseSpdx,
    license_notes: a.licenseNotes,
    approved_release_id: a.approvedReleaseId,
    previous_release_id: a.previousReleaseId,
    created_at: a.createdAt,
    updated_at: a.updatedAt,
  }));

  const app_certs: Array<JsonObject> = [...state.certs.values()]
    .flat()
    .map((c) => ({
      id: c.id,
      package_name: c.packageName,
      sha256_fingerprint: c.sha256Fingerprint,
      label: c.label,
      active: c.active ? 1 : 0,
      added_reason: c.addedReason,
      added_by: c.addedBy,
      created_at: c.createdAt,
      revoked_at: c.revokedAt,
      revoked_reason: c.revokedReason,
    }));

  const capability_tags: Array<JsonObject> = [
    ...state.capabilityTags.values(),
  ].map((t) => ({
    tag: t.tag,
    label_i18n: JSON.stringify(t.label),
    min_client_version_code: t.minClientVersionCode,
    created_at: t.createdAt,
  }));

  const allReleases = [...state.releases.values()].flat();
  const releases: Array<JsonObject> = allReleases.map((r) => ({
    id: r.id,
    package_name: r.packageName,
    version_code: r.versionCode,
    version_name: r.versionName,
    released_at: r.releasedAt,
    changelog_i18n: r.changelog ? JSON.stringify(r.changelog) : null,
    state: r.state,
    variants_are_user_choice: r.variantsAreUserChoice ? 1 : 0,
    validation_report: JSON.stringify(r.validationReport),
    quarantine_reasons: r.quarantineReasons
      ? JSON.stringify(r.quarantineReasons)
      : null,
    promoted_by: r.promotedBy,
    superseded_at: r.supersededAt,
    created_at: r.createdAt,
  }));

  const release_variants: Array<JsonObject> = allReleases
    .flatMap((r) => r.variants)
    .map((v) => ({
      id: v.id,
      release_id: v.releaseId,
      sha256: v.sha256,
      size_bytes: v.sizeBytes,
      abis: JSON.stringify(v.abis),
      min_sdk: v.minSdk,
      target_sdk: v.targetSdk,
      label_i18n: v.label ? JSON.stringify(v.label) : null,
      note_i18n: v.note ? JSON.stringify(v.note) : null,
      upstream_url: v.upstreamUrl,
      r2_key: v.r2Key,
      r2_present: v.r2Present ? 1 : 0,
      r2_gc_after: v.r2GcAfter,
    }));

  const app_assets: Array<JsonObject> = [...state.assets.values()]
    .flat()
    .map((a) => ({
      id: a.id,
      package_name: a.packageName,
      kind: a.kind,
      sort_order: a.sortOrder,
      raw_r2_key: a.rawR2Key,
      webp_sha256: a.webpSha256,
      thumb_webp_sha256: a.thumbWebpSha256,
      width: a.width,
      height: a.height,
      source_url: a.sourceUrl,
      rights_basis: a.rightsBasis,
      created_at: a.createdAt,
    }));

  const client_releases: Array<JsonObject> = [
    ...state.clientReleases.values(),
  ].map((c) => ({
    id: c.id,
    version_code: c.versionCode,
    version_name: c.versionName,
    released_at: c.releasedAt,
    changelog_i18n: JSON.stringify(c.changelog),
    sha256: c.sha256,
    size_bytes: c.sizeBytes,
    min_sdk: c.minSdk,
    upstream_url: c.upstreamUrl,
    r2_key: c.r2Key,
    is_current: c.isCurrent ? 1 : 0,
    min_supported_version_code: c.minSupportedVersionCode,
  }));

  const store_settings: Array<JsonObject> = [
    {
      key: "runtime",
      value_json: JSON.stringify({
        mode: state.settings.mode,
        normalApkBaseUrl: state.settings.normalApkBaseUrl,
        degradeApkBaseUrl: state.settings.degradeApkBaseUrl,
        statsUrl: state.settings.statsUrl,
        pagesProject: state.settings.pagesProject,
      }),
      updated_by: state.settings.updatedBy ?? "system",
      updated_at: state.settings.updatedAt ?? "2026-01-01T00:00:00.000Z",
    },
  ];

  const completions: Array<JsonObject> = state.completions.map((c) => ({
    sha256: c.sha256,
    utc_day: c.utc_day,
    intent: c.intent,
    n: c.n,
  }));

  const install_failures: Array<JsonObject> = state.installFailures.map(
    (row) => ({
      package_name: row.package_name,
      sha256: row.sha256,
      utc_day: row.utc_day,
      intent: row.intent,
      reason: row.reason,
      android_release: row.android_release,
      sdk_int: row.sdk_int,
      build_info: row.build_info,
      n: row.n,
    }),
  );

  const blobMap = new Map<string, DumpBlobEntry>();
  const addBlob = (
    kind: DumpBlobKind,
    r2Key: string,
    sha256: string | null,
  ): void => {
    const mapKey = `${kind}:${r2Key}`;
    if (blobMap.has(mapKey)) {
      return;
    }
    const apkBytes = kind === "apk" ? state.apks.get(r2Key) : undefined;
    const assetObj = kind !== "apk" ? state.assetObjects.get(r2Key) : undefined;
    const sizeBytes =
      kind === "apk"
        ? (apkBytes?.byteLength ?? null)
        : (assetObj?.bytes.byteLength ?? null);
    const exists = sizeBytes !== null;
    const contentType =
      kind === "apk"
        ? exists
          ? "application/vnd.android.package-archive"
          : null
        : (assetObj?.contentType ?? null);
    blobMap.set(mapKey, {
      kind,
      r2Key,
      localPath: dumpBlobLocalPath(kind, r2Key),
      sha256,
      sizeBytes,
      exists,
      contentType,
    });
  };

  for (const variant of allReleases.flatMap((r) => r.variants)) {
    if (variant.r2Present) {
      addBlob("apk", `${variant.sha256.toLowerCase()}.apk`, variant.sha256);
    }
  }
  for (const clientRel of state.clientReleases.values()) {
    addBlob("apk", `${clientRel.sha256.toLowerCase()}.apk`, clientRel.sha256);
  }
  for (const asset of [...state.assets.values()].flat()) {
    const webpKey = isValidArtFilename(asset.webpSha256)
      ? `public/art/${asset.webpSha256}`
      : `public/art/${asset.webpSha256}.webp`;
    const webpSha = isValidSha256(asset.webpSha256)
      ? asset.webpSha256
      : asset.webpSha256.slice(0, 64);
    addBlob("art", webpKey, webpSha);
    if (asset.thumbWebpSha256) {
      const thumbKey = isValidArtFilename(asset.thumbWebpSha256)
        ? `public/art/${asset.thumbWebpSha256}`
        : `public/art/${asset.thumbWebpSha256}.webp`;
      const thumbSha = isValidSha256(asset.thumbWebpSha256)
        ? asset.thumbWebpSha256
        : asset.thumbWebpSha256.slice(0, 64);
      addBlob("art", thumbKey, thumbSha);
    }
    if (asset.rawR2Key.startsWith("raw/")) {
      addBlob("raw", asset.rawR2Key, null);
    }
  }

  const blobs = [...blobMap.values()].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind.localeCompare(b.kind);
    }
    return a.r2Key.localeCompare(b.r2Key);
  });

  return {
    formatVersion: DUMP_FORMAT_VERSION,
    dumpedAt: new Date().toISOString(),
    catalogTables: {
      categories,
      apps,
      app_certs,
      capability_tags,
      releases,
      release_variants,
      app_assets,
      client_releases,
      store_settings,
    },
    analyticsTables: {
      completions,
      install_failures,
    },
    blobs,
  };
}

function applyMockRestore(
  state: MockAdminState,
  actor: string,
  body: CatalogRestoreRequest,
  replacedExisting: boolean,
): CatalogRestoreResponse {
  state.categories.clear();
  for (const row of body.catalogTables.categories ?? []) {
    const id = String(row.id);
    state.categories.set(id, {
      id,
      name: JSON.parse(String(row.name_i18n)) as AdminCategory["name"],
      description: row.description_i18n
        ? (JSON.parse(
            String(row.description_i18n),
          ) as AdminCategory["description"])
        : null,
      sortOrder: Number(row.sort_order ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    });
  }

  state.capabilityTags.clear();
  for (const row of body.catalogTables.capability_tags ?? []) {
    const tag = String(row.tag);
    state.capabilityTags.set(tag, {
      tag,
      label: JSON.parse(String(row.label_i18n)) as AdminCapabilityTag["label"],
      minClientVersionCode: Number(row.min_client_version_code),
      createdAt: String(row.created_at),
    });
  }

  state.apps.clear();
  for (const row of body.catalogTables.apps ?? []) {
    const packageName = String(row.package_name);
    state.apps.set(packageName, {
      packageName,
      slug: String(row.slug),
      status: String(row.status) as AdminApp["status"],
      rehostMode: String(row.rehost_mode) as AdminApp["rehostMode"],
      landingReason: row.landing_reason_i18n
        ? (JSON.parse(
            String(row.landing_reason_i18n),
          ) as AdminApp["landingReason"])
        : null,
      landingUrl: row.landing_url ? String(row.landing_url) : null,
      name: JSON.parse(String(row.name_i18n)) as AdminApp["name"],
      summary: JSON.parse(String(row.summary_i18n)) as AdminApp["summary"],
      description: JSON.parse(
        String(row.description_i18n),
      ) as AdminApp["description"],
      compatNotes: row.compat_notes_i18n
        ? (JSON.parse(String(row.compat_notes_i18n)) as AdminApp["compatNotes"])
        : null,
      publisher: String(row.publisher),
      homepageUrl: String(row.homepage_url),
      primaryCategory: String(row.primary_category),
      searchTags: JSON.parse(String(row.search_tags)) as Array<string>,
      capabilities: JSON.parse(String(row.capabilities)) as Array<string>,
      backdropColors: JSON.parse(
        String(row.backdrop_colors),
      ) as AdminApp["backdropColors"],
      backdropAngle: Number(row.backdrop_angle),
      iconScale: Number(row.icon_scale),
      seedRank: Number(row.seed_rank),
      editorialPin:
        row.editorial_pin === null || row.editorial_pin === undefined
          ? null
          : Number(row.editorial_pin),
      githubStars:
        row.github_stars === null || row.github_stars === undefined
          ? null
          : Number(row.github_stars),
      githubStarsUpdatedAt:
        typeof row.github_stars_updated_at === "string"
          ? row.github_stars_updated_at
          : null,
      sourceType: String(row.source_type) as AdminApp["sourceType"],
      sourceConfig: JSON.parse(String(row.source_config)) as JsonObject,
      licenseSpdx: String(row.license_spdx),
      licenseNotes: row.license_notes ? String(row.license_notes) : null,
      approvedReleaseId:
        row.approved_release_id === null ||
        row.approved_release_id === undefined
          ? null
          : Number(row.approved_release_id),
      previousReleaseId:
        row.previous_release_id === null ||
        row.previous_release_id === undefined
          ? null
          : Number(row.previous_release_id),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    });
  }

  state.certs.clear();
  for (const row of body.catalogTables.app_certs ?? []) {
    const pkg = String(row.package_name);
    const list = state.certs.get(pkg) ?? [];
    list.push({
      id: Number(row.id),
      packageName: pkg,
      sha256Fingerprint: String(row.sha256_fingerprint),
      label: String(row.label),
      active: Number(row.active) === 1,
      addedReason: String(row.added_reason),
      addedBy: String(row.added_by),
      createdAt: String(row.created_at),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
      revokedReason: row.revoked_reason ? String(row.revoked_reason) : null,
    });
    state.certs.set(pkg, list);
  }

  const variantsByRelease = new Map<
    number,
    AdminReleaseWithVariants["variants"]
  >();
  for (const row of body.catalogTables.release_variants ?? []) {
    const releaseId = Number(row.release_id);
    const list = variantsByRelease.get(releaseId) ?? [];
    list.push({
      id: Number(row.id),
      releaseId,
      sha256: String(row.sha256),
      sizeBytes: Number(row.size_bytes),
      abis: JSON.parse(String(row.abis)) as Array<string>,
      minSdk: Number(row.min_sdk),
      targetSdk: Number(row.target_sdk),
      label: row.label_i18n
        ? (JSON.parse(
            String(row.label_i18n),
          ) as AdminReleaseWithVariants["variants"][number]["label"])
        : null,
      note: row.note_i18n
        ? (JSON.parse(
            String(row.note_i18n),
          ) as AdminReleaseWithVariants["variants"][number]["note"])
        : null,
      upstreamUrl: String(row.upstream_url),
      r2Key: String(row.r2_key),
      r2Present: Number(row.r2_present) === 1,
      r2GcAfter: row.r2_gc_after ? String(row.r2_gc_after) : null,
    });
    variantsByRelease.set(releaseId, list);
  }

  state.releases.clear();
  for (const row of body.catalogTables.releases ?? []) {
    const pkg = String(row.package_name);
    const id = Number(row.id);
    const list = state.releases.get(pkg) ?? [];
    list.push({
      id,
      packageName: pkg,
      versionCode:
        row.version_code === null || row.version_code === undefined
          ? null
          : Number(row.version_code),
      versionName: String(row.version_name),
      releasedAt: String(row.released_at),
      changelog: row.changelog_i18n
        ? (JSON.parse(
            String(row.changelog_i18n),
          ) as AdminReleaseWithVariants["changelog"])
        : null,
      state: String(row.state) as AdminReleaseWithVariants["state"],
      variantsAreUserChoice: Number(row.variants_are_user_choice) === 1,
      validationReport: JSON.parse(
        String(row.validation_report ?? "{}"),
      ) as JsonObject,
      quarantineReasons: row.quarantine_reasons
        ? (JSON.parse(String(row.quarantine_reasons)) as Array<string>)
        : null,
      promotedBy: row.promoted_by ? String(row.promoted_by) : null,
      supersededAt: row.superseded_at ? String(row.superseded_at) : null,
      createdAt: String(row.created_at),
      variants: variantsByRelease.get(id) ?? [],
    });
    state.releases.set(pkg, list);
  }

  state.assets.clear();
  for (const row of body.catalogTables.app_assets ?? []) {
    const pkg = String(row.package_name);
    const list = state.assets.get(pkg) ?? [];
    list.push({
      id: Number(row.id),
      packageName: pkg,
      kind: String(row.kind) as AdminAppAsset["kind"],
      sortOrder: Number(row.sort_order),
      rawR2Key: String(row.raw_r2_key),
      webpSha256: String(row.webp_sha256),
      thumbWebpSha256: row.thumb_webp_sha256
        ? String(row.thumb_webp_sha256)
        : null,
      width: Number(row.width),
      height: Number(row.height),
      sourceUrl: String(row.source_url),
      rightsBasis: String(row.rights_basis),
      createdAt: String(row.created_at),
    });
    state.assets.set(pkg, list);
  }

  const catalogOnly = body.catalogOnly === true;
  let currentClientSynced = false;
  if (!catalogOnly) {
    state.clientReleases.clear();
    for (const row of body.catalogTables.client_releases ?? []) {
      const versionCode = Number(row.version_code);
      const isCurrent = Number(row.is_current) === 1;
      if (isCurrent) {
        currentClientSynced = true;
      }
      state.clientReleases.set(versionCode, {
        id: Number(row.id),
        versionCode,
        versionName: String(row.version_name),
        releasedAt: String(row.released_at),
        changelog: JSON.parse(
          String(row.changelog_i18n),
        ) as AdminClientRelease["changelog"],
        sha256: String(row.sha256),
        sizeBytes: Number(row.size_bytes),
        minSdk: Number(row.min_sdk),
        upstreamUrl: String(row.upstream_url),
        r2Key: String(row.r2_key),
        isCurrent,
        minSupportedVersionCode: Number(row.min_supported_version_code),
      });
    }
  }

  const settingsRestored = !catalogOnly && body.includeSettings === true;
  if (settingsRestored) {
    const runtimeRow = (body.catalogTables.store_settings ?? []).find(
      (row) => row.key === "runtime",
    );
    if (runtimeRow && typeof runtimeRow.value_json === "string") {
      const parsed = JSON.parse(
        runtimeRow.value_json,
      ) as Partial<StoreRuntimeSettings>;
      state.settings = {
        ...state.settings,
        mode: parsed.mode ?? state.settings.mode,
        normalApkBaseUrl:
          parsed.normalApkBaseUrl ?? state.settings.normalApkBaseUrl,
        degradeApkBaseUrl:
          parsed.degradeApkBaseUrl ?? state.settings.degradeApkBaseUrl,
        statsUrl: parsed.statsUrl ?? state.settings.statsUrl,
        pagesProject:
          parsed.pagesProject !== undefined
            ? parsed.pagesProject
            : state.settings.pagesProject,
      };
    }
  }

  if (!catalogOnly) {
    state.completions = (body.analyticsTables?.completions ?? []).map(
      (row) => ({
        sha256: String(row.sha256),
        utc_day: String(row.utc_day),
        intent: String(row.intent) as PublishCompletionRow["intent"],
        n: Number(row.n),
      }),
    );

    state.installFailures = (body.analyticsTables?.install_failures ?? []).map(
      (row) => ({
        package_name: String(row.package_name),
        sha256: String(row.sha256 ?? ""),
        utc_day: String(row.utc_day),
        intent: String(row.intent) as PublishInstallFailureRow["intent"],
        reason: String(row.reason) as PublishInstallFailureRow["reason"],
        android_release: String(row.android_release ?? ""),
        sdk_int: Number(row.sdk_int ?? 0),
        build_info: String(row.build_info ?? ""),
        n: Number(row.n),
      }),
    );
  }

  pushAudit(
    state,
    actor,
    "store.restore",
    "catalog",
    catalogOnly ? "catalog-only" : "full",
    body.reason ?? null,
  );

  const tableCounts: CatalogRestoreResponse["tableCounts"] = {
    categories: (body.catalogTables.categories ?? []).length,
    apps: (body.catalogTables.apps ?? []).length,
    app_certs: (body.catalogTables.app_certs ?? []).length,
    capability_tags: (body.catalogTables.capability_tags ?? []).length,
    releases: (body.catalogTables.releases ?? []).length,
    release_variants: (body.catalogTables.release_variants ?? []).length,
    app_assets: (body.catalogTables.app_assets ?? []).length,
  };
  if (!catalogOnly) {
    tableCounts.client_releases = (
      body.catalogTables.client_releases ?? []
    ).length;
    tableCounts.completions = (body.analyticsTables?.completions ?? []).length;
    tableCounts.install_failures = (
      body.analyticsTables?.install_failures ?? []
    ).length;
  }
  if (settingsRestored) {
    tableCounts.store_settings = (
      body.catalogTables.store_settings ?? []
    ).length;
  }

  return {
    ok: true,
    restoredAt: new Date().toISOString(),
    replacedExisting,
    settingsRestored,
    catalogOnly,
    currentClientSynced,
    tableCounts,
  };
}

function pushAudit(
  state: MockAdminState,
  actor: string,
  action: string,
  targetType: string,
  targetId: string,
  reason: string | null,
): void {
  state.auditLog.unshift({
    id: state.nextId++,
    actor,
    action,
    targetType,
    targetId,
    reason,
    diff: {},
    createdAt: new Date().toISOString(),
  });
}

function okJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errJson(error: string, message: string, status: number): Response {
  return new Response(JSON.stringify({ error, message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function isRequestObject(value: string | URL | Request): value is Request {
  return (
    typeof value === "object" &&
    value !== null &&
    "url" in value &&
    "method" in value
  );
}
