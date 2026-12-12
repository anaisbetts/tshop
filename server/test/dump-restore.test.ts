import { sha256Hex } from "@tshop/shared";
import type {
  CatalogDumpResponse,
  CatalogRestoreResponse,
  RestoreCheckBlobsResponse,
} from "@tshop/shared";
import { describe, expect, it } from "vite-plus/test";
import { CURRENT_CLIENT_APK_POINTER_KEY } from "../src/routes/apk";
import { createTestHarness } from "./mocks";
import type { TestHarness } from "./mocks";
import worker from "./void-worker";

const ADMIN_BASE = "https://admin.tshop.example";
const CLI_TOKEN = "tshop_cli_dump_restore_test_token";
const JOB_TOKEN = "tshop_job_publish_only_token";
const CERT_1 = "a".repeat(64);
const APK_V1_BYTES = new TextEncoder().encode("PK\u0003\u0004apk-v1-bytes");
const APK_V1_SHA = sha256Hex(APK_V1_BYTES);
const APK_V2_BYTES = new TextEncoder().encode(
  "PK\u0003\u0004apk-v2-bytes-longer",
);
const APK_V2_SHA = sha256Hex(APK_V2_BYTES);
const APK_GCED_SHA = "9".repeat(64);
const CLIENT_APK_BYTES = new TextEncoder().encode(
  "PK\u0003\u0004tshop-client-v10",
);
const CLIENT_APK_SHA = sha256Hex(CLIENT_APK_BYTES);
const ICON_WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x11, 0x22]);
const ICON_WEBP_SHA = sha256Hex(ICON_WEBP_BYTES);
const SHOT_WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x33, 0x44]);
const SHOT_WEBP_SHA = sha256Hex(SHOT_WEBP_BYTES);
const THUMB_WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x55, 0x66]);
const THUMB_WEBP_SHA = sha256Hex(THUMB_WEBP_BYTES);
const RAW_ICON_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]);
const RAW_SHOT_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x03, 0x04]);

