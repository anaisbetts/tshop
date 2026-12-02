import { describe, expect, it } from "vite-plus/test";
import type {
  PublishCompletionRow,
  RankableApp,
  RankableCategory,
} from "../src/index";
import {
  ANOMALY_MIN_FLOOR,
  EWMA_ALPHA,
  UPDATE_WEIGHT,
  computeMedian,
  rankPublishedApps,
} from "../src/ranking";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);
const SHA_D = "d".repeat(64);

const DEFAULT_CATEGORIES: ReadonlyArray<RankableCategory> = [
  { id: "emulators", name: { en: "Emulators" }, sortOrder: 10 },
  { id: "frontends", name: { en: "Frontends" }, sortOrder: 20 },
  { id: "games", name: { en: "Games" }, sortOrder: 30 },
  { id: "utilities", name: { en: "Utilities" }, sortOrder: 40 },
];

describe("computeMedian", () => {
  it("computes median for empty, odd, and even arrays without mutating input", () => {
    expect(computeMedian([])).toBe(0);
    const odd = [9, 1, 5];
    expect(computeMedian(odd)).toBe(5);
    expect(odd).toEqual([9, 1, 5]);
    expect(computeMedian([10, 2, 4, 8])).toBe(6);
  });
});

describe("rankPublishedApps", () => {
  it("applies daily anomaly clamp max(50, 5 * trailing_14d_median) and emits AnomalyWarning", () => {
    const apps: Array<RankableApp> = [
      {
        packageName: "org.example.spiky",
        rehostMode: "rehost",
        category: "utilities",
        seedRank: 1,
        editorialPin: null,
        publishedAt: "2026-10-01T00:00:00Z",
      },
      {
        packageName: "org.example.steady",
        rehostMode: "rehost",
        category: "utilities",
        seedRank: 2,
        editorialPin: null,
        publishedAt: "2026-10-01T00:00:00Z",
      },
    ];

    const completions: Array<PublishCompletionRow> = [
      // Spiky app: 0 trailing median -> ceiling = max(50, 0) = 50; single day spike of 500 clamped to 50.
      { sha256: SHA_A, utc_day: "2026-11-29", intent: "install", n: 500 },
    ];
    // Steady app: 20 installs/day for 14 trailing days (median = 20 -> ceiling = 100), then 120 on day 15 -> clamped to 100.
    for (let day = 15; day <= 28; day++) {
      completions.push({
        sha256: SHA_B,
        utc_day: `2026-11-${String(day).padStart(2, "0")}`,
        intent: "install",
        n: 20,
      });
    }
    completions.push({
      sha256: SHA_B,
      utc_day: "2026-11-29",
      intent: "install",
      n: 120,
    });

    const result = rankPublishedApps({
      apps,
      categories: DEFAULT_CATEGORIES,
      completions,
      sha256ToPackage: new Map([
        [SHA_A, "org.example.spiky"],
        [SHA_B, "org.example.steady"],
      ]),
      asOfDate: "2026-11-29",
    });

    expect(result.anomalies).toHaveLength(2);
    const spikyAnomaly = result.anomalies.find(
      (item) => item.packageName === "org.example.spiky",
    );
    expect(spikyAnomaly).toEqual({
      packageName: "org.example.spiky",
      utcDay: "2026-11-29",
      rawDemand: 500,
      clampedDemand: ANOMALY_MIN_FLOOR,
      ceiling: ANOMALY_MIN_FLOOR,
      trailingMedian: 0,
      rawInstalls: 500,
      rawUpdates: 0,
    });

    const steadyAnomaly = result.anomalies.find(
      (item) => item.packageName === "org.example.steady",
    );
    expect(steadyAnomaly).toEqual({
      packageName: "org.example.steady",
      utcDay: "2026-11-29",
      rawDemand: 120,
      clampedDemand: 100,
      ceiling: 100,
      trailingMedian: 20,
      rawInstalls: 120,
      rawUpdates: 0,
    });

    // Steady app has sustained EWMA + higher ceiling, so it beats the one-day spike.
    expect(result.rankedApps.map((app) => app.packageName)).toEqual([
      "org.example.steady",
      "org.example.spiky",
    ]);
    const spikyRanked = result.rankedApps[1];
    expect(spikyRanked.ewmaScore).toBeCloseTo(EWMA_ALPHA * 50, 8);
  });

  it("weights installs at 1.0, updates at 0.25, ignores unknown intent, and decays with 7-day half-life EWMA", () => {
    const apps: Array<RankableApp> = [
      {
        packageName: "org.example.updates_heavy",
        rehostMode: "rehost",
        category: "emulators",
        seedRank: 1,
        editorialPin: null,
        publishedAt: "2026-10-01T00:00:00Z",
      },
      {
        packageName: "org.example.recent_installs",
        rehostMode: "rehost",
        category: "emulators",
        seedRank: 2,
        editorialPin: null,
        publishedAt: "2026-10-01T00:00:00Z",
      },
    ];

    // Both apps are warm (>= 25 cumulative installs, >= 14 days published).
    // updates_heavy: 25 installs on Nov 20 (7 days before Nov 27 -> half-life decayed) + 20 updates on Nov 27 (worth 5) + 100 unknown (ignored).
    // recent_installs: 25 installs on Nov 27 (un-decayed).
    const completions: Array<PublishCompletionRow> = [
      { sha256: SHA_A, utc_day: "2026-11-20", intent: "install", n: 25 },
      { sha256: SHA_A, utc_day: "2026-11-27", intent: "update", n: 20 },
      { sha256: SHA_A, utc_day: "2026-11-27", intent: "unknown", n: 100 },
      { sha256: SHA_B, utc_day: "2026-11-27", intent: "install", n: 25 },
      // Future day after asOfDate must be ignored.
      { sha256: SHA_A, utc_day: "2026-11-28", intent: "install", n: 999 },
    ];

    const result = rankPublishedApps({
      apps,
      categories: DEFAULT_CATEGORIES,
      completions,
      sha256ToPackage: new Map([
        [SHA_A, "org.example.updates_heavy"],
        [SHA_B, "org.example.recent_installs"],
      ]),
      asOfDate: "2026-11-27T23:59:59Z",
    });

    const recent = result.rankedApps.find(
      (a) => a.packageName === "org.example.recent_installs",
    );
    const updatesHeavy = result.rankedApps.find(
      (a) => a.packageName === "org.example.updates_heavy",
    );

    expect(recent?.ewmaScore).toBeCloseTo(EWMA_ALPHA * 25, 8);
    // Nov 20 demand = 25 -> EWMA = alpha * 25; after 7 days (Nov 21..27) decayed by 0.5 + alpha * (20 * 0.25).
    const expectedUpdatesHeavy =
      EWMA_ALPHA * 25 * Math.pow(1 - EWMA_ALPHA, 7) +
      EWMA_ALPHA * (20 * UPDATE_WEIGHT);
    expect(updatesHeavy?.ewmaScore).toBeCloseTo(expectedUpdatesHeavy, 8);
    expect(result.rankedApps.map((a) => a.packageName)).toEqual([
      "org.example.recent_installs",
      "org.example.updates_heavy",
    ]);
  });

  it("separates warm (>=14d & >=25 installs) from seeded apps, inserts seeded at seed_rank, and keeps editorial_pin category-local", () => {
    const apps: Array<RankableApp> = [
      {
        packageName: "org.example.warm_top",
        rehostMode: "rehost",
        category: "emulators",
        seedRank: 20,
        editorialPin: null,
        publishedAt: "2026-10-01T00:00:00Z",
      },
      {
        packageName: "org.example.warm_second",
        rehostMode: "rehost",
        category: "emulators",
        seedRank: 10,
        editorialPin: 1, // Pinned to #1 inside Emulators, must NOT change global rank!
        publishedAt: "2026-10-01T00:00:00Z",
      },
      {
        packageName: "org.example.new_seeded",
        rehostMode: "rehost",
        category: "emulators",
        seedRank: 2, // Only 5 days old -> seeded, inserted at global position #2
        editorialPin: null,
        publishedAt: "2026-11-25T00:00:00Z",
      },
      {
        packageName: "org.example.landing_seeded",
        rehostMode: "landing",
        category: "utilities",
        seedRank: 1, // Landing mode is always seeded, inserted at global position #1
        editorialPin: null,
        publishedAt: "2026-01-01T00:00:00Z",
      },
    ];

    const completions: Array<PublishCompletionRow> = [
      { sha256: SHA_A, utc_day: "2026-11-29", intent: "install", n: 45 },
      { sha256: SHA_B, utc_day: "2026-11-29", intent: "install", n: 30 },
      { sha256: SHA_C, utc_day: "2026-11-29", intent: "install", n: 50 },
      { sha256: SHA_D, utc_day: "2026-11-29", intent: "install", n: 50 },
    ];

    const result = rankPublishedApps({
      apps,
      categories: DEFAULT_CATEGORIES,
      completions,
      sha256ToPackage: new Map([
        [SHA_A, "org.example.warm_top"],
        [SHA_B, "org.example.warm_second"],
        [SHA_C, "org.example.new_seeded"],
        [SHA_D, "org.example.landing_seeded"],
      ]),
      asOfDate: "2026-11-30",
    });

    // Warm order: [warm_top, warm_second]
    // Seeded sorted by seedRank: landing_seeded (1), new_seeded (2)
    // Insert landing_seeded at index 0 -> [landing_seeded, warm_top, warm_second]
    // Insert new_seeded at index 1 -> [landing_seeded, new_seeded, warm_top, warm_second]
    expect(
      result.rankedApps.map((a) => ({
        pkg: a.packageName,
        rank: a.rank,
        isWarm: a.isWarm,
      })),
    ).toEqual([
      { pkg: "org.example.landing_seeded", rank: 1, isWarm: false },
      { pkg: "org.example.new_seeded", rank: 2, isWarm: false },
      { pkg: "org.example.warm_top", rank: 3, isWarm: true },
      { pkg: "org.example.warm_second", rank: 4, isWarm: true },
    ]);

    // In Emulators category frame, warm_second has editorial_pin = 1 so it moves to index 0
    // while keeping its global rank = 4.
    expect(result.categoryFrames).toEqual([
      {
        id: "emulators",
        name: { en: "Emulators" },
        entries: [
          "org.example.warm_second",
          "org.example.new_seeded",
          "org.example.warm_top",
        ],
      },
      {
        id: "utilities",
        name: { en: "Utilities" },
        entries: ["org.example.landing_seeded"],
      },
    ]);
  });

  it("orders custom category frames by sortOrder then id and preserves localized names", () => {
    const result = rankPublishedApps({
      apps: [
        {
          packageName: "org.example.b",
          rehostMode: "rehost",
          category: "streaming",
          seedRank: 1,
          editorialPin: null,
          publishedAt: "2026-11-29T00:00:00Z",
        },
        {
          packageName: "org.example.a",
          rehostMode: "rehost",
          category: "pc-emulation",
          seedRank: 2,
          editorialPin: null,
          publishedAt: "2026-11-29T00:00:00Z",
        },
      ],
      categories: [
        {
          id: "streaming",
          name: { en: "Streaming", ja: "ストリーミング" },
          sortOrder: 5,
        },
        {
          id: "empty-cat",
          name: { en: "Empty" },
          sortOrder: 1,
        },
        {
          id: "pc-emulation",
          name: { en: "PC Emulation" },
          sortOrder: 5,
        },
      ],
      completions: [],
      sha256ToPackage: new Map(),
      asOfDate: "2026-11-30",
    });

    expect(result.categoryFrames).toEqual([
      {
        id: "pc-emulation",
        name: { en: "PC Emulation" },
        entries: ["org.example.a"],
      },
      {
        id: "streaming",
        name: { en: "Streaming", ja: "ストリーミング" },
        entries: ["org.example.b"],
      },
    ]);
  });
});
