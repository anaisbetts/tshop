import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AdminClient,
  DEV_PUBLIC_KEY_BASE64,
  derivePublicKeyBase64,
  generateEd25519KeyPair,
  sha256Hex,
  verifyPointer,
} from "@tshop/shared";
import type { Pointer } from "@tshop/shared";
import { downloadUrlToTempFile } from "../src/apk/upload";
import { preflightCatalog, runPublishWorkflow } from "../src/commands/publish";
import { isLoopbackUrl } from "../src/config";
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

  it("creates a URL-scoped Ed25519 keypair in 1Password and signs publish via --op, --op-item, and --op-ref", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedPublishableApp(state);

    interface StoredOpItem {
      id: string;
      title: string;
      vault: { id: string; name: string };
      tags: Array<string>;
      urls: Array<{ label?: string; primary?: boolean; href: string }>;
      fields: Array<{
        id: string;
        type: string;
        label: string;
        value: string;
        reference: string;
      }>;
    }

    const opItems: Array<StoredOpItem> = [];
    const opCalls: Array<ReadonlyArray<string>> = [];
    let observedTemplatePath: string | null = null;

    const mockOpRunner = async (cmd: ReadonlyArray<string>) => {
      opCalls.push(cmd);

      if (cmd[0] === "op" && cmd[1] === "item" && cmd[2] === "create") {
        const templateIdx = cmd.indexOf("--template");
        expect(templateIdx).toBeGreaterThan(-1);
        const templatePath = cmd[templateIdx + 1];
        observedTemplatePath = templatePath;
        const payload = JSON.parse(await readFile(templatePath, "utf8")) as {
          title: string;
          tags: Array<string>;
          urls: Array<{ label?: string; primary?: boolean; href: string }>;
          fields: Array<{
            id: string;
            type: string;
            label: string;
            value: string;
          }>;
        };
        const vaultIdx = cmd.indexOf("--vault");
        const vaultName = vaultIdx >= 0 ? cmd[vaultIdx + 1] : "Private";
        const itemId = `op_item_${opItems.length + 1}`;
        const stored: StoredOpItem = {
          id: itemId,
          title: payload.title,
          vault: { id: `vault_${vaultName.toLowerCase()}`, name: vaultName },
          tags: payload.tags,
          urls: payload.urls,
          fields: payload.fields.map((field) => ({
            ...field,
            reference: `op://${vaultName}/${payload.title}/${field.label}`,
          })),
        };
        opItems.push(stored);
        return { exitCode: 0, stdout: JSON.stringify(stored), stderr: "" };
      }

      if (cmd[0] === "op" && cmd[1] === "item" && cmd[2] === "list") {
        const summaries = opItems.map((item) => ({
          id: item.id,
          title: item.title,
          vault: item.vault,
          tags: item.tags,
          urls: item.urls,
        }));
        return { exitCode: 0, stdout: JSON.stringify(summaries), stderr: "" };
      }

      if (cmd[0] === "op" && cmd[1] === "item" && cmd[2] === "get") {
        const lookup = cmd[3];
        const found = opItems.find(
          (item) => item.id === lookup || item.title === lookup,
        );
        if (!found) {
          return { exitCode: 1, stdout: "", stderr: "item not found" };
        }
        return { exitCode: 0, stdout: JSON.stringify(found), stderr: "" };
      }

      if (cmd[0] === "op" && cmd[1] === "read") {
        const ref = cmd.at(-1);
        for (const item of opItems) {
          for (const field of item.fields) {
            if (field.reference === ref) {
              return { exitCode: 0, stdout: field.value, stderr: "" };
            }
          }
        }
        return { exitCode: 1, stdout: "", stderr: `ref not found: ${ref}` };
      }

      return {
        exitCode: 1,
        stdout: "",
        stderr: `unexpected cmd: ${cmd.join(" ")}`,
      };
    };

    // 1. Create a new keypair for PROD_ADMIN_URL and save in 1Password.
    const createdRes = await runCliCapture(
      [
        "--json",
        "publish",
        "keys",
        "create",
        PROD_ADMIN_URL,
        "--vault",
        "Ops",
        "--key-id",
        "prod-op-2026",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(createdRes.exitCode).toBe(0);
    const created = JSON.parse(createdRes.stdout) as {
      itemId: string;
      title: string;
      vaultName: string;
      url: string;
      keyId: string;
      publicKeyBase64: string;
      opReference: string;
    };
    expect(created.url).toBe(PROD_ADMIN_URL);
    expect(created.keyId).toBe("prod-op-2026");
    expect(created.vaultName).toBe("Ops");
    expect(created.opReference).toBe(
      "op://Ops/tShop Signing Key (admin.tshop.example)/private_key",
    );

    // Ensure private seed was never passed on argv or printed in stdout.
    const savedPrivateSeed = opItems[0].fields.find(
      (f) => f.label === "private_key",
    )?.value;
    expect(savedPrivateSeed).toBeTruthy();
    expect(derivePublicKeyBase64(savedPrivateSeed ?? "")).toBe(
      created.publicKeyBase64,
    );
    expect(createdRes.stdout).not.toContain(savedPrivateSeed ?? "");
    expect(opCalls[0].join(" ")).not.toContain(savedPrivateSeed ?? "");
    // Ensure the 0600 temp template file was cleaned up immediately.
    expect(observedTemplatePath).toBeTruthy();
    expect(await Bun.file(observedTemplatePath ?? "").exists()).toBe(false);

    // 2. Derive public key back from 1Password via `publish keys pubkey --op <url>`.
    const pubkeyRes = await runCliCapture(
      ["--json", "publish", "keys", "pubkey", "--op", PROD_ADMIN_URL],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(pubkeyRes.exitCode).toBe(0);
    expect(
      (JSON.parse(pubkeyRes.stdout) as { publicKeyBase64: string })
        .publicKeyBase64,
    ).toBe(created.publicKeyBase64);

    // 3. Publish via `--op` (auto-discovers item for PROD_ADMIN_URL and reads key_id + private_key).
    const pubByUrl = await runCliCapture(
      [
        "--json",
        "--url",
        PROD_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
        "--op",
        "--dry-run",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(pubByUrl.exitCode).toBe(0);
    const pubByUrlBody = JSON.parse(pubByUrl.stdout) as {
      keyId: string;
      pointer: Pointer;
    };
    expect(pubByUrlBody.keyId).toBe("prod-op-2026");
    expect(verifyPointer(pubByUrlBody.pointer, created.publicKeyBase64)).toBe(
      true,
    );

    // 4. Publish via `TSHOP_SIGNING_PRIVATE_KEY="op://..."` (reads private_key + sibling key_id).
    const pubByEnvRef = await runCliCapture(
      [
        "--json",
        "--url",
        PROD_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
        "--dry-run",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {
          TSHOP_SIGNING_PRIVATE_KEY: created.opReference,
        },
        runCommand: mockOpRunner,
      },
    );
    expect(pubByEnvRef.exitCode).toBe(0);
    const pubByEnvRefBody = JSON.parse(pubByEnvRef.stdout) as {
      keyId: string;
      pointer: Pointer;
    };
    expect(pubByEnvRefBody.keyId).toBe("prod-op-2026");
    expect(
      verifyPointer(pubByEnvRefBody.pointer, created.publicKeyBase64),
    ).toBe(true);

    // 5. Publish via explicit `--op-item <id>`.
    const pubByItem = await runCliCapture(
      [
        "--json",
        "--url",
        PROD_ADMIN_URL,
        "--token",
        TEST_TOKEN,
        "publish",
        "--target",
        "admin-r2",
        "--op-item",
        created.itemId,
        "--dry-run",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(pubByItem.exitCode).toBe(0);
    const pubByItemBody = JSON.parse(pubByItem.stdout) as {
      keyId: string;
      pointer: Pointer;
    };
    expect(pubByItemBody.keyId).toBe("prod-op-2026");
    expect(verifyPointer(pubByItemBody.pointer, created.publicKeyBase64)).toBe(
      true,
    );

    // 6. admin.<host> falls back to existing <host> 1Password item when no admin.<host> item exists.
    expect(isLoopbackUrl("http://admin.localhost:8787")).toBe(true);
    expect(isLoopbackUrl("https://admin.staging.tshop.dev")).toBe(false);

    const stagingKeyRes = await runCliCapture(
      [
        "--json",
        "publish",
        "keys",
        "create",
        "https://staging.tshop.dev",
        "--vault",
        "Ops",
        "--key-id",
        "staging-op-2026",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(stagingKeyRes.exitCode).toBe(0);
    const stagingCreated = JSON.parse(stagingKeyRes.stdout) as {
      publicKeyBase64: string;
    };

    const adminFallbackPubkeyRes = await runCliCapture(
      [
        "--json",
        "publish",
        "keys",
        "pubkey",
        "--op",
        "https://admin.staging.tshop.dev",
      ],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(adminFallbackPubkeyRes.exitCode).toBe(0);
    expect(
      (
        JSON.parse(adminFallbackPubkeyRes.stdout) as {
          publicKeyBase64: string;
        }
      ).publicKeyBase64,
    ).toBe(stagingCreated.publicKeyBase64);

    // 7. Reverse fallback: apex/staging host (<host>) also finds a legacy admin.<host> 1Password item.
    const apexFallbackPubkeyRes = await runCliCapture(
      ["--json", "publish", "keys", "pubkey", "--op", "https://tshop.example"],
      {
        fetch: fetchFn,
        configDir: join(tempDir, "cfg"),
        env: {},
        runCommand: mockOpRunner,
      },
    );
    expect(apexFallbackPubkeyRes.exitCode).toBe(0);
    expect(
      (
        JSON.parse(apexFallbackPubkeyRes.stdout) as {
          publicKeyBase64: string;
        }
      ).publicKeyBase64,
    ).toBe(created.publicKeyBase64);
  });

  it("runs preflightCatalog with 6-invariant checklist, shelf preview, and progress events", async () => {
    const { fetchFn, state } = createMockAdminHarness({ cliToken: TEST_TOKEN });
    seedPublishableApp(state);
    const client = new AdminClient({
      baseUrl: LOCAL_ADMIN_URL,
      token: TEST_TOKEN,
      fetchFn,
    });

    const preflight = await preflightCatalog(client, {
      generatedAt: "2026-12-03T12:00:00.000Z",
    });
    expect(preflight.ok).toBe(true);
    expect(preflight.invariants).toHaveLength(6);
    expect(preflight.invariants.every((inv) => inv.ok)).toBe(true);
    expect(preflight.entryCount).toBe(1);
    expect(preflight.verifiedApkCount).toBe(1);
    expect(preflight.shelves).toHaveLength(1);
    expect(preflight.shelves[0]?.entries[0]?.packageName).toBe(
      "org.example.emu",
    );

    const steps: Array<string> = [];
    const result = await runPublishWorkflow({
      client,
      targetUrl: LOCAL_ADMIN_URL,
      cwd: tempDir,
      env: {},
      runCommand: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      generatedAt: "2026-12-03T12:05:00.000Z",
      onProgress: (ev) => {
        steps.push(ev.step);
      },
    });
    expect(result.dryRun).toBe(false);
    expect(steps).toEqual([
      "bundle",
      "compile",
      "verify_apks",
      "invariants",
      "stats",
      "signing",
      "deploy",
      "receipt",
    ]);

    // Verify downloadUrlToTempFile streams bytes safely and cleans up.
    const downloaded = await downloadUrlToTempFile(
      "https://example.org/test.apk",
      {
        fetchFn: async () =>
          new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: {
              "Content-Type": "application/vnd.android.package-archive",
              "Content-Length": "4",
            },
          }),
      },
    );
    expect(downloaded.sizeBytes).toBe(4);
    expect(await readFile(downloaded.filePath)).toEqual(
      Buffer.from([1, 2, 3, 4]),
    );
    await downloaded.cleanup();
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
    primaryCategory: "emulators",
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
