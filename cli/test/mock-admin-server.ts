import {
  DEFAULT_DEGRADE_APK_BASE_URL,
  DEFAULT_NORMAL_APK_BASE_URL,
  DEFAULT_STORE_STATS_URL,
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
  JsonObject,
  OpsAlertRecord,
  PublishBundle,
  PublishCompletionRow,
  PublishHistoryRecord,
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
  publishHistory: Array<PublishHistoryRecord>;
  auditLog: Array<AuditLogRecord>;
  alerts: Array<OpsAlertRecord>;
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
    publishHistory: [],
    auditLog: [],
    alerts: [],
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
    stdout: (line) => stdoutLines.push(line),
    stderr: (line) => stderrLines.push(line),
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

  // /auth/cli loopback redirect
  if (path === "/auth/cli" && method === "GET") {
    const stateParam = url.searchParams.get("state") ?? "";
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    const code = `tshop_code_${state.nextId++}`;
    state.authCodes.set(code, {
      state: stateParam,
      actor: "dev@localhost",
      used: false,
    });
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
      searchTags: body.searchTags ?? [],
      capabilities: body.capabilities ?? [],
      backdropColors: body.backdropColors ?? ["#112233"],
      backdropAngle: body.backdropAngle ?? 160,
      iconScale: body.iconScale ?? 1,
      seedRank: body.seedRank ?? 100,
      editorialPin: body.editorialPin ?? null,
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

  if (path.startsWith("/api/admin/capability-tags/") && method === "DELETE") {
    const tag = decodeURIComponent(
      path.slice("/api/admin/capability-tags/".length),
    );
    state.capabilityTags.delete(tag);
    return okJson({ deleted: true, tag });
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
    return okJson({
      dryRun: body.dryRun === true,
      deletedCount: 0,
      candidates: [],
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
        reason?: string;
      };
      const updated: AdminApp = {
        ...app,
        ...body,
        packageName: app.packageName,
        updatedAt: new Date().toISOString(),
      };
      state.apps.set(pkg, updated);
      pushAudit(state, actor, "app.update", "app", pkg, body.reason ?? null);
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

  if (segs.length === 3 && segs[1] === "assets" && method === "DELETE") {
    const assetId = Number.parseInt(segs[2], 10);
    const list = (state.assets.get(pkg) ?? []).filter((a) => a.id !== assetId);
    state.assets.set(pkg, list);
    return okJson({ deleted: true, assetId });
  }

  return errJson("not_found", `Unhandled app route: ${method} ${path}`, 404);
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
      },
    };
  }

  return bundle;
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
