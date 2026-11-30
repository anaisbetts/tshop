import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEV_PUBLIC_KEY_BASE64,
  generateEd25519KeyPair,
  sha256Hex,
  verifyPointer,
} from "@tshop/shared";
import type { Pointer } from "@tshop/shared";
import { createMockAdminHarness, runCliCapture } from "./mock-admin-server";
import type { MockAdminState } from "./mock-admin-server";

const LOCAL_ADMIN_URL = "http://127.0.0.1:8787";
const PROD_ADMIN_URL = "https://admin.tshop.example";
const TEST_TOKEN = "tshop_cli_publish_test";
const CERT_SHA = "c".repeat(64);
const APK_BYTES = new TextEncoder().encode("PK\u0003\u0004published-apk-bytes");
const APK_SHA = sha256Hex(APK_BYTES);
const ART_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03]);
const ART_SHA = sha256Hex(ART_BYTES);

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "tshop-cli-publish-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("tshop publish end-to-end pipeline", () => {
  it("publishes via --target admin-r2 on localhost with dev key and records receipt", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedPublishableApp(state);

    const res = await runCliCapture(
      [
        "--json",
        "--url",
        LOCAL_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
        "--generated-at",
        "2026-11-30T12:00:00.000Z",
      ],
      { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );

    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      target: string;
      entryCount: number;
      catalogSha256: string;
      uploadedR2Keys: Array<string>;
    };
    expect(parsed.target).toBe("admin-r2");
    expect(parsed.entryCount).toBe(1);
    expect(parsed.uploadedR2Keys).toContain("public/pointer.json");

    const pointerRaw = state.r2Artifacts.get("public/pointer.json");
    expect(pointerRaw).toBeDefined();
    const pointer = JSON.parse(pointerRaw!) as Pointer;
    expect(verifyPointer(pointer, DEV_PUBLIC_KEY_BASE64)).toBe(true);
    expect(state.publishHistory).toHaveLength(1);
  });

  it("stages Pages files, runs wrangler pages deploy, uploads --backup, and updates publish job via TSHOP_JOB_TOKEN", async () => {
    const prodKey = generateEd25519KeyPair();
    const { fetchFn, state } = createMockAdminHarness({
      cliToken: TEST_TOKEN,
      job: {
        id: "job-pub-42",
        token: "tshop_job_prod_secret",
        actor: "signer@tshop.example",
        status: "running",
      },
    });
    seedPublishableApp(state);

    const outDir = join(tempDir, "pages-out");
    const spawnedCommands: Array<ReadonlyArray<string>> = [];

    const res = await runCliCapture(
      [
        "--json",
        "--url",
        PROD_ADMIN_URL,
        "publish",
        "--job",
        "job-pub-42",
        "--target",
        "pages",
        "--pages-project",
        "tshop-catalog-prod",
        "--out-dir",
        outDir,
        "--backup",
        "--generated-at",
        "2026-11-30T15:00:00.000Z",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {
          TSHOP_JOB_TOKEN: "tshop_job_prod_secret",
          TSHOP_SIGNING_KEY_ID: "prod-2026-11",
          TSHOP_SIGNING_PRIVATE_KEY: prodKey.privateSeedBase64,
        },
        runCommand: async (cmd) => {
          spawnedCommands.push(cmd);
          return {
            exitCode: 0,
            stdout:
              "Deployment complete! Take a peek over at https://abc12345.tshop-catalog-prod.pages.dev",
            stderr: "",
          };
        },
      },
    );

    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      trigger: string;
      pagesDeploymentId: string | null;
      catalogSha256: string;
      syncedArtFiles: number;
      backupKeys: Array<string>;
      receipt: { jobUpdated: boolean };
    };
    expect(parsed.trigger).toBe("job");
    expect(parsed.pagesDeploymentId).toBe("abc12345");
    expect(parsed.syncedArtFiles).toBe(1);
    expect(parsed.receipt.jobUpdated).toBe(true);
    expect(parsed.backupKeys).toEqual([
      "backups/2026-11-30/catalog.json",
      "backups/2026-11-30/analytics.json",
      "backups/2026-11-30/catalog.sql",
      "backups/2026-11-30/analytics.sql",
    ]);

    // Verify wrangler command invocation.
    expect(spawnedCommands).toEqual([
      [
        "wrangler",
        "pages",
        "deploy",
        outDir,
        "--project-name",
        "tshop-catalog-prod",
      ],
    ]);

    // Verify staged Pages files on disk.
    const stagedHeaders = await readFile(join(outDir, "_headers"), "utf8");
    const stagedRedirects = await readFile(join(outDir, "_redirects"), "utf8");
    const stagedPointer = JSON.parse(
      await readFile(join(outDir, "pointer.json"), "utf8"),
    ) as Pointer;
    const stagedCatalog = await readFile(
      join(outDir, "catalog", `catalog-${parsed.catalogSha256}.json`),
      "utf8",
    );
    const stagedArt = new Uint8Array(
      await readFile(join(outDir, "art", `${ART_SHA}.webp`)),
    );
    const stagedStatsJson = await readFile(
      join(outDir, "stats", "stats.json"),
      "utf8",
    );
    const stagedStatsHtml = await readFile(
      join(outDir, "stats", "index.html"),
      "utf8",
    );

    expect(stagedHeaders).toContain("/pointer.json");
    expect(stagedHeaders).toContain("Access-Control-Allow-Origin: *");
    expect(stagedRedirects).toContain("/stats /stats/index.html 200");
    expect(verifyPointer(stagedPointer, prodKey.publicKeyBase64)).toBe(true);
    expect(sha256Hex(stagedCatalog)).toBe(parsed.catalogSha256);
    expect(stagedArt).toEqual(ART_BYTES);
    expect(JSON.parse(stagedStatsJson)).toHaveProperty("totals");
    expect(stagedStatsHtml).toContain("tShop download counts");

    // Verify job status transitioned to succeeded.
    expect(state.jobs.get("tshop_job_prod_secret")?.status).toBe("succeeded");
  });

  it("supports --dry-run without deploying or posting a receipt", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedPublishableApp(state);
    let wranglerCalled = false;

    const res = await runCliCapture(
      [
        "--json",
        "--url",
        LOCAL_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--dry-run",
        "--target",
        "pages",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: async () => {
          wranglerCalled = true;
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      },
    );

    expect(res.exitCode).toBe(0);
    expect((JSON.parse(res.stdout) as { dryRun: boolean }).dryRun).toBe(true);
    expect(wranglerCalled).toBe(false);
    expect(state.publishHistory).toHaveLength(0);
    expect(state.r2Artifacts.size).toBe(0);
  });

  it("refuses dev key on non-localhost URLs without --allow-dev-key and blocks publish on invariant failure", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedPublishableApp(state);

    // 1. Dev key guard on non-localhost URL without --allow-dev-key -> exit 1
    const refused = await runCliCapture(
      [
        "--json",
        "--url",
        PROD_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
      ],
      { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain(
      "Refusing to publish to non-localhost URL",
    );

    // 2. Allowed explicitly with --allow-dev-key -> succeeds
    const allowed = await runCliCapture(
      [
        "--json",
        "--url",
        PROD_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
        "--allow-dev-key",
        "--dry-run",
      ],
      { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(allowed.exitCode).toBe(0);

    // 3. Delete APK from R2 -> Invariant 2 (apk_existence) blocks publish!
    state.apks.delete(`${APK_SHA}.apk`);
    const invariantFail = await runCliCapture(
      [
        "--json",
        "--url",
        LOCAL_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
      ],
      { fetch: fetchFn, configDir: join(tempDir, "cfg"), env: {} },
    );
    expect(invariantFail.exitCode).toBe(1);
    const errBody = JSON.parse(invariantFail.stderr) as {
      error: string;
      violations: Array<{ invariant: string }>;
    };
    expect(errBody.error).toBe("invariant_failed");
    expect(errBody.violations[0]?.invariant).toBe("apk_existence");
    expect(state.publishHistory).toHaveLength(0);
  });
});

function seedPublishableApp(state: MockAdminState): void {
  state.apks.set(`${APK_SHA}.apk`, APK_BYTES);
  state.assetObjects.set(`public/art/${ART_SHA}.webp`, {
    bytes: ART_BYTES,
    contentType: "image/webp",
  });

  state.apps.set("org.example.emu", {
    packageName: "org.example.emu",
    slug: "emu",
    status: "published",
    rehostMode: "rehost",
    landingReason: null,
    landingUrl: null,
    name: { en: "Emu" },
    summary: { en: "Great emulator" },
    description: { en: ["Paragraph 1."] },
    compatNotes: null,
    publisher: "Emu Org",
    homepageUrl: "https://emu.example",
    primaryCategory: "Emulators",
    searchTags: ["retro"],
    capabilities: [],
    backdropColors: ["#112233", "#223344"],
    backdropAngle: 160,
    iconScale: 1,
    seedRank: 1,
    editorialPin: null,
    sourceType: "github_release",
    sourceConfig: {},
    licenseSpdx: "MIT",
    licenseNotes: null,
    approvedReleaseId: 100,
    previousReleaseId: null,
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
  });

  state.certs.set("org.example.emu", [
    {
      id: 1,
      packageName: "org.example.emu",
      sha256Fingerprint: CERT_SHA,
      label: "Primary",
      active: true,
      addedReason: "seed",
      addedBy: "ops",
      createdAt: "2026-10-01T00:00:00Z",
      revokedAt: null,
      revokedReason: null,
    },
  ]);

  state.releases.set("org.example.emu", [
    {
      id: 100,
      packageName: "org.example.emu",
      versionCode: 10,
      versionName: "1.0.0",
      releasedAt: "2026-11-01T00:00:00Z",
      changelog: { en: ["Initial release"] },
      state: "approved",
      variantsAreUserChoice: false,
      validationReport: {},
      quarantineReasons: null,
      promotedBy: "ops",
      supersededAt: null,
      createdAt: "2026-11-01T00:00:00Z",
      variants: [
        {
          id: 200,
          releaseId: 100,
          sha256: APK_SHA,
          sizeBytes: APK_BYTES.byteLength,
          abis: ["arm64-v8a"],
          minSdk: 26,
          targetSdk: 35,
          label: null,
          note: null,
          upstreamUrl: "https://emu.example/emu.apk",
          r2Key: `${APK_SHA}.apk`,
          r2Present: true,
          r2GcAfter: null,
        },
      ],
    },
  ]);

  state.assets.set("org.example.emu", [
    {
      id: 300,
      packageName: "org.example.emu",
      kind: "icon",
      sortOrder: 0,
      rawR2Key: `raw/${ART_SHA}.png`,
      webpSha256: ART_SHA,
      thumbWebpSha256: null,
      width: 512,
      height: 512,
      sourceUrl: "https://emu.example/icon.png",
      rightsBasis: "MIT",
      createdAt: "2026-10-01T00:00:00Z",
    },
  ]);
}
