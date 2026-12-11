import { sha256Hex } from "@tshop/shared";
import type {
  AddCertResponse,
  AdminOverviewResponse,
  ApkUploadCompleteResponse,
  ApkUploadInitResponse,
  ApkUploadPartResponse,
  ApkUploadSingleResponse,
  BulkUpdateGitHubStarsResponse,
  BulkUpdateSearchTagsResponse,
  CreateAssetResponse,
  CreateCapabilityTagResponse,
  CreateClientReleaseResponse,
  CreateReleaseResponse,
  DeleteCategoryResponse,
  GetAppResponse,
  GetCategoryResponse,
  GetDegradeSettingsResponse,
  ListAlertsResponse,
  ListAppsResponse,
  ListAuditLogResponse,
  ListCategoriesResponse,
  ListPublishHistoryResponse,
  ListQuarantinedReleasesResponse,
  ListTokensResponse,
  MutateAppResponse,
  MutateCategoryResponse,
  PromoteReleaseResponse,
  PublishBundle,
  PublishReceiptResponse,
  RejectReleaseResponse,
  ReorderAppAssetsResponse,
  RevokeTokenResponse,
  RollbackAppResponse,
  RunGcResponse,
  UpdateCapabilityTagResponse,
  UploadBackupResponse,
  UploadR2ArtifactsResponse,
  VerifyApksResponse,
} from "@tshop/shared";
import { describe, expect, it } from "vite-plus/test";
import worker from "../src/index";
import { createTestHarness } from "./mocks";
import type { TestHarness } from "./mocks";

const ADMIN_BASE = "https://admin.tshop.example";
const CLI_TOKEN = "tshop_cli_admin_api_test_token";
const CERT_1 = "1".repeat(64);
const CERT_2 = "2".repeat(64);
const APK_BYTES_1 = new TextEncoder().encode("PK\u0003\u0004apk-v1-payload");
const APK_SHA_1 = sha256Hex(APK_BYTES_1);
const APK_BYTES_2 = new TextEncoder().encode(
  "PK\u0003\u0004apk-v2-payload-longer",
);
const APK_SHA_2 = sha256Hex(APK_BYTES_2);
const APK_BYTES_3 = new TextEncoder().encode(
  "PK\u0003\u0004apk-v3-payload-newest",
);
const APK_SHA_3 = sha256Hex(APK_BYTES_3);
const CLIENT_APK_BYTES = new TextEncoder().encode(
  "PK\u0003\u0004tshop-client-apk",
);
const CLIENT_APK_SHA = sha256Hex(CLIENT_APK_BYTES);

