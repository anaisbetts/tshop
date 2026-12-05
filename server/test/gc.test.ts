import { sha256Hex } from "@tshop/shared";
import type {
  CreateAssetResponse,
  CreateClientReleaseResponse,
  CreateReleaseResponse,
  DeleteAppResponse,
  DeleteReleaseResponse,
  MutateAppResponse,
  RejectReleaseResponse,
  RunGcResponse,
} from "@tshop/shared";
import { describe, expect, it } from "vite-plus/test";
import worker from "../src/index";
import { CURRENT_CLIENT_APK_POINTER_KEY } from "../src/routes/apk";
import { createTestHarness } from "./mocks";
import type { TestHarness } from "./mocks";

const ADMIN_BASE = "https://admin.tshop.example";
const CLI_TOKEN = "tshop_cli_gc_test_token";

interface TestApk {
  sha: string;
  bytes: Uint8Array;
}

describe("GC & deletion cleanup", () => {
  it("deletes unreferenced R2 APKs on release delete and R2 APKs + assets on app delete while preserving shared blobs", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.one", "one");
    await seedApp(harness, "org.example.two", "two");

    const apkUnique = makeApk("unique-release");
    const apkShared = makeApk("shared-release");
    const apkActive = makeApk("active-release");
    harness.apksBucket.seed(`${apkUnique.sha}.apk`, apkUnique.bytes);
    harness.apksBucket.seed(`${apkShared.sha}.apk`, apkShared.bytes);
    harness.apksBucket.seed(`${apkActive.sha}.apk`, apkActive.bytes);

    const iconSha = "a".repeat(64);
    const sharedIconSha = "b".repeat(64);
    harness.assetsBucket.seed(`public/art/${iconSha}.webp`, "webp-one");
    harness.assetsBucket.seed(`raw/org.example.one/icon.png`, "raw-one");
    harness.assetsBucket.seed(
      `public/art/${sharedIconSha}.webp`,
      "webp-shared",
    );
    harness.assetsBucket.seed(`raw/shared/icon.png`, "raw-shared");

    await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.one/assets",
      {
        kind: "icon",
        rawR2Key: "raw/org.example.one/icon.png",
        webpSha256: iconSha,
        width: 512,
        height: 512,
        sourceUrl: "https://one.example/icon.png",
        rightsBasis: "MIT",
      },
    );
    await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.one/assets",
      {
        kind: "screenshot",
        rawR2Key: "raw/shared/icon.png",
        webpSha256: sharedIconSha,
        width: 1920,
        height: 1080,
        sourceUrl: "https://one.example/shared.png",
        rightsBasis: "MIT",
      },
    );
    await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.two/assets",
      {
        kind: "icon",
        rawR2Key: "raw/shared/icon.png",
        webpSha256: sharedIconSha,
        width: 512,
        height: 512,
        sourceUrl: "https://two.example/shared.png",
        rightsBasis: "MIT",
      },
    );

    const rUnique = await createRelease(harness, "org.example.one", 1, "1.0", [
      apkUnique,
    ]);
    const rShared = await createRelease(harness, "org.example.one", 2, "2.0", [
      apkShared,
    ]);
    await createRelease(harness, "org.example.one", 3, "3.0", [apkActive], {
      promote: true,
    });
    // Also reference apkShared on org.example.two so deleting rShared must preserve it.
    await createRelease(harness, "org.example.two", 1, "1.0", [apkShared], {
      promote: true,
    });

    // Delete unique release -> R2 APK deleted.
    const delUnique = await apiJson<DeleteReleaseResponse>(
      harness,
      "DELETE",
      `/api/admin/apps/org.example.one/releases/${rUnique.id}`,
    );
    expect(delUnique.status).toBe(200);
    expect(await harness.apksBucket.head(`${apkUnique.sha}.apk`)).toBeNull();

    // Delete shared release -> R2 APK preserved because org.example.two still references it.
    const delShared = await apiJson<DeleteReleaseResponse>(
      harness,
      "DELETE",
      `/api/admin/apps/org.example.one/releases/${rShared.id}`,
    );
    expect(delShared.status).toBe(200);
    expect(
      await harness.apksBucket.head(`${apkShared.sha}.apk`),
    ).not.toBeNull();

    // Delete org.example.one -> active APK and unique art deleted, shared art and shared APK preserved.
    const delApp = await apiJson<DeleteAppResponse>(
      harness,
      "DELETE",
      "/api/admin/apps/org.example.one",
      { reason: "Remove test app" },
    );
    expect(delApp.status).toBe(200);
    expect(await harness.apksBucket.head(`${apkActive.sha}.apk`)).toBeNull();
    expect(
      await harness.apksBucket.head(`${apkShared.sha}.apk`),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head(`public/art/${iconSha}.webp`),
    ).toBeNull();
    expect(
      await harness.assetsBucket.head("raw/org.example.one/icon.png"),
    ).toBeNull();
    expect(
      await harness.assetsBucket.head(`public/art/${sharedIconSha}.webp`),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("raw/shared/icon.png"),
    ).not.toBeNull();
  });

  it("sweeps orphaned R2 APKs during GC while sparing fresh uploads, referenced APKs, and client/current.json", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.app", "app");

    const activeApk = makeApk("active-app-apk");
    const clientApk = makeApk("client-apk");
    const staleOrphan = makeApk("stale-orphan-apk");
    const freshOrphan = makeApk("fresh-in-flight-upload");

    harness.apksBucket.seed(`${activeApk.sha}.apk`, activeApk.bytes);
    harness.apksBucket.seed(`${clientApk.sha}.apk`, clientApk.bytes);
    harness.apksBucket.seed(
      `${staleOrphan.sha}.apk`,
      staleOrphan.bytes,
      undefined,
      {},
      new Date("2026-01-01T00:00:00Z"),
    );
    harness.apksBucket.seed(
      `${freshOrphan.sha}.apk`,
      freshOrphan.bytes,
      undefined,
      {},
      new Date(),
    );

    await createRelease(harness, "org.example.app", 1, "1.0", [activeApk], {
      promote: true,
    });
    const clientRes = await apiJson<CreateClientReleaseResponse>(
      harness,
      "POST",
      "/api/admin/client-releases",
      {
        versionCode: 1,
        versionName: "0.1.0",
        releasedAt: "2026-11-01T00:00:00Z",
        changelog: ["Initial"],
        sha256: clientApk.sha,
        sizeBytes: clientApk.bytes.byteLength,
        minSdk: 26,
        upstreamUrl: "https://tshop.example/client-1.apk",
        minSupportedVersionCode: 1,
        setCurrent: true,
      },
    );
    expect(clientRes.status).toBe(201);

    const dryRun = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      {
        dryRun: true,
      },
    );
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.orphanedApkKeys).toEqual([`${staleOrphan.sha}.apk`]);
    expect(
      await harness.apksBucket.head(`${staleOrphan.sha}.apk`),
    ).not.toBeNull();

    const executed = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: false },
    );
    expect(executed.status).toBe(200);
    expect(executed.body.orphanedApkKeys).toEqual([`${staleOrphan.sha}.apk`]);
    expect(await harness.apksBucket.head(`${staleOrphan.sha}.apk`)).toBeNull();
    expect(
      await harness.apksBucket.head(`${freshOrphan.sha}.apk`),
    ).not.toBeNull();
    expect(
      await harness.apksBucket.head(`${activeApk.sha}.apk`),
    ).not.toBeNull();
    expect(
      await harness.apksBucket.head(`${clientApk.sha}.apk`),
    ).not.toBeNull();
    expect(
      await harness.apksBucket.head(CURRENT_CLIENT_APK_POINTER_KEY),
    ).not.toBeNull();
  });

  it("stamps rejected releases for immediate GC and collects stale candidates while sparing fresh candidates and quarantined releases", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.states", "states");

    const rejectedApk = makeApk("rejected-now");
    const legacyRejectedApk = makeApk("legacy-rejected");
    const staleCandidateApk = makeApk("stale-candidate");
    const freshCandidateApk = makeApk("fresh-candidate");
    const quarantinedApk = makeApk("quarantined");

    for (const apk of [
      rejectedApk,
      legacyRejectedApk,
      staleCandidateApk,
      freshCandidateApk,
      quarantinedApk,
    ]) {
      harness.apksBucket.seed(`${apk.sha}.apk`, apk.bytes);
    }

    const rToReject = await createRelease(
      harness,
      "org.example.states",
      1,
      "1.0",
      [rejectedApk],
    );
    const rejectRes = await apiJson<RejectReleaseResponse>(
      harness,
      "POST",
      `/api/admin/apps/org.example.states/releases/${rToReject.id}/reject`,
      { reason: "Bad build" },
    );
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.release.variants[0]?.r2GcAfter).not.toBeNull();

    // Simulate a legacy rejected release whose variant never got r2_gc_after stamped.
    const rLegacyRejected = await createRelease(
      harness,
      "org.example.states",
      2,
      "2.0",
      [legacyRejectedApk],
      { state: "rejected" },
    );
    harness.catalogDb.exec(
      `UPDATE release_variants SET r2_gc_after = NULL WHERE release_id = ${rLegacyRejected.id}`,
    );

    // Abandoned candidate created > 7 days ago.
    const rStaleCandidate = await createRelease(
      harness,
      "org.example.states",
      3,
      "3.0",
      [staleCandidateApk],
    );
    harness.catalogDb.exec(
      `UPDATE releases SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ${rStaleCandidate.id}`,
    );

    // Fresh candidate created today (must be preserved).
    await createRelease(harness, "org.example.states", 4, "4.0", [
      freshCandidateApk,
    ]);

    // Quarantined release created > 7 days ago (must wait for human triage).
    const rQuarantined = await createRelease(
      harness,
      "org.example.states",
      5,
      "5.0",
      [quarantinedApk],
      { state: "quarantined" },
    );
    harness.catalogDb.exec(
      `UPDATE releases SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ${rQuarantined.id}`,
    );

    const gcRes = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: false },
    );
    expect(gcRes.status).toBe(200);
    expect(
      gcRes.body.candidates.map((c) => c.releaseId).sort((a, b) => a - b),
    ).toEqual(
      [rToReject.id, rLegacyRejected.id, rStaleCandidate.id].sort(
        (a, b) => a - b,
      ),
    );

    expect(await harness.apksBucket.head(`${rejectedApk.sha}.apk`)).toBeNull();
    expect(
      await harness.apksBucket.head(`${legacyRejectedApk.sha}.apk`),
    ).toBeNull();
    expect(
      await harness.apksBucket.head(`${staleCandidateApk.sha}.apk`),
    ).toBeNull();
    expect(
      await harness.apksBucket.head(`${freshCandidateApk.sha}.apk`),
    ).not.toBeNull();
    expect(
      await harness.apksBucket.head(`${quarantinedApk.sha}.apk`),
    ).not.toBeNull();
  });

  it("prunes superseded release rows beyond the last 10 plus expired rejected, rolled_back, and stale candidate rows", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.many", "many");

    // Promote 12 releases -> latest 10 (v3..v12) should be kept in D1, v1 & v2 pruned once expired.
    const releaseIds: Array<number> = [];
    for (let vc = 1; vc <= 12; vc++) {
      const apk = makeApk(`many-v${vc}`);
      harness.apksBucket.seed(`${apk.sha}.apk`, apk.bytes);
      const rel = await createRelease(
        harness,
        "org.example.many",
        vc,
        `${vc}.0.0`,
        [apk],
        {
          promote: true,
          releasedAt: `2026-01-${String(vc).padStart(2, "0")}T00:00:00Z`,
        },
      );
      releaseIds.push(rel.id);
    }

    // Backdate all superseded timestamps and GC deadlines into the past.
    harness.catalogDb.exec(
      "UPDATE releases SET superseded_at = '2026-01-01T00:00:00.000Z' WHERE state = 'superseded'",
    );
    harness.catalogDb.exec(
      "UPDATE release_variants SET r2_gc_after = '2026-01-01T00:00:00.000Z' WHERE r2_gc_after IS NOT NULL",
    );

    // Also add an old rolled_back release and a recent rolled_back release.
    const oldRbApk = makeApk("old-rb");
    const freshRbApk = makeApk("fresh-rb");
    harness.apksBucket.seed(`${oldRbApk.sha}.apk`, oldRbApk.bytes);
    harness.apksBucket.seed(`${freshRbApk.sha}.apk`, freshRbApk.bytes);
    const oldRb = await createRelease(
      harness,
      "org.example.many",
      90,
      "90.0",
      [oldRbApk],
      { state: "rolled_back" },
    );
    harness.catalogDb.exec(
      `UPDATE releases SET superseded_at = '2026-01-01T00:00:00.000Z', created_at = '2026-01-01T00:00:00.000Z' WHERE id = ${oldRb.id}`,
    );
    const freshRb = await createRelease(
      harness,
      "org.example.many",
      91,
      "91.0",
      [freshRbApk],
      { state: "rolled_back" },
    );

    const dryRun = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: true },
    );
    expect(dryRun.status).toBe(200);
    expect(
      (dryRun.body.prunedReleases ?? [])
        .map((r) => r.releaseId)
        .sort((a, b) => a - b),
    ).toEqual([releaseIds[0], releaseIds[1], oldRb.id].sort((a, b) => a - b));

    // Dry run must not delete any DB rows.
    const countBefore = harness.catalogDb.queryRows<{ n: number }>(
      "SELECT COUNT(*) AS n FROM releases WHERE package_name = 'org.example.many'",
    );
    expect(countBefore[0]?.n).toBe(14);

    const executed = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: false },
    );
    expect(executed.status).toBe(200);
    expect(
      (executed.body.prunedReleases ?? [])
        .map((r) => r.releaseId)
        .sort((a, b) => a - b),
    ).toEqual([releaseIds[0], releaseIds[1], oldRb.id].sort((a, b) => a - b));

    const remainingIds = harness.catalogDb
      .queryRows<{ id: number }>(
        "SELECT id FROM releases WHERE package_name = 'org.example.many' ORDER BY id ASC",
      )
      .map((r) => Number(r.id));
    expect(remainingIds).not.toContain(releaseIds[0]);
    expect(remainingIds).not.toContain(releaseIds[1]);
    expect(remainingIds).not.toContain(oldRb.id);
    // Latest 10 releases (v3..v12) and recent rolled_back preserved.
    for (const keptId of releaseIds.slice(2)) {
      expect(remainingIds).toContain(keptId);
    }
    expect(remainingIds).toContain(freshRb.id);
  });

  it("prunes client_releases and their R2 APKs beyond the last 10 while always keeping is_current and shared APKs", async () => {
    const harness = createAuthedHarness();
    const apks: Array<TestApk> = [];

    // Seed 13 client releases; vc 2 shares vc 12's APK to verify shared-blob protection.
    const sharedApk = makeApk("client-shared-apk");
    for (let vc = 1; vc <= 13; vc++) {
      const apk = vc === 2 || vc === 12 ? sharedApk : makeApk(`client-v${vc}`);
      apks.push(apk);
      harness.apksBucket.seed(`${apk.sha}.apk`, apk.bytes);
      const res = await apiJson<CreateClientReleaseResponse>(
        harness,
        "POST",
        "/api/admin/client-releases",
        {
          versionCode: vc,
          versionName: `0.${vc}.0`,
          releasedAt: `2026-02-${String(vc).padStart(2, "0")}T00:00:00Z`,
          changelog: [`Release ${vc}`],
          sha256: apk.sha,
          sizeBytes: apk.bytes.byteLength,
          minSdk: 26,
          upstreamUrl: `https://tshop.example/client-${vc}.apk`,
          minSupportedVersionCode: 1,
          setCurrent: vc === 1,
        },
      );
      expect(res.status).toBe(201);
    }

    // With vc=1 marked is_current and 13 total releases:
    // keep latest 10 (vc 4..13) PLUS vc=1 (is_current) -> prune vc 2 and vc 3.
    const dryRun = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: true },
    );
    expect(dryRun.status).toBe(200);
    expect(
      (dryRun.body.prunedClientReleases ?? []).map((r) => r.versionCode),
    ).toEqual([3, 2]);
    expect(dryRun.body.orphanedApkKeys).toEqual([]);

    const executed = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: false },
    );
    expect(executed.status).toBe(200);
    expect(
      (executed.body.prunedClientReleases ?? []).map((r) => r.versionCode),
    ).toEqual([3, 2]);

    const remainingVcs = harness.catalogDb
      .queryRows<{ version_code: number }>(
        "SELECT version_code FROM client_releases ORDER BY version_code ASC",
      )
      .map((r) => Number(r.version_code));
    expect(remainingVcs).toEqual([1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);

    // vc 3's unique APK is deleted from R2, while vc 2's APK (shared with vc 12) and vc 1 (is_current) remain!
    expect(await harness.apksBucket.head(`${apks[2].sha}.apk`)).toBeNull();
    expect(
      await harness.apksBucket.head(`${sharedApk.sha}.apk`),
    ).not.toBeNull();
    expect(await harness.apksBucket.head(`${apks[0].sha}.apk`)).not.toBeNull();
    expect(await harness.apksBucket.head(`${apks[12].sha}.apk`)).not.toBeNull();
  });

  it("prunes stale catalog snapshots, old backups (>30 dates), and orphaned art/raw assets in ASSETS_BUCKET", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.media", "media");

    // Seed 12 catalog snapshots in publish_history + 1 pointer-only snapshot + 1 fresh in-flight snapshot.
    const catalogShas: Array<string> = [];
    for (let i = 1; i <= 12; i++) {
      const sha = sha256Hex(`catalog-snapshot-${i}`);
      catalogShas.push(sha);
      harness.assetsBucket.seed(
        `public/catalog/catalog-${sha}.json`,
        JSON.stringify({ snapshot: i }),
        undefined,
        {},
        new Date("2026-01-01T00:00:00Z"),
      );
      harness.catalogDb.exec(`
        INSERT INTO publish_history (
          generated_at, schema_version, min_client_version_code, key_id,
          catalog_sha256, pages_deployment_id, apk_base_url, entry_count, trigger, created_at
        ) VALUES (
          '2026-01-${String(i).padStart(2, "0")}T00:00:00.000Z', 1, 1, 'k1',
          '${sha}', NULL, '/apk', 1, 'cli', '2026-01-${String(i).padStart(2, "0")}T00:00:00.000Z'
        );
      `);
    }

    // Pointer references snapshot #1 (otherwise outside top 10!) -> must be protected.
    harness.assetsBucket.seed(
      "public/pointer.json",
      JSON.stringify({ catalogSha256: catalogShas[0] }),
    );
    harness.assetsBucket.seed("public/stats/stats.json", "{}");
    harness.assetsBucket.seed("public/stats/index.html", "<html></html>");

    // Unlisted stale catalog snapshot -> should be pruned along with snapshot #2 (11th oldest not in pointer).
    const orphanCatalogSha = sha256Hex("orphan-catalog");
    harness.assetsBucket.seed(
      `public/catalog/catalog-${orphanCatalogSha}.json`,
      "{}",
      undefined,
      {},
      new Date("2026-01-01T00:00:00Z"),
    );

    // Fresh in-flight catalog upload -> must be spared.
    const freshCatalogSha = sha256Hex("fresh-in-flight-catalog");
    harness.assetsBucket.seed(
      `public/catalog/catalog-${freshCatalogSha}.json`,
      "{}",
      undefined,
      {},
      new Date(),
    );

    // Seed 32 distinct daily backup dates -> newest 30 kept, oldest 2 (2026-01-01, 2026-01-02) pruned.
    for (let day = 1; day <= 32; day++) {
      const month = day <= 31 ? "01" : "02";
      const d = day <= 31 ? day : day - 31;
      const dateStr = `2026-${month}-${String(d).padStart(2, "0")}`;
      harness.assetsBucket.seed(`backups/${dateStr}/catalog.json`, "{}");
      harness.assetsBucket.seed(`backups/${dateStr}/analytics.json`, "{}");
    }

    // Seed referenced, stale orphaned, and fresh orphaned art/raw assets.
    const refSha = "c".repeat(64);
    const staleArtSha = "d".repeat(64);
    const freshArtSha = "e".repeat(64);
    harness.assetsBucket.seed(`public/art/${refSha}.webp`, "ref-webp");
    harness.assetsBucket.seed("raw/org.example.media/icon.png", "ref-raw");
    harness.assetsBucket.seed(
      `public/art/${staleArtSha}.webp`,
      "stale-webp",
      undefined,
      {},
      new Date("2026-01-01T00:00:00Z"),
    );
    harness.assetsBucket.seed(
      "raw/org.example.media/stale.png",
      "stale-raw",
      undefined,
      {},
      new Date("2026-01-01T00:00:00Z"),
    );
    harness.assetsBucket.seed(
      `public/art/${freshArtSha}.webp`,
      "fresh-webp",
      undefined,
      {},
      new Date(),
    );
    harness.assetsBucket.seed(
      "raw/org.example.media/fresh.png",
      "fresh-raw",
      undefined,
      {},
      new Date(),
    );

    await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.media/assets",
      {
        kind: "icon",
        rawR2Key: "raw/org.example.media/icon.png",
        webpSha256: refSha,
        width: 512,
        height: 512,
        sourceUrl: "https://media.example/icon.png",
        rightsBasis: "MIT",
      },
    );

    const expectedPrunedCatalogs = [
      `public/catalog/catalog-${catalogShas[1]}.json`,
      `public/catalog/catalog-${orphanCatalogSha}.json`,
    ].sort();
    const expectedPrunedBackups = [
      "backups/2026-01-01/analytics.json",
      "backups/2026-01-01/catalog.json",
      "backups/2026-01-02/analytics.json",
      "backups/2026-01-02/catalog.json",
    ];
    const expectedOrphanedAssets = [
      `public/art/${staleArtSha}.webp`,
      "raw/org.example.media/stale.png",
    ].sort();

    // Dry run reports everything without deleting any R2 object.
    const dryRun = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: true },
    );
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.prunedCatalogKeys).toEqual(expectedPrunedCatalogs);
    expect(dryRun.body.prunedBackupKeys).toEqual(expectedPrunedBackups);
    expect(dryRun.body.orphanedAssetKeys).toEqual(expectedOrphanedAssets);
    expect(
      await harness.assetsBucket.head("backups/2026-01-01/catalog.json"),
    ).not.toBeNull();

    // Execution deletes the stale objects and preserves live/recent/referenced ones.
    const executed = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: false },
    );
    expect(executed.status).toBe(200);
    expect(executed.body.prunedCatalogKeys).toEqual(expectedPrunedCatalogs);
    expect(executed.body.prunedBackupKeys).toEqual(expectedPrunedBackups);
    expect(executed.body.orphanedAssetKeys).toEqual(expectedOrphanedAssets);

    for (const key of [
      ...expectedPrunedCatalogs,
      ...expectedPrunedBackups,
      ...expectedOrphanedAssets,
    ]) {
      expect(await harness.assetsBucket.head(key)).toBeNull();
    }

    // Preserved objects:
    expect(
      await harness.assetsBucket.head("public/pointer.json"),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("public/stats/stats.json"),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("public/stats/index.html"),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head(
        `public/catalog/catalog-${catalogShas[0]}.json`,
      ),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head(
        `public/catalog/catalog-${catalogShas[2]}.json`,
      ),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head(
        `public/catalog/catalog-${freshCatalogSha}.json`,
      ),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("backups/2026-01-03/catalog.json"),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("backups/2026-02-01/catalog.json"),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head(`public/art/${refSha}.webp`),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("raw/org.example.media/icon.png"),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head(`public/art/${freshArtSha}.webp`),
    ).not.toBeNull();
    expect(
      await harness.assetsBucket.head("raw/org.example.media/fresh.png"),
    ).not.toBeNull();
  });
});

