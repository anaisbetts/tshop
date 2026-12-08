import { describe, expect, it } from "vite-plus/test";
import type {
  Catalog,
  Entry,
  PublishCompletionRow,
  PublishInstallFailureRow,
  PublishReleaseRow,
  PublishVariantRow,
} from "../src/index";
import {
  STATS_SUPPRESSED_LABEL,
  STATS_SUPPRESSION_THRESHOLD,
  buildStatsArtifacts,
  buildStatsDocument,
  suppressCount,
} from "../src/stats";

const ICON_SHA = "1".repeat(64);
const CERT_SHA = "2".repeat(64);
const SHA_POPULAR = "a".repeat(64);
const SHA_SMALL = "b".repeat(64);

describe("stats suppression and static page generation", () => {
  it("suppresses counts 1..4 as '<5' while keeping 0 and >=5 numeric", () => {
    expect(STATS_SUPPRESSION_THRESHOLD).toBe(5);
    expect(suppressCount(0)).toBe(0);
    expect(suppressCount(1)).toBe(STATS_SUPPRESSED_LABEL);
    expect(suppressCount(4)).toBe(STATS_SUPPRESSED_LABEL);
    expect(suppressCount(5)).toBe(5);
    expect(suppressCount(100)).toBe(100);
  });

  it("builds stats.json with 7-day window, k-anonymity suppression excluded from totals, weekly series, and landing notCounted", () => {
    const catalog = createSampleCatalog();
    const releases: Array<PublishReleaseRow> = [
      {
        id: 1,
        package_name: "org.example.popular",
        version_code: 10,
        version_name: "2.0.0",
        released_at: "2026-11-01T00:00:00Z",
        changelog_i18n: null,
        state: "approved",
        variants_are_user_choice: 0,
      },
      {
        id: 2,
        package_name: "org.example.small",
        version_code: 1,
        version_name: "0.1.0",
        released_at: "2026-11-01T00:00:00Z",
        changelog_i18n: null,
        state: "approved",
        variants_are_user_choice: 0,
      },
    ];

    const variants: Array<PublishVariantRow> = [
      {
        release_id: 1,
        sha256: SHA_POPULAR,
        size_bytes: 1000,
        abis: '["arm64-v8a"]',
        min_sdk: 26,
        target_sdk: 35,
        label_i18n: null,
        note_i18n: null,
        upstream_url: "https://example.org/popular.apk",
      },
      {
        release_id: 2,
        sha256: SHA_SMALL,
        size_bytes: 2000,
        abis: '["arm64-v8a"]',
        min_sdk: 26,
        target_sdk: 35,
        label_i18n: null,
        note_i18n: null,
        upstream_url: "https://example.org/small.apk",
      },
    ];

    // generatedAt = 2026-11-30 -> 7d window = 2026-11-23 .. 2026-11-29 (inclusive).
    const completions: Array<PublishCompletionRow> = [
      // Outside 7d window (all-time only)
      { sha256: SHA_POPULAR, utc_day: "2026-11-10", intent: "install", n: 40 },
      // Inside 7d window (Monday 2026-11-23 week)
      { sha256: SHA_POPULAR, utc_day: "2026-11-24", intent: "install", n: 20 },
      { sha256: SHA_POPULAR, utc_day: "2026-11-25", intent: "update", n: 10 },
      // Same-day (2026-11-30): included in all-time & weekly, excluded from finished 7d window
      { sha256: SHA_POPULAR, utc_day: "2026-11-30", intent: "install", n: 5 },
      // Small app: 3 installs + 2 updates in 7d -> both <5, allTime = 5 (shown!)
      { sha256: SHA_SMALL, utc_day: "2026-11-28", intent: "install", n: 3 },
      { sha256: SHA_SMALL, utc_day: "2026-11-29", intent: "update", n: 2 },
    ];

    const doc = buildStatsDocument({
      catalog,
      releases,
      variants,
      completions,
    });

    expect(doc.window7d).toEqual({
      startUtcDay: "2026-11-23",
      endUtcDay: "2026-11-29",
    });

    expect(doc.categories).toEqual([
      { id: "emulators", name: "Emulators" },
      { id: "utilities", name: "Utilities" },
    ]);
    expect(doc.weeks).toHaveLength(12);
    expect(doc.weeks[0]).toBe("2026-09-14");
    expect(doc.weeks[11]).toBe("2026-11-30");

    expect(doc.rows).toEqual([
      {
        packageName: "org.example.popular",
        slug: "popular",
        name: "Popular <App>",
        category: "emulators",
        categoryName: "Emulators",
        rank: 1,
        tile: {
          iconUrl: `/art/${ICON_SHA}.webp`,
          backdropColors: ["#112233", "#445566"],
          backdropAngle: 155,
          iconScale: 1,
        },
        isWarm: true,
        installs7d: 20,
        updates7d: 10,
        allTime: 75,
        failures7d: 0,
        failuresAllTime: 0,
        variants: [
          {
            sha256: SHA_POPULAR,
            versionCode: 10,
            versionName: "2.0.0",
            releasedAt: "2026-11-01T00:00:00Z",
            abis: ["arm64-v8a"],
            label: null,
            sizeBytes: 1000,
            current: true,
            installs: 65,
            updates: 10,
            unknown: 0,
            total: 75,
          },
        ],
      },
      {
        packageName: "org.example.small",
        slug: "small",
        name: "Small Tool",
        category: "utilities",
        categoryName: "Utilities",
        rank: 2,
        tile: {
          iconUrl: `/art/${ICON_SHA}.webp`,
          backdropColors: ["#222222"],
          backdropAngle: 160,
          iconScale: 1,
        },
        isWarm: false,
        installs7d: "<5",
        updates7d: "<5",
        allTime: 5,
        failures7d: 0,
        failuresAllTime: 0,
        variants: [
          {
            sha256: SHA_SMALL,
            versionCode: 1,
            versionName: "0.1.0",
            releasedAt: "2026-11-01T00:00:00Z",
            abis: ["arm64-v8a"],
            label: null,
            sizeBytes: 2000,
            current: true,
            installs: "<5",
            updates: "<5",
            unknown: 0,
            total: 5,
          },
        ],
      },
    ]);

    // Headline totals exclude the suppressed <5 cells (3 and 2) so they cannot be recovered by subtraction!
    expect(doc.totals).toEqual({
      last7Days: 30, // 20 + 10 (excludes "<5" installs and "<5" updates)
      allTime: 80, // 75 + 5
      failuresLast7Days: 0,
      failuresAllTime: 0,
      apps: 2, // excludes landing app
    });

    expect(doc.notCounted).toEqual([
      {
        packageName: "org.example.landing",
        slug: "landing",
        name: "Publisher Only",
        reason: "Hosted on publisher site",
      },
    ]);

    // Weekly series sorted newest week first; 2026-11-30 is Monday, 2026-11-23 is Monday, 2026-11-09 is Monday of Nov 10.
    expect(doc.weeklySeries).toEqual([
      {
        weekStartUtcDay: "2026-11-30",
        packageName: "org.example.popular",
        versionCode: 10,
        versionName: "2.0.0",
        variantSha256: SHA_POPULAR,
        install: 5,
        update: 0,
        unknown: 0,
      },
      {
        weekStartUtcDay: "2026-11-23",
        packageName: "org.example.popular",
        versionCode: 10,
        versionName: "2.0.0",
        variantSha256: SHA_POPULAR,
        install: 20,
        update: 10,
        unknown: 0,
      },
      {
        weekStartUtcDay: "2026-11-23",
        packageName: "org.example.small",
        versionCode: 1,
        versionName: "0.1.0",
        variantSha256: SHA_SMALL,
        install: "<5",
        update: "<5",
        unknown: 0,
      },
      {
        weekStartUtcDay: "2026-11-09",
        packageName: "org.example.popular",
        versionCode: 10,
        versionName: "2.0.0",
        variantSha256: SHA_POPULAR,
        install: 40,
        update: 0,
        unknown: 0,
      },
    ]);

    const artifacts = buildStatsArtifacts({
      catalog,
      releases,
      variants,
      completions,
    });
    expect(JSON.parse(artifacts.statsJson)).toEqual(doc);

    // Verify rendered HTML structure matches Stats.tsx / PolicyCard and escapes HTML.
    expect(artifacts.statsHtml).toContain("tShop download counts");
    expect(artifacts.statsHtml).toContain("What tShop knows about you");
    expect(artifacts.statsHtml).toContain("Kept, per day");
    expect(artifacts.statsHtml).toContain("Never kept");
    expect(artifacts.statsHtml).toContain("How the order works");
    expect(artifacts.statsHtml).toContain("Not counted");
    expect(artifacts.statsHtml).toContain("Publisher Only");
    expect(artifacts.statsHtml).toContain("Popular &lt;App&gt;");
    expect(artifacts.statsHtml).not.toContain("Popular <App>");
    expect(artifacts.statsHtml).toContain('<td class="muted">Emulators</td>');
    expect(artifacts.statsHtml).toContain('<td class="muted">Utilities</td>');
    expect(artifacts.statsHtml).toContain("width:100.00%");
    expect(artifacts.statsHtml).toContain("width:0.00%");
    expect(artifacts.statsHtml).toContain("&lt;5");
    expect(artifacts.statsHtml).toContain("/stats/stats.json");
  });

  it("aggregates install failures by app, reason, and coarse OS/build info with k-anonymity suppression", () => {
    const catalog = createSampleCatalog();
    const releases: Array<PublishReleaseRow> = [
      {
        id: 1,
        package_name: "org.example.popular",
        version_code: 10,
        version_name: "2.0.0",
        released_at: "2026-11-01T00:00:00Z",
        changelog_i18n: null,
        state: "approved",
        variants_are_user_choice: 0,
      },
    ];
    const variants: Array<PublishVariantRow> = [
      {
        release_id: 1,
        sha256: SHA_POPULAR,
        size_bytes: 1000,
        abis: '["arm64-v8a"]',
        min_sdk: 26,
        target_sdk: 35,
        label_i18n: null,
        note_i18n: null,
        upstream_url: "https://example.org/popular.apk",
      },
    ];
    const installFailures: Array<PublishInstallFailureRow> = [
      {
        package_name: "org.example.popular",
        sha256: SHA_POPULAR,
        utc_day: "2026-11-24",
        intent: "install",
        reason: "other_source",
        android_release: "13",
        sdk_int: 33,
        build_info: "AYN Thor (Thor_V1.0.3)",
        n: 6,
      },
      {
        package_name: "org.example.popular",
        sha256: SHA_POPULAR,
        utc_day: "2026-11-10",
        intent: "update",
        reason: "storage",
        android_release: "14",
        sdk_int: 34,
        build_info: "Retroid Pocket 5 (RP5_1.0)",
        n: 2,
      },
      {
        package_name: "org.example.small",
        sha256: "",
        utc_day: "2026-11-26",
        intent: "install",
        reason: "other_source",
        android_release: "13",
        sdk_int: 33,
        build_info: "AYN Thor (Thor_V1.0.3)",
        n: 3,
      },
    ];

    const artifacts = buildStatsArtifacts({
      catalog,
      releases,
      variants,
      completions: [],
      installFailures,
    });
    const doc = artifacts.document;

    expect(doc.rows[0]?.failures7d).toBe(6);
    expect(doc.rows[0]?.failuresAllTime).toBe(8);
    expect(doc.rows[1]?.failures7d).toBe("<5");
    expect(doc.rows[1]?.failuresAllTime).toBe("<5");
    expect(doc.totals.failuresLast7Days).toBe(6);
    expect(doc.totals.failuresAllTime).toBe(8);

    expect(doc.failuresByReason).toEqual([
      { reason: "other_source", last7Days: 9, allTime: 9 },
      { reason: "storage", last7Days: 0, allTime: "<5" },
    ]);

    expect(doc.failureWeeklySeries).toEqual([
      {
        weekStartUtcDay: "2026-11-23",
        packageName: "org.example.popular",
        versionCode: 10,
        versionName: "2.0.0",
        variantSha256: SHA_POPULAR,
        intent: "install",
        reason: "other_source",
        androidRelease: "13",
        sdkInt: 33,
        buildInfo: "AYN Thor (Thor_V1.0.3)",
        count: 6,
      },
      {
        weekStartUtcDay: "2026-11-23",
        packageName: "org.example.small",
        versionCode: null,
        versionName: "",
        variantSha256: "",
        intent: "install",
        reason: "other_source",
        androidRelease: "13",
        sdkInt: 33,
        buildInfo: "AYN Thor (Thor_V1.0.3)",
        count: "<5",
      },
      {
        weekStartUtcDay: "2026-11-09",
        packageName: "org.example.popular",
        versionCode: 10,
        versionName: "2.0.0",
        variantSha256: SHA_POPULAR,
        intent: "update",
        reason: "storage",
        androidRelease: "14",
        sdkInt: 34,
        buildInfo: "Retroid Pocket 5 (RP5_1.0)",
        count: "<5",
      },
    ]);

    expect(artifacts.statsHtml).toContain("Install failures by reason");
    expect(artifacts.statsHtml).toContain("Installed from another source");
    expect(artifacts.statsHtml).toContain("Insufficient storage");
    expect(artifacts.statsHtml).toContain(
      "On failed installs: failure reason, Android OS version, and coarse build info",
    );
  });

  it("advances window7d and weeks when generatedAt override is newer than catalog.generatedAt", () => {
    const catalog = createSampleCatalog();
    const releases: Array<PublishReleaseRow> = [
      {
        id: 1,
        package_name: "org.example.popular",
        version_code: 10,
        version_name: "2.0.0",
        released_at: "2026-11-01T00:00:00Z",
        changelog_i18n: null,
        state: "approved",
        variants_are_user_choice: 0,
      },
    ];
    const variants: Array<PublishVariantRow> = [
      {
        release_id: 1,
        sha256: SHA_POPULAR,
        size_bytes: 1000,
        abis: '["arm64-v8a"]',
        min_sdk: 26,
        target_sdk: 35,
        label_i18n: '{"en":"Standard"}',
        note_i18n: null,
        upstream_url: "https://example.org/popular.apk",
      },
    ];
    const completions: Array<PublishCompletionRow> = [
      { sha256: SHA_POPULAR, utc_day: "2026-12-03", intent: "install", n: 12 },
    ];

    const doc = buildStatsDocument({
      catalog,
      releases,
      variants,
      completions,
      generatedAt: "2026-12-05T12:00:00Z",
      warmByPackage: new Map([["org.example.popular", false]]),
    });

    expect(doc.generatedAt).toBe("2026-12-05T12:00:00Z");
    expect(doc.window7d).toEqual({
      startUtcDay: "2026-11-28",
      endUtcDay: "2026-12-04",
    });
    expect(doc.weeks[11]).toBe("2026-11-30");
    expect(doc.rows[0]?.installs7d).toBe(12);
    expect(doc.rows[0]?.isWarm).toBe(false);
    expect(doc.rows[0]?.variants[0]?.label).toBe("Standard");
  });
});

