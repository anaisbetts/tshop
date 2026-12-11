import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "@tshop/shared";
import type { CatalogDumpManifest } from "@tshop/shared";
import { createMockAdminHarness, runCliCapture } from "./mock-admin-server";
import type { MockAdminState } from "./mock-admin-server";

const SOURCE_URL = "http://127.0.0.1:8787";
const TARGET_URL = "http://127.0.0.1:8788";
const TEST_TOKEN = "tshop_cli_dump_restore_test";

const CERT_SHA = "c".repeat(64);
const APK_V1_BYTES = new TextEncoder().encode("PK\u0003\u0004apk-v1-bytes");
const APK_V1_SHA = sha256Hex(APK_V1_BYTES);
const APK_V2_BYTES = new TextEncoder().encode(
  "PK\u0003\u0004apk-v2-bytes-updated",
);
const APK_V2_SHA = sha256Hex(APK_V2_BYTES);
const CLIENT_APK_BYTES = new TextEncoder().encode(
  "PK\u0003\u0004tshop-client-v1",
);
const CLIENT_APK_SHA = sha256Hex(CLIENT_APK_BYTES);

const ICON_WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x20]);
const ICON_WEBP_SHA = sha256Hex(ICON_WEBP_BYTES);
const SHOT_WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x30, 0x40]);
const SHOT_WEBP_SHA = sha256Hex(SHOT_WEBP_BYTES);
const THUMB_WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x50, 0x60]);
const THUMB_WEBP_SHA = sha256Hex(THUMB_WEBP_BYTES);
const RAW_ICON_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xaa, 0xbb]);
const RAW_ICON_SHA = sha256Hex(RAW_ICON_BYTES);
const RAW_SHOT_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xcc, 0xdd]);

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "tshop-cli-dump-restore-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("tshop store dump & restore CLI commands", () => {
  it("dumps the full catalog, analytics, images, and APKs, then performs zero-download in-place incremental sync and --from reuse", async () => {
    const source = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedSampleCatalog(source.state);

    const dumpDir = join(tempDir, "dump-v1");
    const first = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );

    expect(first.exitCode).toBe(0);
    const firstSummary = JSON.parse(first.stdout) as {
      dryRun: boolean;
      blobs: {
        total: number;
        downloaded: number;
        reusedInPlace: number;
        reusedFromPrev: number;
      };
      tableCounts: Record<string, number>;
    };
    expect(firstSummary.dryRun).toBe(false);
    expect(firstSummary.blobs.total).toBe(7);
    expect(firstSummary.blobs.downloaded).toBe(7);
    expect(firstSummary.blobs.reusedInPlace).toBe(0);
    expect(firstSummary.tableCounts.apps).toBe(1);
    expect(firstSummary.tableCounts.completions).toBe(1);

    // Verify files written on disk including SHA-256 recorded for raw assets.
    const manifest = JSON.parse(
      await readFile(join(dumpDir, "manifest.json"), "utf8"),
    ) as CatalogDumpManifest;
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.blobs).toHaveLength(7);
    const rawIconEntry = manifest.blobs.find(
      (b) => b.r2Key === "raw/icon-orig.png",
    );
    expect(rawIconEntry?.sha256).toBe(RAW_ICON_SHA);
    expect(
      new Uint8Array(
        await readFile(join(dumpDir, `blobs/apks/${APK_V1_SHA}.apk`)),
      ),
    ).toEqual(APK_V1_BYTES);

    // Second in-place dump with no server changes downloads ZERO blobs.
    source.state.requests.length = 0;
    const second = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );

    expect(second.exitCode).toBe(0);
    const secondSummary = JSON.parse(second.stdout) as {
      blobs: { downloaded: number; reusedInPlace: number };
    };
    expect(secondSummary.blobs.downloaded).toBe(0);
    expect(secondSummary.blobs.reusedInPlace).toBe(7);
    const downloadRequests = source.state.requests.filter(
      (r) =>
        r.path.startsWith("/api/admin/dump/apk/") ||
        r.path === "/api/admin/dump/asset",
    );
    expect(downloadRequests).toHaveLength(0);

    // Add a new release APK on the server, then dump into a NEW directory using --from.
    source.state.apks.set(`${APK_V2_SHA}.apk`, APK_V2_BYTES);
    const appReleases = source.state.releases.get("org.example.emu") ?? [];
    appReleases.push({
      id: 20,
      packageName: "org.example.emu",
      versionCode: 200,
      versionName: "2.0.0",
      releasedAt: "2026-12-01T00:00:00.000Z",
      changelog: { en: ["v2 update"] },
      state: "approved",
      variantsAreUserChoice: false,
      validationReport: {},
      quarantineReasons: null,
      promotedBy: "ops@tshop.example",
      supersededAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      variants: [
        {
          id: 102,
          releaseId: 20,
          sha256: APK_V2_SHA,
          sizeBytes: APK_V2_BYTES.byteLength,
          abis: ["arm64-v8a"],
          minSdk: 26,
          targetSdk: 35,
          label: null,
          note: null,
          upstreamUrl: "https://example.org/v2.apk",
          r2Key: `${APK_V2_SHA}.apk`,
          r2Present: true,
          r2GcAfter: null,
        },
      ],
    });
    const app = source.state.apps.get("org.example.emu");
    if (app) {
      app.previousReleaseId = 10;
      app.approvedReleaseId = 20;
    }

    source.state.requests.length = 0;
    const dumpDirV2 = join(tempDir, "dump-v2");
    const incrementalFrom = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDirV2,
        "--from",
        dumpDir,
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );

    expect(incrementalFrom.exitCode).toBe(0);
    const fromSummary = JSON.parse(incrementalFrom.stdout) as {
      blobs: {
        total: number;
        downloaded: number;
        reusedFromPrev: number;
      };
    };
    expect(fromSummary.blobs.total).toBe(8);
    expect(fromSummary.blobs.reusedFromPrev).toBe(7);
    expect(fromSummary.blobs.downloaded).toBe(1);

    const v2Downloads = source.state.requests.filter(
      (r) =>
        r.path.startsWith("/api/admin/dump/apk/") ||
        r.path === "/api/admin/dump/asset",
    );
    expect(v2Downloads).toEqual([
      { method: "GET", path: `/api/admin/dump/apk/${APK_V2_SHA}` },
    ]);
    expect(
      new Uint8Array(
        await readFile(join(dumpDirV2, `blobs/apks/${APK_V2_SHA}.apk`)),
      ),
    ).toEqual(APK_V2_BYTES);
    expect(
      new Uint8Array(
        await readFile(join(dumpDirV2, `blobs/apks/${APK_V1_SHA}.apk`)),
      ),
    ).toEqual(APK_V1_BYTES);
  });

  it("supports --verify (re-downloads corrupted same-size blobs), --prune, --allow-missing, and --dry-run", async () => {
    const source = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedSampleCatalog(source.state);

    const dumpDir = join(tempDir, "dump-verify");

    // Dry-run should not create any files or download blobs.
    const dryRes = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
        "--dry-run",
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(dryRes.exitCode).toBe(0);
    const drySummary = JSON.parse(dryRes.stdout) as {
      dryRun: boolean;
      blobs: { downloaded: number };
    };
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.blobs.downloaded).toBe(7);
    expect(await pathExists(dumpDir)).toBe(false);

    // Perform actual dump.
    const dumpRes = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(dumpRes.exitCode).toBe(0);

    // Corrupt an existing APK in-place with the EXACT same byte length, and drop a stale blob file.
    const apkFile = join(dumpDir, `blobs/apks/${APK_V1_SHA}.apk`);
    const corrupted = new Uint8Array(APK_V1_BYTES.byteLength).fill(0x58);
    await writeFile(apkFile, corrupted);
    const staleFile = join(dumpDir, "blobs/apks/stale-unused.apk");
    await writeFile(staleFile, new Uint8Array([1, 2, 3]));

    // With --verify and --prune: detects corruption, re-downloads APK_V1, and prunes stale file.
    const verifyRes = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
        "--verify",
        "--prune",
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(verifyRes.exitCode).toBe(0);
    const verifySummary = JSON.parse(verifyRes.stdout) as {
      blobs: { downloaded: number; reusedInPlace: number; pruned: number };
    };
    expect(verifySummary.blobs.downloaded).toBe(1);
    expect(verifySummary.blobs.reusedInPlace).toBe(6);
    expect(verifySummary.blobs.pruned).toBe(1);
    expect(new Uint8Array(await readFile(apkFile))).toEqual(APK_V1_BYTES);
    expect(await pathExists(staleFile)).toBe(false);

    // Remove an R2 object on server: dump fails by default, succeeds with --allow-missing.
    source.state.assetObjects.delete("raw/shot-orig.png");
    const failMissing = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        join(tempDir, "dump-missing"),
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(failMissing.exitCode).toBe(1);
    expect(failMissing.stderr).toContain("raw:raw/shot-orig.png");

    const allowMissingRes = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        join(tempDir, "dump-missing"),
        "--allow-missing",
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(allowMissingRes.exitCode).toBe(0);
    const allowSummary = JSON.parse(allowMissingRes.stdout) as {
      blobs: { downloaded: number; missingInR2: number };
    };
    expect(allowSummary.blobs.missingInR2).toBe(1);
    expect(allowSummary.blobs.downloaded).toBe(6);
  });

  it("restores blobs and D1 tables into a target store, enforces --force, skips existing R2 blobs, and verifies local files", async () => {
    const source = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedSampleCatalog(source.state);
    source.state.settings.normalApkBaseUrl = "https://prod.example/apk";

    const dumpDir = join(tempDir, "dump-for-restore");
    const dumpRes = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(dumpRes.exitCode).toBe(0);

    const target = createMockAdminHarness({ cliToken: TEST_TOKEN });
    target.state.settings.normalApkBaseUrl = "https://staging.example/apk";

    // Dry-run restore checks target R2 without uploading or mutating target D1.
    const dryRestore = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
        "--dry-run",
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(dryRestore.exitCode).toBe(0);
    const dryRestoreSummary = JSON.parse(dryRestore.stdout) as {
      dryRun: boolean;
      blobs: { uploaded: number; skippedExisting: number };
      restore: null;
    };
    expect(dryRestoreSummary.dryRun).toBe(true);
    expect(dryRestoreSummary.blobs.uploaded).toBe(7);
    expect(dryRestoreSummary.restore).toBeNull();
    expect(target.state.apps.size).toBe(0);
    expect(target.state.apks.size).toBe(0);

    // Real restore into empty target uploads all blobs and restores catalog + completions,
    // leaving target store_settings untouched by default.
    const restoreRes = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
        "--reason",
        "Seed staging from prod",
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(restoreRes.exitCode).toBe(0);
    const restoreSummary = JSON.parse(restoreRes.stdout) as {
      blobs: { uploaded: number; skippedExisting: number };
      restore: {
        ok: true;
        settingsRestored: boolean;
        tableCounts: Record<string, number>;
      };
    };
    expect(restoreSummary.blobs.uploaded).toBe(7);
    expect(restoreSummary.blobs.skippedExisting).toBe(0);
    expect(restoreSummary.restore.settingsRestored).toBe(false);
    expect(target.state.apps.get("org.example.emu")?.approvedReleaseId).toBe(
      10,
    );
    expect(target.state.completions).toEqual(source.state.completions);
    expect(target.state.apks.get(`${APK_V1_SHA}.apk`)).toEqual(APK_V1_BYTES);
    expect(target.state.apks.get(`${CLIENT_APK_SHA}.apk`)).toEqual(
      CLIENT_APK_BYTES,
    );
    expect(target.state.assetObjects.get("raw/icon-orig.png")?.bytes).toEqual(
      RAW_ICON_BYTES,
    );
    expect(target.state.settings.normalApkBaseUrl).toBe(
      "https://staging.example/apk",
    );

    // Re-running restore without --force fails with 409 conflict and skips re-uploading blobs.
    target.state.requests.length = 0;
    const conflictRes = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(conflictRes.exitCode).toBe(1);
    expect(conflictRes.stderr).toContain("conflict");
    const conflictUploads = target.state.requests.filter((r) =>
      r.path.startsWith("/api/admin/uploads/"),
    );
    expect(conflictUploads).toHaveLength(0);

    // With --force --include-settings: succeeds, uploads 0 existing blobs, and overwrites settings.
    target.state.requests.length = 0;
    const forcedRes = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
        "--force",
        "--include-settings",
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(forcedRes.exitCode).toBe(0);
    const forcedSummary = JSON.parse(forcedRes.stdout) as {
      blobs: { uploaded: number; skippedExisting: number };
      restore: { settingsRestored: boolean; replacedExisting: boolean };
    };
    expect(forcedSummary.blobs.uploaded).toBe(0);
    expect(forcedSummary.blobs.skippedExisting).toBe(7);
    expect(forcedSummary.restore.settingsRestored).toBe(true);
    expect(forcedSummary.restore.replacedExisting).toBe(true);
    expect(target.state.settings.normalApkBaseUrl).toBe(
      "https://prod.example/apk",
    );

    // Corrupt a local blob with same byte size: --verify rejects before contacting server.
    target.state.requests.length = 0;
    await writeFile(
      join(dumpDir, `blobs/apks/${APK_V1_SHA}.apk`),
      new Uint8Array(APK_V1_BYTES.byteLength).fill(0x42),
    );
    const badVerifyRes = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
        "--force",
        "--verify",
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(badVerifyRes.exitCode).toBe(1);
    expect(badVerifyRes.stderr).toContain("SHA-256 mismatch");
    expect(target.state.requests).toHaveLength(0);
  });

  it("supports --catalog-only restore, skipping client-only APKs and preserving target client releases, settings, and analytics", async () => {
    const source = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedSampleCatalog(source.state);
    source.state.settings.normalApkBaseUrl = "https://staging.tshop.dev/apk";

    const dumpDir = join(tempDir, "dump-for-catalog-only");
    const dumpRes = await runCliCapture(
      [
        "--json",
        "--url",
        SOURCE_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "dump",
        dumpDir,
      ],
      { fetch: source.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(dumpRes.exitCode).toBe(0);

    // Seed target prod with its own client release, settings, and analytics.
    const target = createMockAdminHarness({ cliToken: TEST_TOKEN });
    const prodClientSha = "f".repeat(64);
    target.state.settings.normalApkBaseUrl = "https://tshop.dev/apk";
    target.state.clientReleases.set(500, {
      id: 99,
      versionCode: 500,
      versionName: "0.4.0",
      releasedAt: "2026-12-08T00:00:00.000Z",
      changelog: { en: ["Prod client"] },
      sha256: prodClientSha,
      sizeBytes: 1234,
      minSdk: 28,
      upstreamUrl:
        "https://github.com/anaisbetts/tshop/releases/download/v0.4.0/tshop-v0.4.0.apk",
      r2Key: `${prodClientSha}.apk`,
      isCurrent: true,
      minSupportedVersionCode: 400,
    });
    target.state.completions.push({
      sha256: prodClientSha,
      utc_day: "2026-12-08",
      intent: "install",
      n: 777,
    });

    // Reject combining --catalog-only with --include-settings.
    const badCombo = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
        "--force",
        "--catalog-only",
        "--include-settings",
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(badCombo.exitCode).toBe(2);

    // Run catalog-only restore.
    const restoreRes = await runCliCapture(
      [
        "--json",
        "--url",
        TARGET_URL,
        "--token",
        TEST_TOKEN,
        "store",
        "restore",
        dumpDir,
        "--force",
        "--catalog-only",
        "--reason",
        "Sync staging catalog",
      ],
      { fetch: target.fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(restoreRes.exitCode).toBe(0);

    const summary = JSON.parse(restoreRes.stdout) as {
      catalogOnly: boolean;
      blobs: {
        total: number;
        uploaded: number;
        skippedClientOnlyApks: number;
      };
      restore: {
        ok: true;
        catalogOnly: boolean;
        settingsRestored: boolean;
        currentClientSynced: boolean;
      };
    };
    expect(summary.catalogOnly).toBe(true);
    // 7 blobs total in dump -> 1 client-only APK skipped -> 6 uploaded (1 app APK + 3 art + 2 raw).
    expect(summary.blobs.total).toBe(6);
    expect(summary.blobs.uploaded).toBe(6);
    expect(summary.blobs.skippedClientOnlyApks).toBe(1);
    expect(summary.restore.catalogOnly).toBe(true);
    expect(summary.restore.settingsRestored).toBe(false);
    expect(summary.restore.currentClientSynced).toBe(false);

    // Staging client APK was NOT uploaded to prod R2; app APK WAS uploaded.
    expect(target.state.apks.has(`${CLIENT_APK_SHA}.apk`)).toBe(false);
    expect(target.state.apks.get(`${APK_V1_SHA}.apk`)).toEqual(APK_V1_BYTES);

    // Target catalog apps updated, while prod client release, settings, and analytics remained untouched.
    expect(target.state.apps.get("org.example.emu")?.approvedReleaseId).toBe(
      10,
    );
    expect(target.state.clientReleases.get(500)?.sha256).toBe(prodClientSha);
    expect(target.state.clientReleases.size).toBe(1);
    expect(target.state.settings.normalApkBaseUrl).toBe(
      "https://tshop.dev/apk",
    );
    expect(target.state.completions).toEqual([
      {
        sha256: prodClientSha,
        utc_day: "2026-12-08",
        intent: "install",
        n: 777,
      },
    ]);
  });

  it("prints help documentation for store dump and store restore", async () => {
    const dumpHelp = await runCliCapture(["store", "dump", "--help"], {
      configDir: join(tempDir, "cfg"),
      env: {},
    });
    expect(dumpHelp.exitCode).toBe(0);
    expect(dumpHelp.stdout).toContain("tshop store dump");
    expect(dumpHelp.stdout).toContain("--from");

    const restoreHelp = await runCliCapture(["store", "restore", "--help"], {
      configDir: join(tempDir, "cfg"),
      env: {},
    });
    expect(restoreHelp.exitCode).toBe(0);
    expect(restoreHelp.stdout).toContain("tshop store restore");
    expect(restoreHelp.stdout).toContain("--include-settings");
    expect(restoreHelp.stdout).toContain("--catalog-only");
  });
});

function seedSampleCatalog(state: MockAdminState): void {
  const now = "2026-11-30T00:00:00.000Z";
  state.capabilityTags.set("gamepad", {
    tag: "gamepad",
    label: { en: "Gamepad Ready" },
    minClientVersionCode: 1,
    createdAt: now,
  });

  state.apps.set("org.example.emu", {
    packageName: "org.example.emu",
    slug: "example-emu",
    status: "published",
    rehostMode: "rehost",
    landingReason: null,
    landingUrl: null,
    name: { en: "Example Emu" },
    summary: { en: "Classic emulator" },
    description: { en: ["Plays classic games."] },
    compatNotes: null,
    publisher: "Example Team",
    homepageUrl: "https://example.org",
    primaryCategory: "emulators",
    searchTags: ["retro"],
    capabilities: ["gamepad"],
    backdropColors: ["#112233", "#445566"],
    backdropAngle: 160,
    iconScale: 1,
    seedRank: 1,
    editorialPin: null,
    githubStars: null,
    githubStarsUpdatedAt: null,
    sourceType: "github_release",
    sourceConfig: { repo: "example/emu" },
    licenseSpdx: "GPL-3.0-only",
    licenseNotes: null,
    approvedReleaseId: 10,
    previousReleaseId: null,
    createdAt: now,
    updatedAt: now,
  });

  state.certs.set("org.example.emu", [
    {
      id: 1,
      packageName: "org.example.emu",
      sha256Fingerprint: CERT_SHA,
      label: "Upstream Key",
      active: true,
      addedReason: "Onboarding",
      addedBy: "ops@tshop.example",
      createdAt: now,
      revokedAt: null,
      revokedReason: null,
    },
  ]);

  state.releases.set("org.example.emu", [
    {
      id: 10,
      packageName: "org.example.emu",
      versionCode: 100,
      versionName: "1.0.0",
      releasedAt: now,
      changelog: { en: ["Initial release"] },
      state: "approved",
      variantsAreUserChoice: false,
      validationReport: {},
      quarantineReasons: null,
      promotedBy: "ops@tshop.example",
      supersededAt: null,
      createdAt: now,
      variants: [
        {
          id: 101,
          releaseId: 10,
          sha256: APK_V1_SHA,
          sizeBytes: APK_V1_BYTES.byteLength,
          abis: ["arm64-v8a"],
          minSdk: 26,
          targetSdk: 35,
          label: null,
          note: null,
          upstreamUrl: "https://example.org/v1.apk",
          r2Key: `${APK_V1_SHA}.apk`,
          r2Present: true,
          r2GcAfter: null,
        },
      ],
    },
  ]);

  state.assets.set("org.example.emu", [
    {
      id: 31,
      packageName: "org.example.emu",
      kind: "icon",
      sortOrder: 0,
      rawR2Key: "raw/icon-orig.png",
      webpSha256: ICON_WEBP_SHA,
      thumbWebpSha256: null,
      width: 512,
      height: 512,
      sourceUrl: "https://example.org/icon.png",
      rightsBasis: "upstream",
      createdAt: now,
    },
    {
      id: 32,
      packageName: "org.example.emu",
      kind: "screenshot",
      sortOrder: 0,
      rawR2Key: "raw/shot-orig.png",
      webpSha256: SHOT_WEBP_SHA,
      thumbWebpSha256: THUMB_WEBP_SHA,
      width: 1920,
      height: 1080,
      sourceUrl: "https://example.org/shot.png",
      rightsBasis: "upstream",
      createdAt: now,
    },
  ]);

  state.clientReleases.set(1, {
    id: 50,
    versionCode: 1,
    versionName: "1.0.0",
    releasedAt: now,
    changelog: { en: ["Initial client"] },
    sha256: CLIENT_APK_SHA,
    sizeBytes: CLIENT_APK_BYTES.byteLength,
    minSdk: 28,
    upstreamUrl: "https://example.org/client.apk",
    r2Key: `${CLIENT_APK_SHA}.apk`,
    isCurrent: true,
    minSupportedVersionCode: 1,
  });

  state.completions.push({
    sha256: APK_V1_SHA,
    utc_day: "2026-11-30",
    intent: "install",
    n: 42,
  });

  state.apks.set(`${APK_V1_SHA}.apk`, APK_V1_BYTES);
  state.apks.set(`${CLIENT_APK_SHA}.apk`, CLIENT_APK_BYTES);
  state.assetObjects.set(`public/art/${ICON_WEBP_SHA}.webp`, {
    bytes: ICON_WEBP_BYTES,
    contentType: "image/webp",
  });
  state.assetObjects.set(`public/art/${SHOT_WEBP_SHA}.webp`, {
    bytes: SHOT_WEBP_BYTES,
    contentType: "image/webp",
  });
  state.assetObjects.set(`public/art/${THUMB_WEBP_SHA}.webp`, {
    bytes: THUMB_WEBP_BYTES,
    contentType: "image/webp",
  });
  state.assetObjects.set("raw/icon-orig.png", {
    bytes: RAW_ICON_BYTES,
    contentType: "image/png",
  });
  state.assetObjects.set("raw/shot-orig.png", {
    bytes: RAW_SHOT_BYTES,
    contentType: "image/png",
  });
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}