function createAuthedHarness(): TestHarness {
  const harness = createTestHarness();
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 86_400_000).toISOString();
  harness.catalogDb.exec(`
    INSERT INTO cli_tokens (id, token_hash, actor, label, created_at, expires_at)
    VALUES ('tok-gc', '${sha256Hex(CLI_TOKEN)}', 'ops@tshop.example', 'gc-test', '${now}', '${future}');
  `);
  return harness;
}

async function apiJson<T>(
  harness: TestHarness,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const headers = new Headers({
    Authorization: `Bearer ${CLI_TOKEN}`,
    Accept: "application/json",
  });
  let serialized: string | undefined;
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    serialized = JSON.stringify(body);
  }
  const response = await worker.fetch(
    new Request(`${ADMIN_BASE}${path}`, {
      method,
      headers,
      body: serialized,
    }),
    harness.env,
    harness.ctx.asExecutionContext(),
  );
  await harness.ctx.flush();
  return {
    status: response.status,
    body: (await response.json()) as T,
  };
}

async function seedApp(
  harness: TestHarness,
  packageName: string,
  slug: string,
): Promise<void> {
  const res = await apiJson<MutateAppResponse>(
    harness,
    "POST",
    "/api/admin/apps",
    {
      packageName,
      slug,
      rehostMode: "rehost",
      name: slug,
      summary: "Summary",
      description: ["Description"],
      publisher: "Publisher",
      homepageUrl: "https://example.org",
      primaryCategory: "utilities",
      backdropColors: ["#112233"],
      seedRank: 1,
      licenseSpdx: "MIT",
    },
  );
  expect(res.status).toBe(201);
}

async function createRelease(
  harness: TestHarness,
  packageName: string,
  versionCode: number,
  versionName: string,
  apks: ReadonlyArray<TestApk>,
  options: { promote?: boolean; state?: string; releasedAt?: string } = {},
) {
  const res = await apiJson<CreateReleaseResponse>(
    harness,
    "POST",
    `/api/admin/apps/${encodeURIComponent(packageName)}/releases`,
    {
      versionCode,
      versionName,
      releasedAt: options.releasedAt ?? "2026-11-01T00:00:00Z",
      promote: options.promote,
      state: options.state,
      variants: apks.map((apk) => ({
        sha256: apk.sha,
        sizeBytes: apk.bytes.byteLength,
        abis: ["arm64-v8a"],
        minSdk: 26,
        targetSdk: 35,
        upstreamUrl: `https://example.org/${apk.sha.slice(0, 8)}.apk`,
      })),
    },
  );
  expect(res.status).toBe(201);
  return res.body.release;
}

function makeApk(seed: string): TestApk {
  const bytes = new TextEncoder().encode(`PK\u0003\u0004${seed}`);
  return { sha: sha256Hex(bytes), bytes };
}
