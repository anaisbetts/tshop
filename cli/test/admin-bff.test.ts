import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "@tshop/shared";
import {
  classifyTargetEnvironment,
  startAdminBffServer,
} from "../src/admin/server";
import type { AdminBffServerHandle } from "../src/admin/server";
import { resolveAdminTargetUrl } from "../src/commands/admin";
import { DEFAULT_LOCAL_ADMIN_URL } from "../src/config";
import { createMockAdminHarness } from "./mock-admin-server";

const TEST_TOKEN = "tshop_cli_bff_test_token";
const REMOTE_URL = "http://127.0.0.1:8787";
const CERT_SHA = "e".repeat(64);
const APK_BYTES = new TextEncoder().encode("PK\u0003\u0004bff-apk-bytes");
const APK_SHA = sha256Hex(APK_BYTES);

let tempDir: string;
let serverHandle: AdminBffServerHandle | null = null;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "tshop-admin-bff-"));
});

afterEach(async () => {
  if (serverHandle) {
    serverHandle.stop();
    serverHandle = null;
  }
  await rm(tempDir, { recursive: true, force: true });
});

describe("tshop admin local Bun BFF server", () => {
  it("classifies dev, staging, and prod target URLs accurately", () => {
    expect(classifyTargetEnvironment("http://127.0.0.1:8787")).toBe("dev");
    expect(classifyTargetEnvironment("http://localhost:8787")).toBe("dev");
    expect(classifyTargetEnvironment("https://staging.tshop.dev")).toBe(
      "staging",
    );
    expect(classifyTargetEnvironment("https://tshop.dev")).toBe("prod");
  });

  it("defaults tshop admin to local dev unless --url or TSHOP_URL is explicitly set", () => {
    expect(resolveAdminTargetUrl({}, {})).toBe(DEFAULT_LOCAL_ADMIN_URL);
    expect(
      resolveAdminTargetUrl({}, { TSHOP_URL: "https://staging.tshop.dev/" }),
    ).toBe("https://staging.tshop.dev");
    expect(
      resolveAdminTargetUrl(
        { url: "https://tshop.dev/" },
        { TSHOP_URL: "https://staging.tshop.dev" },
      ),
    ).toBe("https://tshop.dev");
  });

  it("enforces Host, Origin, Sec-Fetch-Site, and X-Tshop-Local-Token guards", async () => {
    const { fetchFn } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const staticDir = join(tempDir, "dist-admin");
    await mkdir(staticDir, { recursive: true });
    await writeFile(
      join(staticDir, "index.html"),
      "<!doctype html><html><head><title>Admin</title></head><body><div id='root'></div></body></html>",
      "utf8",
    );

    serverHandle = startAdminBffServer({
      targetUrl: REMOTE_URL,
      port: 0,
      configDir: join(tempDir, "cfg"),
      cwd: tempDir,
      env: {},
      staticDir,
      explicitToken: TEST_TOKEN,
      fetchFn,
      runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "missing" }),
    });

    // 1. Serves index.html with injected local session token meta tag (and SPA fallback).
    const indexRes = await fetch(`${serverHandle.url}/apps`);
    expect(indexRes.status).toBe(200);
    const indexHtml = await indexRes.text();
    expect(indexHtml).toContain(
      `<meta name="tshop-local-token" content="${serverHandle.localSessionToken}" />`,
    );

    // 2. Rejects cross-origin requests on /local-api/*.
    const badOrigin = await fetch(`${serverHandle.url}/local-api/session`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(badOrigin.status).toBe(403);

    // 3. Rejects cross-site Sec-Fetch-Site header.
    const badSite = await fetch(`${serverHandle.url}/local-api/session`, {
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(badSite.status).toBe(403);

    // 4. Rejects mutating requests missing X-Tshop-Local-Token.
    const missingToken = await fetch(
      `${serverHandle.url}/local-api/auth/logout`,
      {
        method: "POST",
      },
    );
    expect(missingToken.status).toBe(403);

    // 5. GET /local-api/session succeeds and reports authenticated session + buildTools status.
    const sessionRes = await fetch(`${serverHandle.url}/local-api/session`);
    expect(sessionRes.status).toBe(200);
    const session = (await sessionRes.json()) as {
      environment: string;
      authenticated: boolean;
      actor: string;
      localSessionToken: string;
      buildTools: { ok: boolean };
    };
    expect(session.environment).toBe("dev");
    expect(session.authenticated).toBe(true);
    expect(session.actor).toBe("ops@tshop.example");
    expect(session.localSessionToken).toBe(serverHandle.localSessionToken);
    expect(session.buildTools.ok).toBe(false);
  });

  it("handles in-UI loopback login/logout, authenticated proxy, art proxy, and SSE publish workflow", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const configDir = join(tempDir, "cfg");
    const staticDir = join(tempDir, "dist-admin");
    await mkdir(staticDir, { recursive: true });

    // Seed a publishable app & art file.
    const artBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const artSha = sha256Hex(artBytes);
    state.apks.set(`${APK_SHA}.apk`, APK_BYTES);
    state.assetObjects.set(`public/art/${artSha}.webp`, {
      bytes: artBytes,
      contentType: "image/webp",
    });
    state.apps.set("org.example.bff", {
      packageName: "org.example.bff",
      slug: "bff-app",
      status: "published",
      rehostMode: "rehost",
      landingReason: null,
      landingUrl: null,
      name: { en: "BFF App" },
      summary: { en: "Local BFF test app" },
      description: { en: ["Paragraph 1"] },
      compatNotes: null,
      publisher: "BFF Org",
      homepageUrl: "https://example.org",
      primaryCategory: "emulators",
      searchTags: ["bff"],
      capabilities: [],
      backdropColors: ["#112233", "#223344"],
      backdropAngle: 160,
      iconScale: 1,
      seedRank: 10,
      editorialPin: null,
      githubStars: null,
      githubStarsUpdatedAt: null,
      sourceType: "none",
      sourceConfig: {},
      licenseSpdx: "MIT",
      licenseNotes: null,
      approvedReleaseId: 55,
      previousReleaseId: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    state.certs.set("org.example.bff", [
      {
        id: 1,
        packageName: "org.example.bff",
        sha256Fingerprint: CERT_SHA,
        label: "Primary",
        active: true,
        addedReason: "Init",
        addedBy: "ops",
        createdAt: "2026-11-01T00:00:00.000Z",
        revokedAt: null,
        revokedReason: null,
      },
    ]);
    state.releases.set("org.example.bff", [
      {
        id: 55,
        packageName: "org.example.bff",
        versionCode: 1,
        versionName: "1.0.0",
        releasedAt: "2026-11-01T00:00:00.000Z",
        changelog: { en: ["Initial"] },
        state: "approved",
        variantsAreUserChoice: false,
        validationReport: {},
        quarantineReasons: null,
        promotedBy: "ops",
        supersededAt: null,
        createdAt: "2026-11-01T00:00:00.000Z",
        variants: [
          {
            id: 56,
            releaseId: 55,
            sha256: APK_SHA,
            sizeBytes: APK_BYTES.byteLength,
            abis: ["arm64-v8a"],
            minSdk: 24,
            targetSdk: 34,
            label: null,
            note: null,
            upstreamUrl: "https://example.org/app.apk",
            r2Key: `${APK_SHA}.apk`,
            r2Present: true,
            r2GcAfter: null,
          },
        ],
      },
    ]);
    state.assets.set("org.example.bff", [
      {
        id: 77,
        packageName: "org.example.bff",
        kind: "icon",
        sortOrder: 0,
        rawR2Key: `raw/icon-${artSha}.png`,
        webpSha256: artSha,
        thumbWebpSha256: null,
        width: 512,
        height: 512,
        sourceUrl: "https://example.org/icon.png",
        rightsBasis: "upstream",
        createdAt: "2026-11-01T00:00:00.000Z",
      },
    ]);

    serverHandle = startAdminBffServer({
      targetUrl: REMOTE_URL,
      port: 0,
      configDir,
      cwd: tempDir,
      env: {},
      staticDir,
      fetchFn,
      runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "missing" }),
    });

    const tokenHeaders = {
      "X-Tshop-Local-Token": serverHandle.localSessionToken,
    };

    // 1. Start in-UI login -> follow /auth/cli redirect -> hit /callback.
    const loginStart = await fetch(`${serverHandle.url}/local-api/auth/login`, {
      method: "POST",
      headers: tokenHeaders,
    });
    expect(loginStart.status).toBe(200);
    const { loginUrl } = (await loginStart.json()) as { loginUrl: string };
    const authRedirect = await fetchFn(loginUrl);
    expect(authRedirect.status).toBe(302);
    const callbackLocation = authRedirect.headers.get("Location")!;
    const cbRes = await fetch(callbackLocation, { redirect: "manual" });
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("Location")).toBe("/");

    // 2. Proxy GET /local-api/proxy/overview returns remote Admin API overview.
    const overviewRes = await fetch(
      `${serverHandle.url}/local-api/proxy/overview`,
    );
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      apps: { published: number };
      crashReportsCount: number;
    };
    expect(overview.apps.published).toBe(1);
    expect(overview.crashReportsCount).toBe(0);

    // 2b. Proxy crash reports list, detail, and delete through /local-api/proxy/crash-reports.
    state.crashReports.push({
      id: 7,
      crashKind: "flutter",
      errorSummary: "StateError: Bad state",
      errorMessage: "StateError: Bad state",
      hasStackTrace: true,
      hasLogcat: true,
      logcatBytes: 24,
      logcatSource: "pservice_root",
      appVersionName: "0.3.0",
      appVersionCode: 120,
      appPackageName: "dev.anais.tshop",
      channel: "release",
      platform: "android",
      androidSdkInt: 33,
      deviceManufacturer: "AYN",
      deviceModel: "AYN Thor",
      deviceBoard: "kalama",
      supportedAbis: ["arm64-v8a"],
      hasPServiceBridge: true,
      occurredAt: "2026-12-07T22:00:00Z",
      createdAt: "2026-12-07T22:00:01Z",
      stackTrace: "#0 main",
      logcat: "=== app logcat ===\nboom",
    });
    const crashesRes = await fetch(
      `${serverHandle.url}/local-api/proxy/crash-reports`,
    );
    expect(crashesRes.status).toBe(200);
    const crashesJson = (await crashesRes.json()) as {
      crashReports: Array<{ id: number; logcatSource: string }>;
      totalCount: number;
    };
    expect(crashesJson.totalCount).toBe(1);
    expect(crashesJson.crashReports[0]).toMatchObject({
      id: 7,
      logcatSource: "pservice_root",
    });

    const crashDetailRes = await fetch(
      `${serverHandle.url}/local-api/proxy/crash-reports/7`,
    );
    expect(crashDetailRes.status).toBe(200);
    const crashDetail = (await crashDetailRes.json()) as {
      crashReport: { logcat: string };
    };
    expect(crashDetail.crashReport.logcat).toContain("boom");

    const crashDeleteRes = await fetch(
      `${serverHandle.url}/local-api/proxy/crash-reports/7`,
      { method: "DELETE", headers: tokenHeaders },
    );
    expect(crashDeleteRes.status).toBe(200);
    expect(state.crashReports).toHaveLength(0);

    // 3. Authenticated artwork proxy returns WebP bytes.
    const artRes = await fetch(
      `${serverHandle.url}/local-api/art/${artSha}.webp`,
    );
    expect(artRes.status).toBe(200);
    expect(new Uint8Array(await artRes.arrayBuffer())).toEqual(artBytes);

    // 4. Publish preflight returns 6 passing invariants & shelf preview.
    const preflightRes = await fetch(
      `${serverHandle.url}/local-api/publish/preflight`,
    );
    expect(preflightRes.status).toBe(200);
    const preflight = (await preflightRes.json()) as {
      ok: boolean;
      invariants: Array<{ ok: boolean }>;
      entryCount: number;
    };
    expect(preflight.ok).toBe(true);
    expect(preflight.invariants).toHaveLength(6);
    expect(preflight.entryCount).toBe(1);

    // 5. Run publish SSE task and read SSE stream to completion.
    const runRes = await fetch(`${serverHandle.url}/local-api/publish/run`, {
      method: "POST",
      headers: { ...tokenHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ backup: false }),
    });
    expect(runRes.status).toBe(202);
    const { taskId } = (await runRes.json()) as { taskId: string };

    const sseRes = await fetch(
      `${serverHandle.url}/local-api/tasks/${taskId}/events`,
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("Content-Type")).toContain("text/event-stream");
    const sseText = await sseRes.text();
    expect(sseText).toContain("event: done");
    expect(state.publishHistory.length).toBe(1);

    // 6. Logout revokes and removes local credentials.
    const logoutRes = await fetch(`${serverHandle.url}/local-api/auth/logout`, {
      method: "POST",
      headers: tokenHeaders,
    });
    expect(logoutRes.status).toBe(200);
    const logoutJson = (await logoutRes.json()) as {
      ok: boolean;
      removedLocal: boolean;
    };
    expect(logoutJson.ok).toBe(true);
    expect(logoutJson.removedLocal).toBe(true);
  });
});
