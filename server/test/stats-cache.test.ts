import type { Catalog, Pointer, StatsDocument } from "@tshop/shared";
import { sha256Hex } from "@tshop/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  STATS_JSON_R2_KEY,
  STATS_REVALIDATE_MS,
  handleStatsJsonRequest,
  loadStatsDocument,
  refreshStatsIfUnlocked,
} from "../src/stats-cache";
import { StatsDashboard } from "../src/stats-ui/StatsDashboard";
import { createTestHarness } from "./mocks";
import type { TestHarness } from "./mocks";
import worker from "./void-worker";

const ICON_SHA = "1".repeat(64);
const SHA_APP_V2 = "a".repeat(64);
const BASE_NOW_MS = Date.parse("2026-12-08T12:00:00.000Z");

describe("public stats 6-hour R2 SWR cache and dashboard SSR", () => {
  it("builds stats.json on cold cache miss, serves HIT within 6h, and honors If-None-Match 304", async () => {
    const harness = createTestHarness();
    seedStorefrontFixture(harness);

    const firstRes = await handleStatsJsonRequest(
      new Request("https://tshop.example/stats/stats.json"),
      harness.env,
      harness.ctx,
      { nowMs: BASE_NOW_MS },
    );

    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get("X-Stats-Cache")).toBe("MISS");
    expect(firstRes.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(firstRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const etag = firstRes.headers.get("ETag");
    expect(etag).toBeTruthy();

    const doc = await firstRes.json<StatsDocument>();
    expect(doc.generatedAt).toBe("2026-12-08T12:00:00.000Z");
    expect(doc.categories).toEqual([{ id: "emulators", name: "Emulators" }]);
    expect(doc.weeks).toHaveLength(12);
    expect(doc.totals).toEqual({
      last7Days: 30,
      allTime: 50,
      failuresLast7Days: 7,
      failuresAllTime: 7,
      apps: 1,
    });
    expect(doc.rows[0]).toMatchObject({
      packageName: "org.example.retro",
      name: "RetroBox",
      categoryName: "Emulators",
      isWarm: true,
      installs7d: 20,
      updates7d: 10,
      allTime: 50,
      failures7d: 7,
      tile: {
        iconUrl: `/art/${ICON_SHA}.webp`,
        backdropColors: ["#1b2838", "#2a475e"],
        backdropAngle: 145,
        iconScale: 1,
      },
    });
    expect(doc.rows[0]?.variants).toHaveLength(1);
    expect(doc.rows[0]?.variants[0]?.current).toBe(true);
    expect(doc.rows[0]?.variants[0]?.abis).toEqual(["arm64-v8a"]);

    // Insert more completions into D1; a request 1 hour later must still serve the warm R2 HIT.
    harness.analyticsDb.exec(
      `INSERT INTO completions (sha256, utc_day, intent, n) VALUES ('${SHA_APP_V2}', '2026-12-07', 'install', 99);`,
    );

    const hitRes = await handleStatsJsonRequest(
      new Request("https://tshop.example/stats/stats.json"),
      harness.env,
      harness.ctx,
      { nowMs: BASE_NOW_MS + 60 * 60 * 1000 },
    );

    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get("X-Stats-Cache")).toBe("HIT");
    const hitDoc = await hitRes.json<StatsDocument>();
    expect(hitDoc.totals.allTime).toBe(50);

    const notModifiedRes = await handleStatsJsonRequest(
      new Request("https://tshop.example/stats/stats.json", {
        headers: { "If-None-Match": etag ?? "" },
      }),
      harness.env,
      harness.ctx,
      { nowMs: BASE_NOW_MS + 60 * 60 * 1000 },
    );
    expect(notModifiedRes.status).toBe(304);
    expect(notModifiedRes.headers.get("X-Stats-Cache")).toBe("HIT");
    expect(await notModifiedRes.text()).toBe("");
  });

  it("serves stale snapshot immediately after 6h and refreshes R2 in background via waitUntil", async () => {
    const harness = createTestHarness();
    seedStorefrontFixture(harness);

    await loadStatsDocument(harness.env, harness.ctx, { nowMs: BASE_NOW_MS });

    // Add new completions + failure after initial snapshot
    harness.analyticsDb.exec(
      `INSERT INTO completions (sha256, utc_day, intent, n) VALUES ('${SHA_APP_V2}', '2026-12-07', 'install', 40);`,
    );
    harness.analyticsDb.exec(
      `INSERT INTO install_failures (package_name, sha256, utc_day, intent, reason, android_release, sdk_int, build_info, n)
       VALUES ('org.example.retro', '${SHA_APP_V2}', '2026-12-07', 'install', 'storage', '14', 34, 'AYN Odin 2 (Odin2_1.0)', 6);`,
    );

    const staleNowMs = BASE_NOW_MS + STATS_REVALIDATE_MS + 60_000;
    const staleLoaded = await loadStatsDocument(harness.env, harness.ctx, {
      nowMs: staleNowMs,
    });

    // Returns stale data immediately without blocking on D1 rebuild.
    expect(staleLoaded.cacheState).toBe("STALE");
    expect(staleLoaded.document.totals.allTime).toBe(50);
    expect(staleLoaded.document.totals.failuresLast7Days).toBe(7);

    // Wait for background waitUntil refresh to finish.
    await harness.ctx.flush();

    // Next request sees the refreshed snapshot as a fresh HIT.
    const refreshedLoaded = await loadStatsDocument(harness.env, harness.ctx, {
      nowMs: staleNowMs + 5000,
    });
    expect(refreshedLoaded.cacheState).toBe("HIT");
    expect(refreshedLoaded.document.generatedAt).toBe(
      new Date(staleNowMs).toISOString(),
    );
    expect(refreshedLoaded.document.totals.allTime).toBe(90);
    expect(refreshedLoaded.document.totals.failuresLast7Days).toBe(13);
  });

  it("prevents thundering-herd rebuilds while stats_refresh_lock is active in store_settings", async () => {
    const harness = createTestHarness();
    seedStorefrontFixture(harness);

    // Pre-seed an active unexpired lock held by another Worker instance.
    const lockExpiresAtMs = BASE_NOW_MS + 60_000;
    harness.catalogDb.exec(
      `INSERT INTO store_settings (key, value_json, updated_by, updated_at)
       VALUES ('stats_refresh_lock', '{"expiresAtMs":${lockExpiresAtMs}}', 'system:stats-cache', '2026-12-08T12:00:00.000Z');`,
    );

    const skipped = await refreshStatsIfUnlocked(harness.env, {
      nowMs: BASE_NOW_MS + 10_000,
    });
    expect(skipped).toBe(false);
    expect(await harness.assetsBucket.head(STATS_JSON_R2_KEY)).toBeNull();

    // Once the lock expires, refresh acquires it, rebuilds R2, and releases the lock.
    const acquired = await refreshStatsIfUnlocked(harness.env, {
      nowMs: lockExpiresAtMs + 1,
    });
    expect(acquired).toBe(true);
    expect(await harness.assetsBucket.head(STATS_JSON_R2_KEY)).not.toBeNull();
  });

  it("upgrades a legacy stats.json missing tile/categories/weeks and handles an empty storefront cleanly", async () => {
    const harness = createTestHarness();
    seedStorefrontFixture(harness);

    // Legacy stats.json written when <5 suppression was active.
    harness.assetsBucket.seed(
      STATS_JSON_R2_KEY,
      JSON.stringify({
        generatedAt: "2026-12-08T11:30:00.000Z",
        window7d: { startUtcDay: "2026-12-01", endUtcDay: "2026-12-07" },
        suppressionThreshold: 5,
        categories: [],
        weeks: [],
        totals: {
          last7Days: 0,
          allTime: 0,
          failuresLast7Days: 0,
          failuresAllTime: 0,
          apps: 0,
        },
        rows: [],
        notCounted: [],
        weeklySeries: [],
        failuresByReason: [],
        failureWeeklySeries: [],
      }),
    );

    const upgraded = await loadStatsDocument(harness.env, harness.ctx, {
      nowMs: BASE_NOW_MS,
    });
    expect(upgraded.cacheState).toBe("MISS");
    expect("suppressionThreshold" in upgraded.document).toBe(false);
    expect(upgraded.document.categories).toHaveLength(1);
    expect(upgraded.document.rows[0]?.tile.iconUrl).toBe(
      `/art/${ICON_SHA}.webp`,
    );

    // Completely empty R2 + DB returns a valid empty StatsDocument.
    const emptyHarness = createTestHarness();
    const emptyLoaded = await loadStatsDocument(
      emptyHarness.env,
      emptyHarness.ctx,
      { nowMs: BASE_NOW_MS },
    );
    expect(emptyLoaded.cacheState).toBe("MISS");
    expect(emptyLoaded.document.rows).toEqual([]);
    expect(emptyLoaded.document.weeks).toHaveLength(12);
    expect(emptyLoaded.document.totals.apps).toBe(0);
  });

  it("routes /stats/stats.json through worker fetch and renders the React StatsDashboard cleanly via SSR", async () => {
    const harness = createTestHarness();
    seedStorefrontFixture(harness);

    const res = await worker.fetch(
      new Request("https://tshop.example/stats/stats.json"),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Stats-Cache")).toBe("MISS");
    const doc = await res.json<StatsDocument>();

    const html = renderToStaticMarkup(
      createElement(StatsDashboard, { document: doc }),
    );

    expect(html).toContain("tShop public stats");
    expect(html).toContain("RetroBox");
    expect(html).toContain(`/art/${ICON_SHA}.webp`);
    expect(html).toContain("Failed installs · 7d");
    expect(html).toContain("Installed from another source");
    expect(html).toContain("/stats/stats.json");
    // Ensure removed sections, <5 suppression text, and external font fetches are not present.
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("The entire analytics database");
    expect(html).not.toContain("What tShop knows about you");
    expect(html).not.toContain("&lt;5");
    expect(html).not.toContain("<5");
    expect("suppressionThreshold" in doc).toBe(false);
  });
});

function seedStorefrontFixture(harness: TestHarness): void {
  const catalog: Catalog = {
    schemaVersion: 1,
    generatedAt: "2026-12-08T00:00:00.000Z",
    apkBaseUrl: "https://tshop.example/apk",
    client: null,
    capabilityTags: [],
    categories: [
      {
        id: "emulators",
        name: { en: "Emulators" },
        entries: ["org.example.retro"],
      },
    ],
    entries: [
      {
        packageName: "org.example.retro",
        slug: "retrobox",
        rank: 1,
        name: { en: "RetroBox" },
        summary: { en: "Multi-system emulator" },
        description: { en: ["Fast emulator."] },
        compatNotes: null,
        publisher: "Retro Team",
        homepageUrl: "https://example.org/retrobox",
        category: "emulators",
        searchTags: ["retro"],
        capabilities: [],
        rehostMode: "rehost",
        landing: null,
        allowedSigningCerts: ["2".repeat(64)],
        tile: {
          iconUrl: `/art/${ICON_SHA}.webp`,
          backdropColors: ["#1b2838", "#2a475e"],
          backdropAngle: 145,
          iconScale: 1,
        },
        featureUrl: null,
        screenshots: [],
        release: {
          versionCode: 20,
          versionName: "2.0.0",
          releasedAt: "2026-11-15T00:00:00.000Z",
          variantsAreUserChoice: false,
          variants: [
            {
              sha256: SHA_APP_V2,
              sizeBytes: 12_500_000,
              abis: ["arm64-v8a"],
              minSdk: 26,
              targetSdk: 35,
              label: { en: "Standard" },
              note: null,
              upstreamUrl: "https://example.org/retrobox-2.0.0.apk",
            },
          ],
        },
        changelogs: [],
      },
    ],
  };

  const catalogJson = JSON.stringify(catalog);
  const catalogSha256 = sha256Hex(catalogJson);
  const pointer: Pointer = {
    schemaVersion: 1,
    generatedAt: catalog.generatedAt,
    minClientVersionCode: 1,
    catalogUrl: `/catalog/catalog-${catalogSha256}.json`,
    catalogSha256,
    catalogSize: new TextEncoder().encode(catalogJson).byteLength,
    statsUrl: "https://tshop.example/stats/",
    keyId: "tshop-test-1",
    signature: "test-sig",
  };

  harness.assetsBucket.seed("public/pointer.json", JSON.stringify(pointer));
  harness.assetsBucket.seed(
    `public/catalog/catalog-${catalogSha256}.json`,
    catalogJson,
  );

  harness.catalogDb.exec(`
    INSERT INTO apps (
      package_name, slug, status, rehost_mode,
      name_i18n, summary_i18n, description_i18n,
      publisher, homepage_url, primary_category,
      search_tags, capabilities, backdrop_colors, backdrop_angle, icon_scale,
      seed_rank, source_type, source_config, license_spdx,
      created_at, updated_at
    ) VALUES (
      'org.example.retro', 'retrobox', 'published', 'rehost',
      '{"en":"RetroBox"}', '{"en":"Multi-system emulator"}', '{"en":["Fast emulator."]}',
      'Retro Team', 'https://example.org/retrobox', 'emulators',
      '["retro"]', '[]', '["#1b2838","#2a475e"]', 145, 1.0,
      1, 'github_release', '{}', 'GPL-3.0-only',
      '2026-10-01T00:00:00.000Z', '2026-11-15T00:00:00.000Z'
    );

    INSERT INTO releases (id, package_name, version_code, version_name, released_at, state, variants_are_user_choice, created_at)
    VALUES (1, 'org.example.retro', 20, '2.0.0', '2026-11-15T00:00:00.000Z', 'approved', 0, '2026-11-15T00:00:00.000Z');

    INSERT INTO release_variants (release_id, sha256, size_bytes, abis, min_sdk, target_sdk, label_i18n, upstream_url, r2_key, r2_present)
    VALUES (1, '${SHA_APP_V2}', 12500000, '["arm64-v8a"]', 26, 35, '{"en":"Standard"}', 'https://example.org/retrobox-2.0.0.apk', 'apks/${SHA_APP_V2}.apk', 1);
  `);

  harness.analyticsDb.exec(`
    INSERT INTO completions (sha256, utc_day, intent, n) VALUES
      ('${SHA_APP_V2}', '2026-11-20', 'install', 20),
      ('${SHA_APP_V2}', '2026-12-03', 'install', 20),
      ('${SHA_APP_V2}', '2026-12-04', 'update', 10);

    INSERT INTO install_failures (package_name, sha256, utc_day, intent, reason, android_release, sdk_int, build_info, n) VALUES
      ('org.example.retro', '${SHA_APP_V2}', '2026-12-05', 'install', 'other_source', '13', 33, 'AYN Thor (Thor_V1.0.3)', 7);
  `);
}