function createSampleCatalog(): Catalog {
  const popular: Entry = {
    packageName: "org.example.popular",
    slug: "popular",
    rank: 1,
    name: { en: "Popular <App>" },
    publisher: "Pub",
    category: "emulators",
    searchTags: [],
    summary: { en: "Summary" },
    description: { en: ["Desc"] },
    compatNotes: null,
    homepageUrl: "https://example.org",
    rehostMode: "rehost",
    landing: null,
    allowedSigningCerts: [CERT_SHA],
    capabilities: [],
    tile: {
      iconUrl: `/art/${ICON_SHA}.webp`,
      backdropColors: ["#112233", "#445566"],
      backdropAngle: 155,
      iconScale: 1,
    },
    featureUrl: null,
    screenshots: [],
    release: null,
    changelogs: [],
  };

  const small: Entry = {
    ...popular,
    packageName: "org.example.small",
    slug: "small",
    rank: 2,
    name: { en: "Small Tool" },
    category: "utilities",
    tile: {
      iconUrl: `/art/${ICON_SHA}.webp`,
      backdropColors: ["#222222"],
      backdropAngle: 160,
      iconScale: 1,
    },
  };

  const landing: Entry = {
    ...popular,
    packageName: "org.example.landing",
    slug: "landing",
    rank: 3,
    name: { en: "Publisher Only" },
    category: "utilities",
    rehostMode: "landing",
    landing: {
      reason: { en: "Hosted on publisher site" },
      url: "https://publisher.example",
    },
    allowedSigningCerts: [],
  };

  return {
    schemaVersion: 1,
    generatedAt: "2026-11-30T10:00:00.000Z",
    apkBaseUrl: "/apk",
    client: null,
    capabilityTags: [],
    categories: [
      {
        id: "emulators",
        name: { en: "Emulators" },
        entries: ["org.example.popular"],
      },
      {
        id: "utilities",
        name: { en: "Utilities" },
        entries: ["org.example.small", "org.example.landing"],
      },
    ],
    entries: [popular, small, landing],
  };
}