describe("Admin Worker catalog dump and restore API", () => {
  it("exports portable catalog + completions + blob inventory and streams blobs without touching analytics", async () => {
    const source = createAuthedHarness();
    seedPopulatedCatalog(source);

    const dumpRes = await apiJson<CatalogDumpResponse>(
      source,
      "GET",
      "/api/admin/dump",
    );
    expect(dumpRes.status).toBe(200);
    const dump = dumpRes.body;

    expect(dump.formatVersion).toBe(1);
    expect(dump.catalogTables.apps).toHaveLength(1);
    expect(dump.catalogTables.categories.map((row) => row.id)).toContain(
      "pc-emulation",
    );
    expect(dump.catalogTables.capability_tags).toHaveLength(1);
    expect(dump.catalogTables.app_certs).toHaveLength(1);
    expect(dump.catalogTables.releases).toHaveLength(2);
    expect(dump.catalogTables.release_variants).toHaveLength(3);
    expect(dump.catalogTables.app_assets).toHaveLength(2);
    expect(dump.catalogTables.client_releases).toHaveLength(1);
    expect(dump.catalogTables.store_settings).toHaveLength(1);
    expect(dump.analyticsTables.completions).toHaveLength(2);
    expect(dump.analyticsTables.install_failures).toHaveLength(1);

    // Referenced blobs should include r2_present=1 APKs + client APK + art + raw,
    // and skip r2_present=0 GC'd APK.
    const blobKeys = dump.blobs.map((b) => `${b.kind}:${b.r2Key}`);
    expect(blobKeys).toEqual(
      [
        `apk:${APK_V1_SHA}.apk`,
        `apk:${APK_V2_SHA}.apk`,
        `apk:${CLIENT_APK_SHA}.apk`,
        `art:public/art/${ICON_WEBP_SHA}.webp`,
        `art:public/art/${SHOT_WEBP_SHA}.webp`,
        `art:public/art/${THUMB_WEBP_SHA}.webp`,
        "raw:raw/icon-orig.png",
        "raw:raw/shot-orig.png",
      ].sort(),
    );
    expect(blobKeys).not.toContain(`apk:${APK_GCED_SHA}.apk`);
    expect(dump.blobs.every((b) => b.exists && b.sizeBytes !== null)).toBe(
      true,
    );

    // Stream APK via dump endpoint and confirm completions are untouched.
    const apkHead = await rawRequest(
      source,
      "HEAD",
      `/api/admin/dump/apk/${APK_V2_SHA}`,
    );
    expect(apkHead.status).toBe(200);
    expect(apkHead.headers.get("Content-Length")).toBe(
      String(APK_V2_BYTES.byteLength),
    );

    const apkGet = await rawRequest(
      source,
      "GET",
      `/api/admin/dump/apk/${APK_V2_SHA}`,
    );
    expect(apkGet.status).toBe(200);
    expect(new Uint8Array(await apkGet.arrayBuffer())).toEqual(APK_V2_BYTES);
    expect(source.analyticsDb.queryCompletions()).toEqual(
      [
        { sha256: APK_V1_SHA, utc_day: "2026-11-29", intent: "install", n: 12 },
        { sha256: APK_V2_SHA, utc_day: "2026-11-30", intent: "update", n: 45 },
      ].sort((a, b) => a.sha256.localeCompare(b.sha256)),
    );

    // Stream both public/art and raw assets, and reject path traversal.
    const rawAssetRes = await rawRequest(
      source,
      "GET",
      `/api/admin/dump/asset?key=${encodeURIComponent("raw/icon-orig.png")}`,
    );
    expect(rawAssetRes.status).toBe(200);
    expect(new Uint8Array(await rawAssetRes.arrayBuffer())).toEqual(
      RAW_ICON_BYTES,
    );

    const artAssetRes = await rawRequest(
      source,
      "GET",
      `/api/admin/dump/asset?key=${encodeURIComponent(`public/art/${ICON_WEBP_SHA}.webp`)}`,
    );
    expect(artAssetRes.status).toBe(200);
    expect(new Uint8Array(await artAssetRes.arrayBuffer())).toEqual(
      ICON_WEBP_BYTES,
    );

    const traversalRes = await rawRequest(
      source,
      "GET",
      `/api/admin/dump/asset?key=${encodeURIComponent("raw/../secret")}`,
    );
    expect(traversalRes.status).toBe(400);
  });

  it("checks blobs, restores cleanly into fresh target, guards non-empty target without force, and preserves FK/IDs with foreign_keys=ON", async () => {
    const source = createAuthedHarness();
    seedPopulatedCatalog(source);

    const dumpRes = await apiJson<CatalogDumpResponse>(
      source,
      "GET",
      "/api/admin/dump",
    );
    expect(dumpRes.status).toBe(200);
    const dump = dumpRes.body;

    // Create a fresh target environment with strict SQLite FK enforcement.
    const target = createAuthedHarness();
    target.catalogDb.exec("PRAGMA foreign_keys = ON;");
    // Seed a target-specific store_settings row to verify default skip vs --include-settings.
    target.catalogDb.exec(
      `INSERT INTO store_settings (key, value_json, updated_by, updated_at)
       VALUES ('runtime', '{"mode":"normal","normalApkBaseUrl":"https://target.example/apk","degradeApkBaseUrl":"https://cdn.target.example","statsUrl":"https://stats.target.example/","pagesProject":"target-pages"}', 'target@example', '2026-11-01T00:00:00.000Z')`,
    );

    // Pre-seed one APK with matching size and one asset with wrong size to test check-blobs.
    target.apksBucket.seed(`${APK_V1_SHA}.apk`, APK_V1_BYTES);
    target.assetsBucket.seed(
      `public/art/${ICON_WEBP_SHA}.webp`,
      new Uint8Array([1]),
    );

    const checkRes = await apiJson<RestoreCheckBlobsResponse>(
      target,
      "POST",
      "/api/admin/restore/check-blobs",
      {
        blobs: [
          {
            kind: "apk",
            r2Key: `${APK_V1_SHA}.apk`,
            expectedSizeBytes: APK_V1_BYTES.byteLength,
          },
          {
            kind: "apk",
            r2Key: `${APK_V2_SHA}.apk`,
            expectedSizeBytes: APK_V2_BYTES.byteLength,
          },
          {
            kind: "art",
            r2Key: `public/art/${ICON_WEBP_SHA}.webp`,
            expectedSizeBytes: ICON_WEBP_BYTES.byteLength,
          },
          {
            kind: "raw",
            r2Key: "raw/icon-orig.png",
            expectedSizeBytes: RAW_ICON_BYTES.byteLength,
          },
        ],
      },
    );
    expect(checkRes.status).toBe(200);
    expect(checkRes.body.missingCount).toBe(3);
    expect(checkRes.body.results[0]).toMatchObject({
      exists: true,
      sizeMatches: true,
    });
    expect(checkRes.body.results[1]).toMatchObject({
      exists: false,
      sizeMatches: false,
    });
    expect(checkRes.body.results[2]).toMatchObject({
      exists: true,
      sizeMatches: false,
    });
    expect(checkRes.body.results[3]).toMatchObject({
      exists: false,
      sizeMatches: false,
    });

    // Fresh target (only 4 default seeded categories) restores WITHOUT force=true.
    const restoreRes = await apiJson<CatalogRestoreResponse>(
      target,
      "POST",
      "/api/admin/restore",
      {
        formatVersion: 1,
        catalogTables: dump.catalogTables,
        analyticsTables: dump.analyticsTables,
        reason: "Clone from prod",
      },
    );
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.ok).toBe(true);
    expect(restoreRes.body.replacedExisting).toBe(false);
    expect(restoreRes.body.settingsRestored).toBe(false);
    expect(restoreRes.body.currentClientSynced).toBe(true);
    expect(restoreRes.body.tableCounts.apps).toBe(1);
    expect(restoreRes.body.tableCounts.completions).toBe(2);

    // Exact release IDs and circular approved/previous release references are preserved.
    const restoredApps = target.catalogDb.queryRows<{
      package_name: string;
      approved_release_id: number | null;
      previous_release_id: number | null;
    }>(
      "SELECT package_name, approved_release_id, previous_release_id FROM apps",
    );
    expect(restoredApps).toEqual([
      {
        package_name: "org.example.emu",
        approved_release_id: 20,
        previous_release_id: 10,
      },
    ]);

    // Target store_settings remained intact because includeSettings was false.
    const settingsRows = target.catalogDb.queryRows<{ value_json: string }>(
      "SELECT value_json FROM store_settings WHERE key = 'runtime'",
    );
    expect(settingsRows[0]?.value_json).toContain("https://target.example/apk");

    // Client current pointer in R2 was synced.
    const pointerBytes = target.apksBucket.getRaw(
      CURRENT_CLIENT_APK_POINTER_KEY,
    );
    expect(pointerBytes).toBeDefined();
    expect(JSON.parse(new TextDecoder().decode(pointerBytes))).toEqual({
      sha256: CLIENT_APK_SHA,
      versionCode: 10,
      versionName: "1.0.0",
    });

    // Analytics completions and install failures were restored.
    expect(target.analyticsDb.queryCompletions()).toEqual(
      source.analyticsDb.queryCompletions(),
    );
    expect(target.analyticsDb.queryInstallFailures()).toEqual(
      source.analyticsDb.queryInstallFailures(),
    );

    // Second restore without force=true is rejected with 409 conflict.
    const conflictRes = await apiJson<{ error: string }>(
      target,
      "POST",
      "/api/admin/restore",
      {
        formatVersion: 1,
        catalogTables: dump.catalogTables,
        analyticsTables: dump.analyticsTables,
      },
    );
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error).toBe("conflict");

    // Add operational rows referencing the existing app to prove force restore
    // clears dangling job/alert FKs without failing PRAGMA foreign_keys=ON.
    target.catalogDb.exec(
      `INSERT INTO jobs (id, kind, target_package, status, payload_json, created_by, created_at)
       VALUES ('job-existing', 'ingest', 'org.example.emu', 'succeeded', '{}', 'ops@example', '2026-11-30T00:00:00.000Z')`,
    );
    target.catalogDb.exec(
      `INSERT INTO ops_alerts (severity, kind, package_name, summary, details_json, status, created_at)
       VALUES ('warning', 'test', 'org.example.emu', 'Old alert', '{}', 'open', '2026-11-30T00:00:00.000Z')`,
    );

    // Force restore WITH includeSettings=true succeeds and updates settings while keeping cli_tokens.
    const forcedRes = await apiJson<CatalogRestoreResponse>(
      target,
      "POST",
      "/api/admin/restore",
      {
        formatVersion: 1,
        force: true,
        includeSettings: true,
        reason: "Force full overwrite",
        catalogTables: dump.catalogTables,
        analyticsTables: dump.analyticsTables,
      },
    );
    expect(forcedRes.status).toBe(200);
    expect(forcedRes.body.replacedExisting).toBe(true);
    expect(forcedRes.body.settingsRestored).toBe(true);

    const updatedSettings = target.catalogDb.queryRows<{ value_json: string }>(
      "SELECT value_json FROM store_settings WHERE key = 'runtime'",
    );
    expect(updatedSettings[0]?.value_json).toContain(
      "https://prod.example/apk",
    );

    const cliTokens = target.catalogDb.queryRows<{ id: string }>(
      "SELECT id FROM cli_tokens",
    );
    expect(cliTokens).toHaveLength(1);

    const auditRows = target.catalogDb.queryRows<{ action: string }>(
      "SELECT action FROM audit_log WHERE action = 'store.restore'",
    );
    expect(auditRows).toHaveLength(2);
  });

  it("rolls back atomically on invalid FK payload and restricts dump/restore to admin scope", async () => {
    const harness = createAuthedHarness();
    harness.catalogDb.exec("PRAGMA foreign_keys = ON;");
    seedPopulatedCatalog(harness);

    // Legacy jobs.token_hash values are no longer accepted for authentication (401).
    harness.catalogDb.exec(
      `INSERT INTO jobs (id, kind, status, token_hash, token_expires_at, payload_json, created_by, created_at)
       VALUES ('job-pub', 'publish', 'running', '${sha256Hex(JOB_TOKEN)}', '2099-01-01T00:00:00.000Z', '{}', 'ci@example', '2026-11-30T00:00:00.000Z')`,
    );

    const jobDumpRes = await rawRequest(
      harness,
      "GET",
      "/api/admin/dump",
      undefined,
      JOB_TOKEN,
    );
    expect(jobDumpRes.status).toBe(401);

    const jobRestoreRes = await rawRequest(
      harness,
      "POST",
      "/api/admin/restore",
      JSON.stringify({
        formatVersion: 1,
        force: true,
        catalogTables: {},
        analyticsTables: {},
      }),
      JOB_TOKEN,
    );
    expect(jobRestoreRes.status).toBe(401);

    // Attempting to restore an app referencing a missing category must fail 400 and keep existing data intact.
    const badRestoreRes = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/restore",
      {
        formatVersion: 1,
        force: true,
        catalogTables: {
          categories: [],
          apps: [
            {
              package_name: "org.broken.app",
              slug: "broken",
              status: "draft",
              rehost_mode: "rehost",
              name_i18n: '{"en":"Broken"}',
              summary_i18n: '{"en":"Broken"}',
              description_i18n: '{"en":["Broken"]}',
              publisher: "Broken",
              homepage_url: "https://broken.example",
              primary_category: "nonexistent-category",
              search_tags: "[]",
              capabilities: "[]",
              backdrop_colors: '["#000000"]',
              backdrop_angle: 160,
              icon_scale: 1,
              seed_rank: 1,
              source_type: "none",
              source_config: "{}",
              license_spdx: "MIT",
              created_at: "2026-11-30T00:00:00.000Z",
              updated_at: "2026-11-30T00:00:00.000Z",
            },
          ],
        },
        analyticsTables: { completions: [] },
      },
    );
    expect(badRestoreRes.status).toBe(400);
    expect(badRestoreRes.body.error).toBe("validation_failed");

    // Existing app must still be present because the batch transaction rolled back.
    const remainingApps = harness.catalogDb.queryRows<{ package_name: string }>(
      "SELECT package_name FROM apps",
    );
    expect(remainingApps.map((r) => r.package_name)).toEqual([
      "org.example.emu",
    ]);
  });

  it("preserves client_releases, client/current.json, store_settings, and ANALYTICS_DB when catalogOnly=true", async () => {
    const source = createAuthedHarness();
    seedPopulatedCatalog(source);

    const dumpRes = await apiJson<CatalogDumpResponse>(
      source,
      "GET",
      "/api/admin/dump",
    );
    expect(dumpRes.status).toBe(200);
    const dump = dumpRes.body;

    // Seed target production environment with its own client_releases, pointer, settings, and analytics.
    const target = createAuthedHarness();
    target.catalogDb.exec("PRAGMA foreign_keys = ON;");
    const prodClientSha = "e".repeat(64);
    target.catalogDb.exec(`
      INSERT INTO client_releases (
        id, version_code, version_name, released_at, changelog_i18n,
        sha256, size_bytes, min_sdk, upstream_url, r2_key,
        is_current, min_supported_version_code
      ) VALUES (
        99, 500, '0.4.0', '2026-12-08T00:00:00.000Z', '{"en":["Prod release"]}',
        '${prodClientSha}', 4096, 28, 'https://github.com/anaisbetts/tshop/releases/download/v0.4.0/tshop-v0.4.0.apk',
        '${prodClientSha}.apk', 1, 400
      );
      INSERT INTO store_settings (key, value_json, updated_by, updated_at)
      VALUES ('runtime', '{"mode":"normal","normalApkBaseUrl":"https://tshop.dev/apk","degradeApkBaseUrl":"https://cdn.tshop.dev","statsUrl":"/stats","pagesProject":null}', 'prod@tshop.dev', '2026-12-08T00:00:00.000Z');
    `);
    target.apksBucket.seed(
      CURRENT_CLIENT_APK_POINTER_KEY,
      JSON.stringify({
        sha256: prodClientSha,
        versionCode: 500,
        versionName: "0.4.0",
      }),
    );
    target.analyticsDb.exec(`
      INSERT INTO completions (sha256, utc_day, intent, n)
      VALUES ('${prodClientSha}', '2026-12-08', 'install', 999);
      INSERT INTO install_failures (
        package_name, sha256, utc_day, intent, reason,
        android_release, sdk_int, build_info, n
      ) VALUES (
        'dev.anais.tshop', '${prodClientSha}', '2026-12-08', 'install',
        'storage', '14', 34, 'Prod Device', 3
      );
    `);

    // Reject catalogOnly=true + includeSettings=true with 400 validation_failed.
    const badCombo = await apiJson<{ error: string }>(
      target,
      "POST",
      "/api/admin/restore",
      {
        formatVersion: 1,
        force: true,
        catalogOnly: true,
        includeSettings: true,
        catalogTables: dump.catalogTables,
      },
    );
    expect(badCombo.status).toBe(400);
    expect(badCombo.body.error).toBe("validation_failed");

    // Apply catalogOnly=true (even with analyticsTables omitted and source client_releases present in payload).
    const restoreRes = await apiJson<CatalogRestoreResponse>(
      target,
      "POST",
      "/api/admin/restore",
      {
        formatVersion: 1,
        force: true,
        catalogOnly: true,
        reason: "Hourly sync from staging",
        catalogTables: dump.catalogTables,
      },
    );
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.ok).toBe(true);
    expect(restoreRes.body.catalogOnly).toBe(true);
    expect(restoreRes.body.settingsRestored).toBe(false);
    expect(restoreRes.body.currentClientSynced).toBe(false);
    expect(restoreRes.body.tableCounts.apps).toBe(1);
    expect(restoreRes.body.tableCounts.client_releases).toBeUndefined();
    expect(restoreRes.body.tableCounts.completions).toBeUndefined();

    // Catalog apps were restored from source.
    const apps = target.catalogDb.queryRows<{
      package_name: string;
      approved_release_id: number | null;
    }>("SELECT package_name, approved_release_id FROM apps");
    expect(apps).toEqual([
      { package_name: "org.example.emu", approved_release_id: 20 },
    ]);

    // Production client_releases and client/current.json were preserved untouched.
    const clientReleases = target.catalogDb.queryRows<{
      version_code: number;
      sha256: string;
    }>("SELECT version_code, sha256 FROM client_releases");
    expect(clientReleases).toEqual([
      { version_code: 500, sha256: prodClientSha },
    ]);
    const pointerRaw = target.apksBucket.getRaw(CURRENT_CLIENT_APK_POINTER_KEY);
    expect(JSON.parse(new TextDecoder().decode(pointerRaw))).toEqual({
      sha256: prodClientSha,
      versionCode: 500,
      versionName: "0.4.0",
    });

    // Production store_settings preserved untouched.
    const settingsRows = target.catalogDb.queryRows<{ value_json: string }>(
      "SELECT value_json FROM store_settings WHERE key = 'runtime'",
    );
    expect(settingsRows[0]?.value_json).toContain("https://tshop.dev/apk");

    // Production ANALYTICS_DB (completions + install_failures) preserved untouched.
    expect(target.analyticsDb.queryCompletions()).toEqual([
      {
        sha256: prodClientSha,
        utc_day: "2026-12-08",
        intent: "install",
        n: 999,
      },
    ]);
    expect(target.analyticsDb.queryInstallFailures()).toEqual([
      {
        package_name: "dev.anais.tshop",
        sha256: prodClientSha,
        utc_day: "2026-12-08",
        intent: "install",
        reason: "storage",
        android_release: "14",
        sdk_int: 34,
        build_info: "Prod Device",
        n: 3,
      },
    ]);

    // Audit log recorded catalogOnly: true.
    const auditRows = target.catalogDb.queryRows<{
      target_id: string;
      diff_json: string;
    }>(
      "SELECT target_id, diff_json FROM audit_log WHERE action = 'store.restore'",
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.target_id).toBe("catalog-only");
    expect(JSON.parse(auditRows[0]?.diff_json ?? "{}")).toMatchObject({
      catalogOnly: true,
      settingsRestored: false,
      currentClientSynced: false,
    });
  });
});