describe("Admin Worker API: apps, certs, releases, uploads, assets", () => {
  it("supports full app CRUD, mandatory reasons on mode transitions/delist/delete, and immediate vs 7d delist GC", async () => {
    const harness = createAuthedHarness();

    // Create rehost app.
    const createRes = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.example.retro",
        slug: "retro",
        rehostMode: "rehost",
        name: "Retro Emu",
        summary: "Great emulator",
        description: ["Paragraph one."],
        publisher: "Retro Team",
        homepageUrl: "https://retro.example",
        primaryCategory: "emulators",
        searchTags: ["snes", "nes"],
        capabilities: [],
        backdropColors: ["#112233", "#445566"],
        seedRank: 1,
        licenseSpdx: "GPL-3.0-only",
      },
    );
    expect(createRes.status).toBe(201);
    expect(createRes.body.app.status).toBe("draft");
    expect(createRes.body.app.name).toEqual({ en: "Retro Emu" });

    // List with filters.
    const listDrafts = await apiJson<ListAppsResponse>(
      harness,
      "GET",
      "/api/admin/apps?status=draft&category=emulators",
    );
    expect(listDrafts.status).toBe(200);
    expect(listDrafts.body.apps).toHaveLength(1);

    // Transitioning rehostMode without reason fails with reason_required.
    const missingReason = await apiJson<{ error: string }>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.retro",
      { rehostMode: "landing" },
    );
    expect(missingReason.status).toBe(400);
    expect(missingReason.body.error).toBe("reason_required");

    // Transitioning rehostMode WITH reason succeeds, then back to rehost.
    const toLanding = await apiJson<MutateAppResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.retro",
      {
        rehostMode: "landing",
        landingUrl: "https://retro.example/dl",
        landingReason: "Publisher request",
        reason: "Upstream requested direct links",
      },
    );
    expect(toLanding.status).toBe(200);
    expect(toLanding.body.app.rehostMode).toBe("landing");

    const backToRehost = await apiJson<MutateAppResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.retro",
      {
        rehostMode: "rehost",
        landingUrl: null,
        landingReason: null,
        reason: "Re-enabled rehosting",
      },
    );
    expect(backToRehost.status).toBe(200);

    // Seed an APK & release so we can verify 7d vs immediate GC on delist.
    harness.apksBucket.seed(`${APK_SHA_1}.apk`, APK_BYTES_1);
    const relRes = await apiJson<CreateReleaseResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.retro/releases",
      {
        versionCode: 1,
        versionName: "1.0.0",
        releasedAt: "2026-11-01T00:00:00Z",
        promote: true,
        variants: [
          {
            sha256: APK_SHA_1,
            sizeBytes: APK_BYTES_1.byteLength,
            abis: ["arm64-v8a"],
            minSdk: 26,
            targetSdk: 35,
            upstreamUrl: "https://retro.example/v1.apk",
          },
        ],
      },
    );
    expect(relRes.status).toBe(201);

    // Publish app, then attempt delist without reason -> 400.
    const pubStatus = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.retro/status",
      { status: "published" },
    );
    expect(pubStatus.status).toBe(200);
    expect(pubStatus.body.app.status).toBe("published");

    const badDelist = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/apps/org.example.retro/status",
      { status: "delisted" },
    );
    expect(badDelist.status).toBe(400);
    expect(badDelist.body.error).toBe("reason_required");

    // Normal delist stamps 7-day r2_gc_after and preserves R2 object.
    const softDelist = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.retro/status",
      { status: "delisted", reason: "Temporarily unlisted" },
    );
    expect(softDelist.status).toBe(200);
    expect(await harness.apksBucket.head(`${APK_SHA_1}.apk`)).not.toBeNull();
    const afterSoft = await apiJson<GetAppResponse>(
      harness,
      "GET",
      "/api/admin/apps/org.example.retro",
    );
    expect(afterSoft.body.releases[0]?.variants[0]?.r2GcAfter).not.toBeNull();
    expect(afterSoft.body.releases[0]?.variants[0]?.r2Present).toBe(true);

    // Immediate GC delist deletes R2 object and flips r2_present = 0.
    const hardDelist = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.retro/status",
      { status: "delisted", reason: "DMCA takedown", immediateGc: true },
    );
    expect(hardDelist.status).toBe(200);
    expect(await harness.apksBucket.head(`${APK_SHA_1}.apk`)).toBeNull();
    const afterHard = await apiJson<GetAppResponse>(
      harness,
      "GET",
      "/api/admin/apps/org.example.retro",
    );
    expect(afterHard.body.releases[0]?.variants[0]?.r2Present).toBe(false);

    // Delete requires reason.
    const badDelete = await apiJson<{ error: string }>(
      harness,
      "DELETE",
      "/api/admin/apps/org.example.retro",
      {},
    );
    expect(badDelete.status).toBe(400);
    expect(badDelete.body.error).toBe("reason_required");

    const delOk = await apiJson<{ deleted: true; packageName: string }>(
      harness,
      "DELETE",
      "/api/admin/apps/org.example.retro",
      { reason: "Cleanup test app" },
    );
    expect(delOk.status).toBe(200);
    expect(delOk.body).toEqual({
      deleted: true,
      packageName: "org.example.retro",
    });

    // Audit log captured all mutations for org.example.retro.
    const audit = await apiJson<ListAuditLogResponse>(
      harness,
      "GET",
      "/api/admin/audit-log?package=org.example.retro",
    );
    expect(audit.status).toBe(200);
    const actions = audit.body.entries.map((entry) => entry.action);
    expect(actions).toContain("app.create");
    expect(actions).toContain("app.update");
    expect(actions).toContain("app.status");
    expect(actions).toContain("app.delete");
  });

  it("manages certs, releases, quarantine overrides, allowAddCert, promote, rollback, delete, and GC protection", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.emu", "emu");

    // Add cert & revoke cert (requiring reason).
    const addedCert = await apiJson<AddCertResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.emu/certs",
      {
        sha256Fingerprint: CERT_1,
        label: "Primary key",
        reason: "Initial key onboarding",
      },
    );
    expect(addedCert.status).toBe(201);
    expect(addedCert.body.cert.active).toBe(true);

    const revoked = await apiJson<{ cert: { active: boolean } }>(
      harness,
      "POST",
      `/api/admin/apps/org.example.emu/certs/${addedCert.body.cert.id}/revoke`,
      { reason: "Rotated upstream" },
    );
    expect(revoked.status).toBe(200);
    expect(revoked.body.cert.active).toBe(false);

    // Seed 3 APK files in R2.
    harness.apksBucket.seed(`${APK_SHA_1}.apk`, APK_BYTES_1);
    harness.apksBucket.seed(`${APK_SHA_2}.apk`, APK_BYTES_2);
    harness.apksBucket.seed(`${APK_SHA_3}.apk`, APK_BYTES_3);

    // Release v1 created with allowAddCert and promoted.
    const rel1 = await apiJson<CreateReleaseResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.emu/releases",
      {
        versionCode: 1,
        versionName: "1.0",
        releasedAt: "2026-11-01T00:00:00Z",
        promote: true,
        allowAddCert: {
          sha256Fingerprint: CERT_2,
          label: "New release key",
          reason: "First release with rotated key",
        },
        variants: [makeVariantInput(APK_SHA_1, APK_BYTES_1.byteLength)],
      },
    );
    expect(rel1.status).toBe(201);
    expect(rel1.body.promoted).toBe(true);
    expect(rel1.body.addedCert?.sha256Fingerprint).toBe(CERT_2);

    // Release v2 quarantined; cannot promote without overrideQuarantine + reason.
    const rel2 = await apiJson<CreateReleaseResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.emu/releases",
      {
        versionCode: 2,
        versionName: "2.0",
        releasedAt: "2026-11-10T00:00:00Z",
        quarantineReasons: ["new_dangerous_permissions"],
        variants: [makeVariantInput(APK_SHA_2, APK_BYTES_2.byteLength)],
      },
    );
    expect(rel2.status).toBe(201);
    expect(rel2.body.release.state).toBe("quarantined");

    const blockedPromote = await apiJson<{ error: string }>(
      harness,
      "POST",
      `/api/admin/apps/org.example.emu/releases/${rel2.body.release.id}/promote`,
      {},
    );
    expect(blockedPromote.status).toBe(409);

    const promoteV2 = await apiJson<PromoteReleaseResponse>(
      harness,
      "POST",
      `/api/admin/apps/org.example.emu/releases/${rel2.body.release.id}/promote`,
      { overrideQuarantine: true, reason: "Reviewed permission diff" },
    );
    expect(promoteV2.status).toBe(200);
    expect(promoteV2.body.previousReleaseId).toBe(rel1.body.release.id);

    // Release v3 promoted -> v1 is no longer approved or previous, v2 is previous, v3 is approved.
    const rel3 = await apiJson<CreateReleaseResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.emu/releases",
      {
        versionCode: 3,
        versionName: "3.0",
        releasedAt: "2026-11-20T00:00:00Z",
        promote: true,
        variants: [makeVariantInput(APK_SHA_3, APK_BYTES_3.byteLength)],
      },
    );
    expect(rel3.status).toBe(201);

    // Force all variants' r2_gc_after to the past to test GC protection of approved & previous releases.
    harness.catalogDb.exec(
      "UPDATE release_variants SET r2_gc_after = '2020-01-01T00:00:00.000Z'",
    );

    const gcDry = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: true },
    );
    expect(gcDry.status).toBe(200);
    expect(gcDry.body.dryRun).toBe(true);
    expect(gcDry.body.candidates.map((c) => c.releaseId)).toEqual([
      rel1.body.release.id,
    ]);

    const gcRun = await apiJson<RunGcResponse>(
      harness,
      "POST",
      "/api/admin/gc",
      { dryRun: false },
    );
    expect(gcRun.status).toBe(200);
    expect(gcRun.body.deletedCount).toBe(1);
    // v1 APK deleted, v2 (previous) & v3 (approved) preserved!
    expect(await harness.apksBucket.head(`${APK_SHA_1}.apk`)).toBeNull();
    expect(await harness.apksBucket.head(`${APK_SHA_2}.apk`)).not.toBeNull();
    expect(await harness.apksBucket.head(`${APK_SHA_3}.apk`)).not.toBeNull();

    // Cannot delete approved or previous release.
    const delActive = await apiJson<{ error: string }>(
      harness,
      "DELETE",
      `/api/admin/apps/org.example.emu/releases/${rel3.body.release.id}`,
    );
    expect(delActive.status).toBe(409);

    // Can delete old v1 release.
    const delOld = await apiJson<{ deleted: true; releaseId: number }>(
      harness,
      "DELETE",
      `/api/admin/apps/org.example.emu/releases/${rel1.body.release.id}`,
    );
    expect(delOld.status).toBe(200);

    // Rollback restores v2 as active and marks v3 rolled_back.
    const rollback = await apiJson<RollbackAppResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.emu/rollback",
      { reason: "Crash on startup in v3" },
    );
    expect(rollback.status).toBe(200);
    expect(rollback.body.activeReleaseId).toBe(rel2.body.release.id);
    expect(rollback.body.rolledBackReleaseId).toBe(rel3.body.release.id);
  });

  it("handles single-shot and multipart APK uploads plus asset upload and art streaming", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.art", "art");

    // Single-shot APK upload + idempotency.
    const single1 = await worker.fetch(
      new Request(`${ADMIN_BASE}/api/admin/uploads/apk/${APK_SHA_1}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${CLI_TOKEN}`,
          "Content-Type": "application/vnd.android.package-archive",
          "X-Expected-Size": String(APK_BYTES_1.byteLength),
        },
        body: APK_BYTES_1,
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(single1.status).toBe(200);
    const s1Body = await single1.json<ApkUploadSingleResponse>();
    expect(s1Body.alreadyExisted).toBe(false);
    expect(s1Body.sizeBytes).toBe(APK_BYTES_1.byteLength);

    const single2 = await worker.fetch(
      new Request(`${ADMIN_BASE}/api/admin/uploads/apk/${APK_SHA_1}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${CLI_TOKEN}`,
          "X-Expected-Size": String(APK_BYTES_1.byteLength),
        },
        body: APK_BYTES_1,
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(single2.status).toBe(200);
    const s2Body = await single2.json<ApkUploadSingleResponse>();
    expect(s2Body.alreadyExisted).toBe(true);

    // Multipart APK upload: split APK_BYTES_2 across 2 parts.
    const splitAt = 10;
    const part1Bytes = APK_BYTES_2.subarray(0, splitAt);
    const part2Bytes = APK_BYTES_2.subarray(splitAt);

    const initRes = await apiJson<ApkUploadInitResponse>(
      harness,
      "POST",
      "/api/admin/uploads/apk/init",
      { sha256: APK_SHA_2, sizeBytes: APK_BYTES_2.byteLength },
    );
    expect(initRes.status).toBe(200);
    expect(initRes.body.alreadyExisted).toBe(false);
    const uploadId = initRes.body.uploadId;

    const p1Res = await worker.fetch(
      new Request(
        `${ADMIN_BASE}/api/admin/uploads/apk/${APK_SHA_2}/parts/1?uploadId=${encodeURIComponent(uploadId)}`,
        {
          method: "PUT",
          headers: { Authorization: `Bearer ${CLI_TOKEN}` },
          body: part1Bytes,
        },
      ),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(p1Res.status).toBe(200);
    const p1Body = await p1Res.json<ApkUploadPartResponse>();

    const p2Res = await worker.fetch(
      new Request(
        `${ADMIN_BASE}/api/admin/uploads/apk/${APK_SHA_2}/parts/2?uploadId=${encodeURIComponent(uploadId)}`,
        {
          method: "PUT",
          headers: { Authorization: `Bearer ${CLI_TOKEN}` },
          body: part2Bytes,
        },
      ),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(p2Res.status).toBe(200);
    const p2Body = await p2Res.json<ApkUploadPartResponse>();

    const completeRes = await apiJson<ApkUploadCompleteResponse>(
      harness,
      "POST",
      `/api/admin/uploads/apk/${APK_SHA_2}/complete`,
      {
        uploadId,
        sizeBytes: APK_BYTES_2.byteLength,
        parts: [
          { partNumber: p1Body.partNumber, etag: p1Body.etag },
          { partNumber: p2Body.partNumber, etag: p2Body.etag },
        ],
      },
    );
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.sizeBytes).toBe(APK_BYTES_2.byteLength);
    expect(harness.apksBucket.getRaw(`${APK_SHA_2}.apk`)).toEqual(APK_BYTES_2);

    // Asset upload + metadata + streaming.
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]);
    const webpSha = sha256Hex(webpBytes);
    const uploadAssetRes = await worker.fetch(
      new Request(
        `${ADMIN_BASE}/api/admin/uploads/asset?key=${encodeURIComponent(`public/art/${webpSha}.webp`)}`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${CLI_TOKEN}`,
            "Content-Type": "image/webp",
          },
          body: webpBytes,
        },
      ),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(uploadAssetRes.status).toBe(200);

    const createAssetRes = await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.art/assets",
      {
        kind: "icon",
        rawR2Key: `raw/${webpSha}.png`,
        webpSha256: webpSha,
        width: 512,
        height: 512,
        sourceUrl: "https://art.example/icon.png",
        rightsBasis: "MIT repo icon",
      },
    );
    expect(createAssetRes.status).toBe(201);

    const streamArt = await worker.fetch(
      new Request(`${ADMIN_BASE}/api/admin/assets/art/${webpSha}.webp`, {
        headers: { Authorization: `Bearer ${CLI_TOKEN}` },
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(streamArt.status).toBe(200);
    expect(streamArt.headers.get("Content-Type")).toBe("image/webp");
    expect(new Uint8Array(await streamArt.arrayBuffer())).toEqual(webpBytes);
  });
});

describe("Admin Worker API: store-wide ops and 5 publish endpoints", () => {
  it("handles capability-tags, client-releases, degrade settings, and all 5 publish endpoints", async () => {
    const harness = createAuthedHarness();

    // Capability tag with colon (e.g. vulkan:1.1) and delete guard when referenced.
    const createTag = await apiJson<CreateCapabilityTagResponse>(
      harness,
      "POST",
      "/api/admin/capability-tags",
      {
        tag: "vulkan:1.1",
        label: "Vulkan 1.1",
        minClientVersionCode: 1,
      },
    );
    expect(createTag.status).toBe(201);
    expect(createTag.body.capabilityTag.tag).toBe("vulkan:1.1");

    await seedApp(harness, "org.example.cap", "cap", ["vulkan:1.1"]);

    const blockedTagDel = await apiJson<{ error: string }>(
      harness,
      "DELETE",
      `/api/admin/capability-tags/${encodeURIComponent("vulkan:1.1")}`,
    );
    expect(blockedTagDel.status).toBe(409);

    // Client release + set-current.
    harness.apksBucket.seed(`${CLIENT_APK_SHA}.apk`, CLIENT_APK_BYTES);
    const cr1 = await apiJson<CreateClientReleaseResponse>(
      harness,
      "POST",
      "/api/admin/client-releases",
      {
        versionCode: 1,
        versionName: "0.1.0",
        releasedAt: "2026-11-01T00:00:00Z",
        changelog: ["Initial client"],
        sha256: CLIENT_APK_SHA,
        sizeBytes: CLIENT_APK_BYTES.byteLength,
        minSdk: 26,
        upstreamUrl: "https://tshop.example/client-1.apk",
        minSupportedVersionCode: 1,
        setCurrent: true,
      },
    );
    expect(cr1.status).toBe(201);
    expect(cr1.body.clientRelease.isCurrent).toBe(true);

    const cr2 = await apiJson<CreateClientReleaseResponse>(
      harness,
      "POST",
      "/api/admin/client-releases",
      {
        versionCode: 2,
        versionName: "0.2.0",
        releasedAt: "2026-11-20T00:00:00Z",
        changelog: ["Faster downloads"],
        sha256: CLIENT_APK_SHA,
        sizeBytes: CLIENT_APK_BYTES.byteLength,
        minSdk: 26,
        upstreamUrl: "https://tshop.example/client-2.apk",
        minSupportedVersionCode: 1,
      },
    );
    expect(cr2.status).toBe(201);
    expect(cr2.body.clientRelease.isCurrent).toBe(false);

    const setCurrent = await apiJson<{
      clientRelease: { versionCode: number; isCurrent: boolean };
    }>(harness, "POST", "/api/admin/client-releases/2/set-current");
    expect(setCurrent.status).toBe(200);
    expect(setCurrent.body.clientRelease.isCurrent).toBe(true);

    // Idempotent re-submit with same versionCode and sha256 returns 200.
    const cr2Idempotent = await apiJson<CreateClientReleaseResponse>(
      harness,
      "POST",
      "/api/admin/client-releases",
      {
        versionCode: 2,
        versionName: "0.2.0",
        releasedAt: "2026-11-20T00:00:00Z",
        changelog: ["Faster downloads"],
        sha256: CLIENT_APK_SHA,
        sizeBytes: CLIENT_APK_BYTES.byteLength,
        minSdk: 26,
        upstreamUrl: "https://tshop.example/client-2.apk",
        minSupportedVersionCode: 1,
        setCurrent: true,
      },
    );
    expect(cr2Idempotent.status).toBe(200);
    expect(cr2Idempotent.body.clientRelease.isCurrent).toBe(true);

    // Same versionCode with a different sha256 still returns 409 conflict.
    const cr2Conflict = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/client-releases",
      {
        versionCode: 2,
        versionName: "0.2.0",
        releasedAt: "2026-11-20T00:00:00Z",
        changelog: ["Tampered build"],
        sha256: "e".repeat(64),
        sizeBytes: CLIENT_APK_BYTES.byteLength,
        minSdk: 26,
        upstreamUrl: "https://tshop.example/client-2-bad.apk",
        minSupportedVersionCode: 1,
      },
    );
    expect(cr2Conflict.status).toBe(409);

    // Degrade settings GET & PUT.
    const degInitial = await apiJson<GetDegradeSettingsResponse>(
      harness,
      "GET",
      "/api/admin/settings/degrade",
    );
    expect(degInitial.status).toBe(200);
    expect(degInitial.body.settings.mode).toBe("normal");

    const degOn = await apiJson<GetDegradeSettingsResponse>(
      harness,
      "PUT",
      "/api/admin/settings/degrade",
      {
        mode: "degrade",
        degradeApkBaseUrl: "https://fallback.tshop.example/apk",
        pagesProject: "tshop-prod",
        reason: "Origin incident",
      },
    );
    expect(degOn.status).toBe(200);
    expect(degOn.body.activeApkBaseUrl).toBe(
      "https://fallback.tshop.example/apk",
    );

    // Publish endpoints:
    // 1. bundle (with includeBackup)
    const bundleRes = await apiJson<PublishBundle>(
      harness,
      "POST",
      "/api/admin/publish/bundle",
      { includeBackup: true },
    );
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.body.activeApkBaseUrl).toBe(
      "https://fallback.tshop.example/apk",
    );
    expect(bundleRes.body.currentClientRelease?.version_code).toBe(2);
    expect(bundleRes.body.backup?.catalogTables.apps).toBeDefined();

    // 2. verify-apks
    const verifyRes = await apiJson<VerifyApksResponse>(
      harness,
      "POST",
      "/api/admin/publish/verify-apks",
      {
        apks: [
          {
            sha256: CLIENT_APK_SHA,
            expectedSizeBytes: CLIENT_APK_BYTES.byteLength,
          },
          { sha256: "f".repeat(64), expectedSizeBytes: 123 },
        ],
      },
    );
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.allValid).toBe(false);
    expect(verifyRes.body.results[0]?.sizeMatches).toBe(true);
    expect(verifyRes.body.results[1]?.exists).toBe(false);

    // 3. r2-artifacts
    const catalogJson = JSON.stringify({ schemaVersion: 1, entries: [] });
    const catalogSha = sha256Hex(catalogJson);
    const r2Res = await apiJson<UploadR2ArtifactsResponse>(
      harness,
      "PUT",
      "/api/admin/publish/r2-artifacts",
      {
        catalogSha256: catalogSha,
        catalogJson,
        pointerJson: JSON.stringify({ catalogSha256: catalogSha }),
        statsJson: JSON.stringify({ totals: { apps: 0 } }),
        statsHtml: "<html>stats</html>",
      },
    );
    expect(r2Res.status).toBe(200);
    expect(r2Res.body.uploadedKeys).toContain("public/pointer.json");
    expect(
      await harness.assetsBucket.head(
        `public/catalog/catalog-${catalogSha}.json`,
      ),
    ).not.toBeNull();

    // 4. backup
    const backupRes = await apiJson<UploadBackupResponse>(
      harness,
      "PUT",
      "/api/admin/publish/backup/2026-11-30",
      {
        date: "2026-11-30",
        catalogJson: "{}",
        analyticsJson: "{}",
        catalogSql: "BEGIN; COMMIT;",
        analyticsSql: "BEGIN; COMMIT;",
      },
    );
    expect(backupRes.status).toBe(200);
    expect(backupRes.body.uploadedKeys).toEqual([
      "backups/2026-11-30/catalog.json",
      "backups/2026-11-30/analytics.json",
      "backups/2026-11-30/catalog.sql",
      "backups/2026-11-30/analytics.sql",
    ]);

    // 5. receipt (invoked via publish job token so jobs row transitions to succeeded + creates anomaly alert)
    const jobToken = "tshop_job_receipt_token";
    const now = new Date().toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    harness.catalogDb.exec(`
      INSERT INTO jobs (id, kind, status, created_by, created_at, token_hash, token_expires_at)
      VALUES ('job-pub-99', 'publish', 'running', 'signer@tshop.example', '${now}', '${sha256Hex(jobToken)}', '${future}');
    `);

    const receiptRaw = await worker.fetch(
      new Request(`${ADMIN_BASE}/api/admin/publish/receipt`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jobToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          generatedAt: "2026-11-30T12:00:00.000Z",
          schemaVersion: 1,
          minClientVersionCode: 1,
          keyId: "prod-1",
          catalogSha256: catalogSha,
          pagesDeploymentId: "deploy-xyz",
          apkBaseUrl: "https://fallback.tshop.example/apk",
          entryCount: 1,
          trigger: "job",
          anomalies: [
            {
              packageName: "org.example.cap",
              utcDay: "2026-11-29",
              rawDemand: 500,
              clampedDemand: 50,
              ceiling: 50,
              trailingMedian: 0,
              rawInstalls: 500,
              rawUpdates: 0,
            },
          ],
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(receiptRaw.status).toBe(201);
    const receiptBody = await receiptRaw.json<PublishReceiptResponse>();
    expect(receiptBody.alertsCreated).toBe(1);
    expect(receiptBody.jobUpdated).toBe(true);

    // Verify job marked succeeded, publish_history recorded, and alert can be acked & resolved.
    const jobRows = harness.catalogDb.queryRows<{ status: string }>(
      "SELECT status FROM jobs WHERE id = 'job-pub-99'",
    );
    expect(jobRows[0]?.status).toBe("succeeded");

    const history = await apiJson<ListPublishHistoryResponse>(
      harness,
      "GET",
      "/api/admin/publish-history",
    );
    expect(history.body.history).toHaveLength(1);
    expect(history.body.history[0]?.pagesDeploymentId).toBe("deploy-xyz");

    const alerts = await apiJson<ListAlertsResponse>(
      harness,
      "GET",
      "/api/admin/alerts?status=open&severity=warning",
    );
    expect(alerts.body.alerts).toHaveLength(1);
    const alertId = alerts.body.alerts[0].id;

    const acked = await apiJson<{ alert: { status: string } }>(
      harness,
      "PATCH",
      `/api/admin/alerts/${alertId}`,
      { status: "acknowledged" },
    );
    expect(acked.body.alert.status).toBe("acknowledged");

    const resolved = await apiJson<{
      alert: { status: string; resolvedAt: string | null };
    }>(harness, "PATCH", `/api/admin/alerts/${alertId}`, {
      status: "resolved",
    });
    expect(resolved.body.alert.status).toBe("resolved");
    expect(resolved.body.alert.resolvedAt).not.toBeNull();
  });

  it("supports data-driven categories CRUD, app category validation, delete protection, and publish bundle inclusion", async () => {
    const harness = createAuthedHarness();

    // Migration seeds the 4 default categories in sort_order sequence.
    const initialList = await apiJson<ListCategoriesResponse>(
      harness,
      "GET",
      "/api/admin/categories",
    );
    expect(initialList.status).toBe(200);
    expect(initialList.body.categories.map((c) => c.id)).toEqual([
      "emulators",
      "frontends",
      "games",
      "utilities",
    ]);

    // Rejects invalid category ID slug.
    const invalidId = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/categories",
      { id: "PC Emulation", name: "PC Emulation" },
    );
    expect(invalidId.status).toBe(400);

    // Creates a custom category (default sortOrder appends after current max + 10).
    const created = await apiJson<MutateCategoryResponse>(
      harness,
      "POST",
      "/api/admin/categories",
      {
        id: "pc-emulation",
        name: { en: "PC Emulation", ja: "PCエミュレーション" },
        description: "x86 and Windows game runners",
      },
    );
    expect(created.status).toBe(201);
    expect(created.body.category.id).toBe("pc-emulation");
    expect(created.body.category.name).toEqual({
      en: "PC Emulation",
      ja: "PCエミュレーション",
    });
    expect(created.body.category.description).toEqual({
      en: "x86 and Windows game runners",
    });
    expect(created.body.category.sortOrder).toBe(50);

    // Rejects duplicate category ID.
    const duplicate = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/categories",
      { id: "pc-emulation", name: "Duplicate" },
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe("conflict");

    // Get single category.
    const fetched = await apiJson<GetCategoryResponse>(
      harness,
      "GET",
      "/api/admin/categories/pc-emulation",
    );
    expect(fetched.status).toBe(200);
    expect(fetched.body.category.id).toBe("pc-emulation");

    // Update name, sortOrder, and clear description.
    const updated = await apiJson<MutateCategoryResponse>(
      harness,
      "PATCH",
      "/api/admin/categories/pc-emulation",
      {
        name: "PC & Windows",
        description: null,
        sortOrder: 15,
        reason: "Promote PC emulation higher in browse",
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.body.category.name).toEqual({ en: "PC & Windows" });
    expect(updated.body.category.description).toBeNull();
    expect(updated.body.category.sortOrder).toBe(15);

    // List now reflects updated sortOrder (between emulators=10 and frontends=20).
    const reorderedList = await apiJson<ListCategoriesResponse>(
      harness,
      "GET",
      "/api/admin/categories",
    );
    expect(reorderedList.body.categories.map((c) => c.id)).toEqual([
      "emulators",
      "pc-emulation",
      "frontends",
      "games",
      "utilities",
    ]);

    // Rejects creating an app with an unknown category.
    const unknownCatApp = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.example.badcat",
        slug: "badcat",
        rehostMode: "rehost",
        name: "Bad Cat",
        summary: "Summary",
        description: ["Desc"],
        publisher: "Pub",
        homepageUrl: "https://example.org",
        primaryCategory: "non-existent",
        backdropColors: ["#112233"],
        seedRank: 1,
        licenseSpdx: "MIT",
      },
    );
    expect(unknownCatApp.status).toBe(400);
    expect(unknownCatApp.body.error).toBe("validation_failed");

    // Creates an app in the custom category.
    const customCatApp = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.example.winlator",
        slug: "winlator",
        rehostMode: "rehost",
        name: "Winlator",
        summary: "Run Windows apps",
        description: ["Runs x86 apps."],
        publisher: "Winlator Team",
        homepageUrl: "https://example.org/winlator",
        primaryCategory: "pc-emulation",
        backdropColors: ["#112233"],
        seedRank: 1,
        licenseSpdx: "MIT",
      },
    );
    expect(customCatApp.status).toBe(201);
    expect(customCatApp.body.app.primaryCategory).toBe("pc-emulation");

    // Rejects updating an app to an unknown category.
    const badPatch = await apiJson<{ error: string }>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.winlator",
      { primaryCategory: "does-not-exist" },
    );
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error).toBe("validation_failed");

    // Rejects deleting a category still referenced by an app.
    const blockedDelete = await apiJson<{
      error: string;
      details?: { referencingApps?: Array<string> };
    }>(harness, "DELETE", "/api/admin/categories/pc-emulation");
    expect(blockedDelete.status).toBe(409);
    expect(blockedDelete.body.error).toBe("conflict");
    expect(blockedDelete.body.details?.referencingApps).toEqual([
      "org.example.winlator",
    ]);

    // Publish bundle includes categories and backup snapshot includes categories table.
    const bundleRes = await apiJson<PublishBundle>(
      harness,
      "POST",
      "/api/admin/publish/bundle",
      { includeBackup: true },
    );
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.body.categories.map((c) => c.id)).toEqual([
      "emulators",
      "pc-emulation",
      "frontends",
      "games",
      "utilities",
    ]);
    expect(bundleRes.body.backup?.catalogTables.categories).toHaveLength(5);

    // Move app to emulators, then deleting pc-emulation succeeds.
    const moveRes = await apiJson<MutateAppResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.winlator",
      { primaryCategory: "emulators" },
    );
    expect(moveRes.status).toBe(200);

    const deleted = await apiJson<DeleteCategoryResponse>(
      harness,
      "DELETE",
      "/api/admin/categories/pc-emulation",
    );
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, id: "pc-emulation" });
  });
});

function createAuthedHarness(): TestHarness {
  const harness = createTestHarness();
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 86_400_000).toISOString();
  harness.catalogDb.exec(`
    INSERT INTO cli_tokens (id, token_hash, actor, label, created_at, expires_at)
    VALUES ('tok-1', '${sha256Hex(CLI_TOKEN)}', 'ops@tshop.example', 'test', '${now}', '${future}');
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
  capabilities: Array<string> = [],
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
      capabilities,
      backdropColors: ["#112233"],
      seedRank: 1,
      licenseSpdx: "MIT",
    },
  );
  expect(res.status).toBe(201);
}

function makeVariantInput(sha256: string, sizeBytes: number) {
  return {
    sha256,
    sizeBytes,
    abis: ["arm64-v8a"],
    minSdk: 26,
    targetSdk: 35,
    upstreamUrl: `https://example.org/${sha256.slice(0, 8)}.apk`,
  };
}

describe("Admin Console API additions: overview, tags PATCH, assets reorder, reject/quarantined, tokens, pagination", () => {
  it("serves overview, capability-tag PATCH, screenshot reorder/metadata, release reject & quarantined inbox, tokens CRUD, and filtered/cursor pagination", async () => {
    const harness = createAuthedHarness();
    await seedApp(harness, "org.example.alpha", "alpha");
    await seedApp(harness, "org.example.beta", "beta");

    // Flip beta to landing and publish alpha.
    const betaPatch = await apiJson<MutateAppResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.beta",
      {
        rehostMode: "landing",
        landingUrl: "https://beta.example/download",
        landingReason: "Proprietary release",
        reason: "Switch to landing",
      },
    );
    expect(betaPatch.status).toBe(200);

    const alphaPublish = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.alpha/status",
      { status: "published" },
    );
    expect(alphaPublish.status).toBe(200);

    // Capability tag create + PATCH.
    const createTag = await apiJson<CreateCapabilityTagResponse>(
      harness,
      "POST",
      "/api/admin/capability-tags",
      {
        tag: "two-screen",
        label: { en: "Dual screen", ja: "デュアル画面" },
        minClientVersionCode: 10,
      },
    );
    expect(createTag.status).toBe(201);

    const patchTag = await apiJson<UpdateCapabilityTagResponse>(
      harness,
      "PATCH",
      "/api/admin/capability-tags/two-screen",
      {
        label: { en: "Two displays", ja: "デュアル画面" },
        minClientVersionCode: 12,
        reason: "Clarify wording",
      },
    );
    expect(patchTag.status).toBe(200);
    expect(patchTag.body.capabilityTag.label).toEqual({
      en: "Two displays",
      ja: "デュアル画面",
    });
    expect(patchTag.body.capabilityTag.minClientVersionCode).toBe(12);

    // Icon + two screenshots -> reorder + metadata update.
    const iconRes = await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.alpha/assets",
      {
        kind: "icon",
        rawR2Key: "raw/org.example.alpha/icon/icon.png",
        webpSha256: "a".repeat(64),
        width: 512,
        height: 512,
        sourceUrl: "https://alpha.example/icon.png",
        rightsBasis: "MIT repo",
      },
    );
    expect(iconRes.status).toBe(201);

    const shot1 = await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.alpha/assets",
      {
        kind: "screenshot",
        rawR2Key: "raw/org.example.alpha/screenshot/1.png",
        webpSha256: "b".repeat(64),
        thumbWebpSha256: "c".repeat(64),
        width: 1920,
        height: 1080,
        sourceUrl: "https://alpha.example/1.png",
        rightsBasis: "MIT repo",
      },
    );
    const shot2 = await apiJson<CreateAssetResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.alpha/assets",
      {
        kind: "screenshot",
        rawR2Key: "raw/org.example.alpha/screenshot/2.png",
        webpSha256: "d".repeat(64),
        thumbWebpSha256: "e".repeat(64),
        width: 1920,
        height: 1080,
        sourceUrl: "https://alpha.example/2.png",
        rightsBasis: "MIT repo",
      },
    );
    expect(shot1.status).toBe(201);
    expect(shot2.status).toBe(201);

    const reorderRes = await apiJson<ReorderAppAssetsResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.example.alpha/assets/reorder",
      {
        assetIds: [shot2.body.asset.id, shot1.body.asset.id],
        updates: [
          {
            assetId: shot2.body.asset.id,
            sourceUrl: "https://alpha.example/updated-2.png",
            rightsBasis: "Official press kit",
          },
        ],
      },
    );
    expect(reorderRes.status).toBe(200);
    const screenshots = reorderRes.body.assets.filter(
      (a) => a.kind === "screenshot",
    );
    expect(screenshots.map((s) => s.id)).toEqual([
      shot2.body.asset.id,
      shot1.body.asset.id,
    ]);
    expect(screenshots[0]?.sortOrder).toBe(0);
    expect(screenshots[0]?.sourceUrl).toBe(
      "https://alpha.example/updated-2.png",
    );
    expect(screenshots[0]?.rightsBasis).toBe("Official press kit");

    // Create an approved release and a quarantined release on alpha.
    const approvedRel = await apiJson<CreateReleaseResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.alpha/releases",
      {
        versionCode: 100,
        versionName: "1.0.0",
        releasedAt: "2026-12-01T00:00:00Z",
        promote: true,
        variants: [makeVariantInput(APK_SHA_1, APK_BYTES_1.byteLength)],
      },
    );
    expect(approvedRel.status).toBe(201);

    const quarantinedRel = await apiJson<CreateReleaseResponse>(
      harness,
      "POST",
      "/api/admin/apps/org.example.alpha/releases",
      {
        versionCode: 101,
        versionName: "1.0.1",
        releasedAt: "2026-12-02T00:00:00Z",
        quarantineReasons: ["untrusted_cert"],
        variants: [makeVariantInput(APK_SHA_2, APK_BYTES_2.byteLength)],
      },
    );
    expect(quarantinedRel.status).toBe(201);
    expect(quarantinedRel.body.release.state).toBe("quarantined");

    // List apps with rehostMode, needsAttention, and includeSummary.
    const filteredApps = await apiJson<ListAppsResponse>(
      harness,
      "GET",
      "/api/admin/apps?rehostMode=rehost&needsAttention=1&includeSummary=1",
    );
    expect(filteredApps.status).toBe(200);
    expect(filteredApps.body.apps.map((a) => a.packageName)).toEqual([
      "org.example.alpha",
    ]);
    expect(
      filteredApps.body.summaries?.["org.example.alpha"]?.quarantinedCount,
    ).toBe(1);
    expect(
      filteredApps.body.summaries?.["org.example.alpha"]?.approvedRelease
        ?.versionName,
    ).toBe("1.0.0");
    expect(
      filteredApps.body.summaries?.["org.example.alpha"]?.iconWebpSha256,
    ).toBe("a".repeat(64));

    // Quarantined inbox lists the quarantined release with app summary.
    const quarantinedInbox = await apiJson<ListQuarantinedReleasesResponse>(
      harness,
      "GET",
      "/api/admin/releases/quarantined",
    );
    expect(quarantinedInbox.status).toBe(200);
    expect(quarantinedInbox.body.releases).toHaveLength(1);
    expect(quarantinedInbox.body.releases[0]?.app.packageName).toBe(
      "org.example.alpha",
    );
    expect(quarantinedInbox.body.releases[0]?.app.iconWebpSha256).toBe(
      "a".repeat(64),
    );

    // Overview counts apps, quarantined releases, open alerts, and unpublished changes.
    harness.catalogDb.exec(`
      INSERT INTO ops_alerts (severity, kind, package_name, summary, details_json, status, created_at)
      VALUES
        ('critical', 'publish_failed', NULL, 'Crit alert', '{}', 'open', '2026-12-02T01:00:00Z'),
        ('warning', 'quarantined', 'org.example.alpha', 'Warn alert', '{}', 'open', '2026-12-02T02:00:00Z'),
        ('info', 'note', NULL, 'Info alert', '{}', 'open', '2026-12-02T03:00:00Z');
    `);

    const overview = await apiJson<AdminOverviewResponse>(
      harness,
      "GET",
      "/api/admin/overview",
    );
    expect(overview.status).toBe(200);
    expect(overview.body.apps).toEqual({
      total: 2,
      published: 1,
      draft: 1,
      delisted: 0,
    });
    expect(overview.body.quarantinedReleasesCount).toBe(1);
    expect(overview.body.openAlerts).toEqual({
      total: 3,
      critical: 1,
      warning: 1,
      info: 1,
    });
    expect(overview.body.hasUnpublishedChanges).toBe(true);

    // Reject quarantined release with mandatory reason.
    const rejectMissingReason = await apiJson<{ error: string }>(
      harness,
      "POST",
      `/api/admin/apps/org.example.alpha/releases/${quarantinedRel.body.release.id}/reject`,
      {},
    );
    expect(rejectMissingReason.status).toBe(400);

    const rejectRes = await apiJson<RejectReleaseResponse>(
      harness,
      "POST",
      `/api/admin/apps/org.example.alpha/releases/${quarantinedRel.body.release.id}/reject`,
      { reason: "Unexpected signing certificate" },
    );
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.release.state).toBe("rejected");

    const emptyQuarantine = await apiJson<ListQuarantinedReleasesResponse>(
      harness,
      "GET",
      "/api/admin/releases/quarantined",
    );
    expect(emptyQuarantine.body.releases).toHaveLength(0);

    // Tokens list & revoke (never leaks token_hash).
    const secondToken = "tshop_cli_second_token_to_revoke";
    const farFuture = new Date(Date.now() + 86_400_000).toISOString();
    harness.catalogDb.exec(`
      INSERT INTO cli_tokens (id, token_hash, actor, label, created_at, expires_at)
      VALUES ('tok-extra', '${sha256Hex(secondToken)}', 'bob@tshop.example', 'laptop', '2026-12-02T00:00:00Z', '${farFuture}');
    `);

    const tokensRes = await apiJson<ListTokensResponse>(
      harness,
      "GET",
      "/api/admin/tokens",
    );
    expect(tokensRes.status).toBe(200);
    expect(tokensRes.body.tokens.map((t) => t.id)).toContain("tok-extra");
    expect("token_hash" in (tokensRes.body.tokens[0] ?? {})).toBe(false);

    const revokeRes = await apiJson<RevokeTokenResponse>(
      harness,
      "DELETE",
      "/api/admin/tokens/tok-extra",
    );
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body).toEqual({ revoked: true, tokenId: "tok-extra" });

    const activeTokensAfter = await apiJson<ListTokensResponse>(
      harness,
      "GET",
      "/api/admin/tokens",
    );
    expect(activeTokensAfter.body.tokens.map((t) => t.id)).not.toContain(
      "tok-extra",
    );

    const allTokensAfter = await apiJson<ListTokensResponse>(
      harness,
      "GET",
      "/api/admin/tokens?includeRevoked=1",
    );
    expect(
      allTokensAfter.body.tokens.find((t) => t.id === "tok-extra")?.status,
    ).toBe("revoked");

    // Audit log filter by action & actor + cursor pagination.
    const auditPage1 = await apiJson<ListAuditLogResponse>(
      harness,
      "GET",
      "/api/admin/audit-log?limit=2&actor=ops@tshop.example",
    );
    expect(auditPage1.status).toBe(200);
    expect(auditPage1.body.entries).toHaveLength(2);
    expect(auditPage1.body.nextCursor).toBeTypeOf("number");

    const auditPage2 = await apiJson<ListAuditLogResponse>(
      harness,
      "GET",
      `/api/admin/audit-log?limit=2&actor=ops@tshop.example&cursor=${auditPage1.body.nextCursor}`,
    );
    expect(auditPage2.status).toBe(200);
    expect(auditPage2.body.entries).toHaveLength(2);
    expect(auditPage2.body.entries[0]?.id).not.toBe(
      auditPage1.body.entries[0]?.id,
    );
    expect(auditPage2.body.entries[0]?.id).not.toBe(
      auditPage1.body.entries[1]?.id,
    );

    const auditByAction = await apiJson<ListAuditLogResponse>(
      harness,
      "GET",
      "/api/admin/audit-log?action=release.reject",
    );
    expect(auditByAction.status).toBe(200);
    expect(auditByAction.body.entries).toHaveLength(1);
    expect(auditByAction.body.entries[0]?.action).toBe("release.reject");

    // Alerts cursor pagination.
    const alertsPage1 = await apiJson<ListAlertsResponse>(
      harness,
      "GET",
      "/api/admin/alerts?limit=2",
    );
    expect(alertsPage1.status).toBe(200);
    expect(alertsPage1.body.alerts).toHaveLength(2);
    expect(alertsPage1.body.nextCursor).toBeTypeOf("number");

    const alertsPage2 = await apiJson<ListAlertsResponse>(
      harness,
      "GET",
      `/api/admin/alerts?limit=2&cursor=${alertsPage1.body.nextCursor}`,
    );
    expect(alertsPage2.status).toBe(200);
    expect(alertsPage2.body.alerts).toHaveLength(1);
    expect(alertsPage2.body.nextCursor).toBeNull();
  });

  it("normalizes searchTags, supports incremental add/remove, and bulk backfills alias keywords", async () => {
    const harness = createAuthedHarness();

    const createDolphin = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.dolphinemu.dolphinemu",
        slug: "dolphin",
        rehostMode: "rehost",
        name: { en: "Dolphin" },
        summary: { en: "Console emulator" },
        description: { en: ["High-performance emulator."] },
        publisher: "Dolphin Team",
        homepageUrl: "https://dolphin-emu.org",
        primaryCategory: "emulators",
        searchTags: ["  GameCube ", "gamecube", "  ", "Wii   Console"],
        backdropColors: ["#112233"],
        seedRank: 1,
        licenseSpdx: "GPL-2.0-or-later",
      },
    );
    expect(createDolphin.status).toBe(201);
    expect(createDolphin.body.app.searchTags).toEqual([
      "GameCube",
      "Wii Console",
    ]);

    const createPpsspp = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.ppsspp.ppsspp",
        slug: "ppsspp",
        rehostMode: "rehost",
        name: { en: "PPSSPP" },
        summary: { en: "Handheld emulator" },
        description: { en: ["Fast emulator."] },
        publisher: "Henrik Rydgard",
        homepageUrl: "https://ppsspp.org",
        primaryCategory: "emulators",
        searchTags: [],
        backdropColors: ["#112233"],
        seedRank: 2,
        licenseSpdx: "GPL-2.0-or-later",
      },
    );
    expect(createPpsspp.status).toBe(201);
    expect(createPpsspp.body.app.searchTags).toEqual([]);

    // Reject combining searchTags with addSearchTags/removeSearchTags.
    const conflictPatch = await apiJson<{ error: string }>(
      harness,
      "PATCH",
      "/api/admin/apps/org.dolphinemu.dolphinemu",
      {
        searchTags: ["gamecube"],
        addSearchTags: ["gcn"],
      },
    );
    expect(conflictPatch.status).toBe(400);
    expect(conflictPatch.body.error).toBe("bad_request");

    // Incremental add + remove (case-insensitive) via PATCH.
    const incrementalPatch = await apiJson<MutateAppResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.dolphinemu.dolphinemu",
      {
        addSearchTags: ["gcn", "gamecube", "nintendo"],
        removeSearchTags: ["WII CONSOLE"],
        reason: "Add Dolphin alias keywords",
      },
    );
    expect(incrementalPatch.status).toBe(200);
    expect(incrementalPatch.body.app.searchTags).toEqual([
      "GameCube",
      "gcn",
      "nintendo",
    ]);

    // Reject duplicate resolved targets in the same bulk batch (package + slug).
    const dupBulk = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/apps/search-tags",
      {
        items: [
          { app: "org.dolphinemu.dolphinemu", searchTags: ["wii"] },
          { app: "dolphin", searchTags: ["ngc"] },
        ],
      },
    );
    expect(dupBulk.status).toBe(400);
    expect(dupBulk.body.error).toBe("bad_request");

    // Dry-run bulk backfill resolves packageName + slug and reports not_found without mutating DB.
    const dryRunRes = await apiJson<BulkUpdateSearchTagsResponse>(
      harness,
      "POST",
      "/api/admin/apps/search-tags",
      {
        mode: "merge",
        dryRun: true,
        items: [
          {
            app: "dolphin",
            searchTags: ["wii", "ngc"],
            removeSearchTags: ["NINTENDO"],
          },
          {
            app: "org.ppsspp.ppsspp",
            searchTags: ["psp", "playstation portable", "sony"],
          },
          {
            app: "com.missing.app",
            searchTags: ["missing"],
          },
        ],
      },
    );
    expect(dryRunRes.status).toBe(200);
    expect(dryRunRes.body.dryRun).toBe(true);
    expect(dryRunRes.body.updatedCount).toBe(2);
    expect(dryRunRes.body.unchangedCount).toBe(0);
    expect(dryRunRes.body.notFoundCount).toBe(1);
    expect(dryRunRes.body.results[0]).toMatchObject({
      input: "dolphin",
      packageName: "org.dolphinemu.dolphinemu",
      slug: "dolphin",
      status: "updated",
      added: ["wii", "ngc"],
      removed: ["nintendo"],
      after: ["GameCube", "gcn", "wii", "ngc"],
    });

    // Verify dry-run did not mutate persisted apps.
    const ppssppBefore = await apiJson<GetAppResponse>(
      harness,
      "GET",
      "/api/admin/apps/org.ppsspp.ppsspp",
    );
    expect(ppssppBefore.body.app.searchTags).toEqual([]);

    // Apply bulk backfill (merge).
    const applyRes = await apiJson<BulkUpdateSearchTagsResponse>(
      harness,
      "POST",
      "/api/admin/apps/search-tags",
      {
        mode: "merge",
        reason: "Backfill console aliases",
        items: [
          {
            app: "dolphin",
            searchTags: ["wii", "ngc"],
            removeSearchTags: ["NINTENDO"],
          },
          {
            app: "org.ppsspp.ppsspp",
            searchTags: ["psp", "playstation portable", "sony"],
          },
        ],
      },
    );
    expect(applyRes.status).toBe(200);
    expect(applyRes.body.dryRun).toBe(false);
    expect(applyRes.body.updatedCount).toBe(2);

    // Re-running identical merge is idempotent (unchanged).
    const idempotentRes = await apiJson<BulkUpdateSearchTagsResponse>(
      harness,
      "POST",
      "/api/admin/apps/search-tags",
      {
        mode: "merge",
        items: [
          { app: "org.dolphinemu.dolphinemu", searchTags: ["gamecube", "wii"] },
        ],
      },
    );
    expect(idempotentRes.status).toBe(200);
    expect(idempotentRes.body.updatedCount).toBe(0);
    expect(idempotentRes.body.unchangedCount).toBe(1);

    // Replace mode overwrites existing tags cleanly.
    const replaceRes = await apiJson<BulkUpdateSearchTagsResponse>(
      harness,
      "POST",
      "/api/admin/apps/search-tags",
      {
        mode: "replace",
        reason: "Normalize PPSSPP aliases",
        items: [{ app: "ppsspp", searchTags: ["psp", "sony psp"] }],
      },
    );
    expect(replaceRes.status).toBe(200);
    expect(replaceRes.body.results[0]?.after).toEqual(["psp", "sony psp"]);
    expect(replaceRes.body.results[0]?.removed).toEqual([
      "playstation portable",
      "sony",
    ]);

    const ppssppAfter = await apiJson<GetAppResponse>(
      harness,
      "GET",
      "/api/admin/apps/org.ppsspp.ppsspp",
    );
    expect(ppssppAfter.body.app.searchTags).toEqual(["psp", "sony psp"]);

    // Verify audit log entries recorded for backfill mutations.
    const backfillAudit = await apiJson<ListAuditLogResponse>(
      harness,
      "GET",
      "/api/admin/audit-log?action=app.search_tags.backfill",
    );
    expect(backfillAudit.status).toBe(200);
    expect(backfillAudit.body.entries).toHaveLength(3);
  });

  it("supports githubStars CRUD, clearing, bulk sync endpoint, and publish bundle export", async () => {
    const harness = createAuthedHarness();
    const createRes = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.dolphinemu.dolphinemu",
        slug: "dolphin",
        rehostMode: "rehost",
        name: { en: "Dolphin" },
        summary: { en: "GameCube and Wii emulator" },
        description: { en: ["Plays GameCube and Wii games."] },
        publisher: "Dolphin Team",
        homepageUrl: "https://github.com/dolphin-emu/dolphin",
        primaryCategory: "emulators",
        backdropColors: ["#112233"],
        seedRank: 100,
        githubStars: 13_500,
        sourceType: "github_release",
        sourceConfig: { repo: "dolphin-emu/dolphin" },
        licenseSpdx: "GPL-2.0-or-later",
      },
    );
    expect(createRes.status).toBe(201);
    expect(createRes.body.app.githubStars).toBe(13_500);
    expect(createRes.body.app.githubStarsUpdatedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T/,
    );

    // Reject negative githubStars.
    const invalidPatch = await apiJson<{ error: string }>(
      harness,
      "PATCH",
      "/api/admin/apps/org.dolphinemu.dolphinemu",
      { githubStars: -5 },
    );
    expect(invalidPatch.status).toBe(400);

    // Create a second app with no GitHub stars initially.
    const createSecond = await apiJson<MutateAppResponse>(
      harness,
      "POST",
      "/api/admin/apps",
      {
        packageName: "org.ppsspp.ppsspp",
        slug: "ppsspp",
        rehostMode: "rehost",
        name: { en: "PPSSPP" },
        summary: { en: "PSP emulator" },
        description: { en: ["Plays PSP games."] },
        publisher: "Henrik Rydgard",
        homepageUrl: "https://github.com/hrydgard/ppsspp",
        primaryCategory: "emulators",
        backdropColors: ["#223344"],
        seedRank: 100,
        licenseSpdx: "GPL-2.0-or-later",
      },
    );
    expect(createSecond.status).toBe(201);
    expect(createSecond.body.app.githubStars).toBeNull();
    expect(createSecond.body.app.githubStarsUpdatedAt).toBeNull();

    // Dry-run bulk update leaves rows untouched.
    const dryRes = await apiJson<BulkUpdateGitHubStarsResponse>(
      harness,
      "POST",
      "/api/admin/apps/github-stars",
      {
        dryRun: true,
        items: [
          { app: "dolphin", githubStars: 14_200 },
          { app: "org.ppsspp.ppsspp", githubStars: 11_800 },
          { app: "missing-slug", githubStars: 100 },
        ],
      },
    );
    expect(dryRes.status).toBe(200);
    expect(dryRes.body.dryRun).toBe(true);
    expect(dryRes.body.updatedCount).toBe(2);
    expect(dryRes.body.notFoundCount).toBe(1);

    const stillOld = await apiJson<GetAppResponse>(
      harness,
      "GET",
      "/api/admin/apps/org.ppsspp.ppsspp",
    );
    expect(stillOld.body.app.githubStars).toBeNull();

    // Duplicate target (by packageName and slug) is rejected.
    const dupRes = await apiJson<{ error: string }>(
      harness,
      "POST",
      "/api/admin/apps/github-stars",
      {
        items: [
          { app: "dolphin", githubStars: 14_200 },
          { app: "org.dolphinemu.dolphinemu", githubStars: 14_200 },
        ],
      },
    );
    expect(dupRes.status).toBe(400);

    // Apply bulk update.
    const applyRes = await apiJson<BulkUpdateGitHubStarsResponse>(
      harness,
      "POST",
      "/api/admin/apps/github-stars",
      {
        reason: "Refresh stars from GitHub",
        items: [
          { app: "dolphin", githubStars: 14_200 },
          { app: "org.ppsspp.ppsspp", githubStars: 11_800 },
        ],
      },
    );
    expect(applyRes.status).toBe(200);
    expect(applyRes.body.updatedCount).toBe(2);
    expect(applyRes.body.unchangedCount).toBe(0);

    // Publish both apps and verify publish bundle carries github_stars.
    await apiJson(
      harness,
      "POST",
      "/api/admin/apps/org.dolphinemu.dolphinemu/status",
      { status: "published" },
    );
    await apiJson(harness, "POST", "/api/admin/apps/org.ppsspp.ppsspp/status", {
      status: "published",
    });
    const bundleRes = await apiJson<PublishBundle>(
      harness,
      "POST",
      "/api/admin/publish/bundle",
      {},
    );
    expect(bundleRes.status).toBe(200);
    expect(
      bundleRes.body.apps.map((a) => [a.package_name, a.github_stars]),
    ).toEqual([
      ["org.dolphinemu.dolphinemu", 14_200],
      ["org.ppsspp.ppsspp", 11_800],
    ]);

    // Clearing via PATCH sets both githubStars and githubStarsUpdatedAt to null.
    const clearRes = await apiJson<MutateAppResponse>(
      harness,
      "PATCH",
      "/api/admin/apps/org.ppsspp.ppsspp",
      { githubStars: null, reason: "Clear stars" },
    );
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.app.githubStars).toBeNull();
    expect(clearRes.body.app.githubStarsUpdatedAt).toBeNull();

    const syncAudit = await apiJson<ListAuditLogResponse>(
      harness,
      "GET",
      "/api/admin/audit-log?action=app.github_stars.sync",
    );
    expect(syncAudit.status).toBe(200);
    expect(syncAudit.body.entries).toHaveLength(2);
  });
});