function createAuthedHarness(): TestHarness {
  const harness = createTestHarness();
  harness.catalogDb.exec(
    `INSERT INTO cli_tokens (id, token_hash, actor, label, created_at, expires_at)
     VALUES ('tok-dump-1', '${sha256Hex(CLI_TOKEN)}', 'ops@tshop.example', 'test', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z')`,
  );
  return harness;
}

function seedPopulatedCatalog(harness: TestHarness): void {
  harness.catalogDb.exec(`
    INSERT INTO categories (id, name_i18n, description_i18n, sort_order, created_at, updated_at)
    VALUES ('pc-emulation', '{"en":"PC Emulation"}', '{"en":"x86 emulators"}', 15, '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z');

    INSERT INTO capability_tags (tag, label_i18n, min_client_version_code, created_at)
    VALUES ('gamepad', '{"en":"Gamepad Ready"}', 1, '2026-11-01T00:00:00.000Z');

    INSERT INTO apps (
      package_name, slug, status, rehost_mode, name_i18n, summary_i18n, description_i18n,
      publisher, homepage_url, primary_category, search_tags, capabilities,
      backdrop_colors, backdrop_angle, icon_scale, seed_rank, editorial_pin,
      source_type, source_config, license_spdx, created_at, updated_at
    ) VALUES (
      'org.example.emu', 'example-emu', 'published', 'rehost',
      '{"en":"Example Emu"}', '{"en":"Classic emulator"}', '{"en":["Plays retro games."]}',
      'Example Team', 'https://example.org', 'pc-emulation', '["retro"]', '["gamepad"]',
      '["#112233","#445566"]', 160, 1.0, 1, 1,
      'github_release', '{"repo":"example/emu"}', 'GPL-3.0-only',
      '2026-11-01T00:00:00.000Z', '2026-11-30T00:00:00.000Z'
    );

    INSERT INTO app_certs (id, package_name, sha256_fingerprint, label, active, added_reason, added_by, created_at)
    VALUES (5, 'org.example.emu', '${CERT_1}', 'Upstream Release Key', 1, 'Onboarding', 'ops@tshop.example', '2026-11-01T00:00:00.000Z');

    INSERT INTO releases (id, package_name, version_code, version_name, released_at, changelog_i18n, state, variants_are_user_choice, validation_report, promoted_by, created_at)
    VALUES
      (10, 'org.example.emu', 100, '1.0.0', '2026-11-10T00:00:00.000Z', '{"en":["Initial"]}', 'superseded', 0, '{}', 'ops@tshop.example', '2026-11-10T00:00:00.000Z'),
      (20, 'org.example.emu', 200, '2.0.0', '2026-11-20T00:00:00.000Z', '{"en":["Faster"]}', 'approved', 0, '{}', 'ops@tshop.example', '2026-11-20T00:00:00.000Z');

    UPDATE apps SET approved_release_id = 20, previous_release_id = 10 WHERE package_name = 'org.example.emu';

    INSERT INTO release_variants (id, release_id, sha256, size_bytes, abis, min_sdk, target_sdk, upstream_url, r2_key, r2_present)
    VALUES
      (101, 10, '${APK_V1_SHA}', ${APK_V1_BYTES.byteLength}, '["arm64-v8a"]', 26, 35, 'https://example.org/v1.apk', '${APK_V1_SHA}.apk', 1),
      (102, 20, '${APK_V2_SHA}', ${APK_V2_BYTES.byteLength}, '["arm64-v8a"]', 26, 35, 'https://example.org/v2.apk', '${APK_V2_SHA}.apk', 1),
      (103, 10, '${APK_GCED_SHA}', 999, '["armeabi-v7a"]', 26, 35, 'https://example.org/old.apk', '${APK_GCED_SHA}.apk', 0);

    INSERT INTO app_assets (id, package_name, kind, sort_order, raw_r2_key, webp_sha256, thumb_webp_sha256, width, height, source_url, rights_basis, created_at)
    VALUES
      (31, 'org.example.emu', 'icon', 0, 'raw/icon-orig.png', '${ICON_WEBP_SHA}', NULL, 512, 512, 'https://example.org/icon.png', 'upstream', '2026-11-01T00:00:00.000Z'),
      (32, 'org.example.emu', 'screenshot', 0, 'raw/shot-orig.png', '${SHOT_WEBP_SHA}', '${THUMB_WEBP_SHA}', 1920, 1080, 'https://example.org/shot.png', 'upstream', '2026-11-01T00:00:00.000Z');

    INSERT INTO client_releases (id, version_code, version_name, released_at, changelog_i18n, sha256, size_bytes, min_sdk, upstream_url, r2_key, is_current, min_supported_version_code)
    VALUES (7, 10, '1.0.0', '2026-11-15T00:00:00.000Z', '{"en":["Client v1"]}', '${CLIENT_APK_SHA}', ${CLIENT_APK_BYTES.byteLength}, 28, 'https://example.org/client.apk', '${CLIENT_APK_SHA}.apk', 1, 5);

    INSERT INTO store_settings (key, value_json, updated_by, updated_at)
    VALUES ('runtime', '{"mode":"normal","normalApkBaseUrl":"https://prod.example/apk","degradeApkBaseUrl":"https://cdn.prod.example","statsUrl":"https://stats.prod.example/","pagesProject":"prod-pages"}', 'ops@tshop.example', '2026-11-15T00:00:00.000Z');
  `);

  harness.analyticsDb.exec(`
    INSERT INTO completions (sha256, utc_day, intent, n)
    VALUES
      ('${APK_V1_SHA}', '2026-11-29', 'install', 12),
      ('${APK_V2_SHA}', '2026-11-30', 'update', 45);

    INSERT INTO install_failures (
      package_name, sha256, utc_day, intent, reason,
      android_release, sdk_int, build_info, n
    )
    VALUES (
      'org.ppsspp.ppsspp', '${APK_V2_SHA}', '2026-11-30', 'install',
      'other_source', '13', 33, 'AYN Thor (Thor_V1.0.3)', 7
    );
  `);

  harness.apksBucket.seed(`${APK_V1_SHA}.apk`, APK_V1_BYTES);
  harness.apksBucket.seed(`${APK_V2_SHA}.apk`, APK_V2_BYTES);
  harness.apksBucket.seed(`${CLIENT_APK_SHA}.apk`, CLIENT_APK_BYTES);

  harness.assetsBucket.seed(
    `public/art/${ICON_WEBP_SHA}.webp`,
    ICON_WEBP_BYTES,
    undefined,
    { contentType: "image/webp" },
  );
  harness.assetsBucket.seed(
    `public/art/${SHOT_WEBP_SHA}.webp`,
    SHOT_WEBP_BYTES,
    undefined,
    { contentType: "image/webp" },
  );
  harness.assetsBucket.seed(
    `public/art/${THUMB_WEBP_SHA}.webp`,
    THUMB_WEBP_BYTES,
    undefined,
    { contentType: "image/webp" },
  );
  harness.assetsBucket.seed("raw/icon-orig.png", RAW_ICON_BYTES, undefined, {
    contentType: "image/png",
  });
  harness.assetsBucket.seed("raw/shot-orig.png", RAW_SHOT_BYTES, undefined, {
    contentType: "image/png",
  });
}

async function rawRequest(
  harness: TestHarness,
  method: string,
  path: string,
  body?: string,
  token = CLI_TOKEN,
): Promise<Response> {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const request = new Request(`${ADMIN_BASE}${path}`, {
    method,
    headers,
    body,
  });
  const response = await worker.fetch(
    request,
    harness.env,
    harness.ctx.asExecutionContext(),
  );
  await harness.ctx.flush();
  return response;
}

async function apiJson<T>(
  harness: TestHarness,
  method: string,
  path: string,
  body?: unknown,
  token = CLI_TOKEN,
): Promise<{ status: number; body: T }> {
  const response = await rawRequest(
    harness,
    method,
    path,
    body === undefined ? undefined : JSON.stringify(body),
    token,
  );
  const parsed = (await response.json()) as T;
  return { status: response.status, body: parsed };
}
