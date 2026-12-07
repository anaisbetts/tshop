import { describe, expect, it } from "vite-plus/test";
import type {
  Catalog,
  Entry,
  PublishCapabilityTagRow,
  PublishCategoryRow,
  PublishHistoryRecord,
  PublishInvariantsInput,
  VerifyApkResult,
} from "../src/index";
import {
  PublishInvariantError,
  assertPublishInvariants,
  checkPublishInvariants,
} from "../src/invariants";

const ICON_SHA = "1".repeat(64);
const CERT_SHA = "2".repeat(64);
const APK_SHA = "3".repeat(64);
const CLIENT_APK_SHA = "4".repeat(64);
const PREV_CATALOG_SHA = "5".repeat(64);

describe("publish invariants", () => {
  it("passes when all 6 invariants hold", () => {
    const input = createValidInvariantsInput();
    const result = checkPublishInvariants(input);

    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(() => assertPublishInvariants(input)).not.toThrow();
  });

  it("enforces Invariant 1 (catalog_schema): structural, rank, duplicates, categories, and client", () => {
    const input = createValidInvariantsInput();
    const badCatalog: Catalog = {
      ...input.catalog,
      generatedAt: "not-a-date",
      apkBaseUrl: "   ",
      entries: [
        {
          ...input.catalog.entries[0],
          rank: 99,
          name: { en: "   " },
          tile: {
            ...input.catalog.entries[0].tile,
            iconUrl: "https://external.example/icon.png",
            iconScale: 0,
          },
        },
        {
          ...input.catalog.entries[0],
          rank: 2,
        },
      ],
      categories: [
        {
          id: "emulators",
          name: { en: "Emulators" },
          entries: ["org.example.unknown"],
        },
      ],
      client: {
        ...input.catalog.client!,
        versionCode: 0,
        sha256: "not-hex",
        sizeBytes: 0,
        upstreamUrl: "",
      },
    };

    const result = checkPublishInvariants({ ...input, catalog: badCatalog });
    expect(result.ok).toBe(false);
    const schemaViolations = result.violations.filter(
      (v) => v.invariant === "catalog_schema",
    );
    expect(schemaViolations.length).toBeGreaterThanOrEqual(8);
    expect(() =>
      assertPublishInvariants({ ...input, catalog: badCatalog }),
    ).toThrow(PublishInvariantError);
  });

  it("enforces Invariant 2 (apk_existence): missing APK and size mismatch for variants and client", () => {
    const input = createValidInvariantsInput();

    const missingResult = checkPublishInvariants({
      ...input,
      verifiedApks: [
        {
          sha256: APK_SHA,
          exists: false,
          sizeBytes: null,
          expectedSizeBytes: 123_456,
          sizeMatches: false,
        },
        {
          sha256: CLIENT_APK_SHA,
          exists: true,
          sizeBytes: 999,
          expectedSizeBytes: 500_000,
          sizeMatches: false,
        },
      ],
    });

    expect(missingResult.ok).toBe(false);
    expect(
      missingResult.violations.filter((v) => v.invariant === "apk_existence"),
    ).toHaveLength(2);
    expect(missingResult.violations[0]?.message).toContain("does not exist");
    expect(missingResult.violations[1]?.message).toContain("size mismatch");
  });

  it("enforces Invariant 3 (entry_count_drop) with >1 and >10% rule and allowEntryDrop override", () => {
    const input = createValidInvariantsInput();
    const prevWith10: PublishHistoryRecord = {
      ...input.previousPublish!,
      entryCount: 10,
    };

    // Drop from 10 -> 2 (-8, -80%) must block.
    const blocked = checkPublishInvariants({
      ...input,
      previousPublish: prevWith10,
    });
    expect(blocked.ok).toBe(false);
    expect(
      blocked.violations.some((v) => v.invariant === "entry_count_drop"),
    ).toBe(true);

    // Override with allowEntryDrop = true passes.
    const overridden = checkPublishInvariants({
      ...input,
      previousPublish: prevWith10,
      allowEntryDrop: true,
    });
    expect(overridden.ok).toBe(true);

    // Drop of exactly 1 (3 -> 2) is allowed even though 33% > 10%.
    const dropOfOne = checkPublishInvariants({
      ...input,
      previousPublish: { ...prevWith10, entryCount: 3 },
    });
    expect(dropOfOne.ok).toBe(true);
  });

  it("enforces Invariant 4 (monotonic_generated_at): rejects equal or older generatedAt", () => {
    const input = createValidInvariantsInput();

    const equalTimestamp = checkPublishInvariants({
      ...input,
      previousPublish: {
        ...input.previousPublish!,
        generatedAt: input.catalog.generatedAt,
      },
    });
    expect(equalTimestamp.ok).toBe(false);
    expect(equalTimestamp.violations[0]?.invariant).toBe(
      "monotonic_generated_at",
    );

    const earlierTimestamp = checkPublishInvariants({
      ...input,
      previousPublish: {
        ...input.previousPublish!,
        generatedAt: "2026-12-01T00:00:00.000Z",
      },
    });
    expect(earlierTimestamp.ok).toBe(false);
    expect(earlierTimestamp.violations[0]?.invariant).toBe(
      "monotonic_generated_at",
    );
  });

  it("enforces Invariant 5 (capability_tags): unknown tags, minClientVersionCode floor, and catalog shipping", () => {
    const input = createValidInvariantsInput();
    const defs: Array<PublishCapabilityTagRow> = [
      {
        tag: "vulkan:1.1",
        label_i18n: JSON.stringify({ en: "Vulkan 1.1" }),
        min_client_version_code: 2,
      },
      {
        tag: "future:cap",
        label_i18n: JSON.stringify({ en: "Future Cap" }),
        min_client_version_code: 10,
      },
    ];

    const badEntry: Entry = {
      ...input.catalog.entries[0],
      capabilities: ["vulkan:1.1", "future:cap", "unknown:tag"],
    };

    const result = checkPublishInvariants({
      ...input,
      minClientVersionCode: 5,
      capabilityTagDefinitions: defs,
      catalog: {
        ...input.catalog,
        // Omit future:cap from shipped catalog.capabilityTags as well
        capabilityTags: [{ tag: "vulkan:1.1", label: { en: "Vulkan 1.1" } }],
        entries: [badEntry, input.catalog.entries[1]],
      },
    });

    expect(result.ok).toBe(false);
    const capViolations = result.violations.filter(
      (v) => v.invariant === "capability_tags",
    );
    expect(capViolations).toHaveLength(3);
    expect(capViolations.some((v) => v.message.includes("unknown:tag"))).toBe(
      true,
    );
    expect(
      capViolations.some((v) =>
        v.message.includes("requires client versionCode"),
      ),
    ).toBe(true);
    expect(
      capViolations.some((v) =>
        v.message.includes("missing from catalog.capabilityTags"),
      ),
    ).toBe(true);
  });

  it("enforces Invariant 6 (entry_completeness) for both landing and rehost entries", () => {
    const input = createValidInvariantsInput();

    const brokenRehost: Entry = {
      ...input.catalog.entries[0],
      landing: { reason: { en: "Should not be here" }, url: "https://x" },
      release: null,
      allowedSigningCerts: [],
    };
    const brokenLanding: Entry = {
      ...input.catalog.entries[1],
      landing: { reason: { en: " " }, url: "" },
    };

    const result = checkPublishInvariants({
      ...input,
      catalog: {
        ...input.catalog,
        entries: [brokenRehost, brokenLanding],
      },
    });

    expect(result.ok).toBe(false);
    const completeness = result.violations.filter(
      (v) => v.invariant === "entry_completeness",
    );
    expect(completeness.length).toBeGreaterThanOrEqual(5);
    expect(
      completeness.some((v) => v.message.includes("must not include landing")),
    ).toBe(true);
    expect(
      completeness.some((v) => v.message.includes("at least 1 variant")),
    ).toBe(true);
    expect(
      completeness.some((v) =>
        v.message.includes("at least 1 active signing certificate"),
      ),
    ).toBe(true);
    expect(
      completeness.some((v) => v.message.includes("missing landing.url")),
    ).toBe(true);
    expect(
      completeness.some((v) => v.message.includes("missing landing.reason.en")),
    ).toBe(true);
  });

  it("rejects out-of-order category frames and categories missing from categoryDefinitions", () => {
    const input = createValidInvariantsInput();

    const outOfOrder = checkPublishInvariants({
      ...input,
      catalog: {
        ...input.catalog,
        categories: [...input.catalog.categories].reverse(),
      },
    });
    expect(outOfOrder.ok).toBe(false);
    expect(
      outOfOrder.violations.some((v) =>
        v.message.includes("out of sort_order sequence"),
      ),
    ).toBe(true);

    const unknownCategory = checkPublishInvariants({
      ...input,
      categoryDefinitions: input.categoryDefinitions.filter(
        (cat) => cat.id !== "utilities",
      ),
    });
    expect(unknownCategory.ok).toBe(false);
    expect(
      unknownCategory.violations.some((v) =>
        v.message.includes('unknown or invalid category "utilities"'),
      ),
    ).toBe(true);
  });

  it("rejects missing, relative, or non-http upstreamUrl on rehost variants and client releases", () => {
    const input = createValidInvariantsInput();
    const baseVariant = input.catalog.entries[0].release!.variants[0];

    const badVariantResult = checkPublishInvariants({
      ...input,
      catalog: {
        ...input.catalog,
        entries: [
          {
            ...input.catalog.entries[0],
            release: {
              ...input.catalog.entries[0].release!,
              variants: [
                { ...baseVariant, upstreamUrl: "/apk/relative.apk" },
                { ...baseVariant, upstreamUrl: "ftp://files.example/app.apk" },
                { ...baseVariant, upstreamUrl: "   " },
              ],
            },
          },
          input.catalog.entries[1],
        ],
        client: {
          ...input.catalog.client!,
          upstreamUrl: "/apk/client.apk",
        },
      },
    });

    expect(badVariantResult.ok).toBe(false);
    const variantViolations = badVariantResult.violations.filter(
      (v) =>
        v.invariant === "entry_completeness" &&
        v.message.includes("invalid upstreamUrl"),
    );
    expect(variantViolations).toHaveLength(3);
    const clientViolations = badVariantResult.violations.filter(
      (v) =>
        v.invariant === "catalog_schema" &&
        v.message.includes("Client release upstreamUrl"),
    );
    expect(clientViolations).toHaveLength(1);
  });
});

function createValidInvariantsInput(): PublishInvariantsInput {
  const rehostEntry: Entry = {
    packageName: "org.example.emu",
    slug: "emu",
    rank: 1,
    name: { en: "Emu" },
    publisher: "Emu Team",
    category: "emulators",
    searchTags: ["retro"],
    summary: { en: "Fast emulator" },
    description: { en: ["Paragraph 1."] },
    compatNotes: null,
    homepageUrl: "https://emu.example",
    rehostMode: "rehost",
    landing: null,
    allowedSigningCerts: [CERT_SHA],
    capabilities: ["vulkan:1.1"],
    tile: {
      iconUrl: `/art/${ICON_SHA}.webp`,
      backdropColors: ["#112233", "#223344"],
      backdropAngle: 160,
      iconScale: 1,
    },
    featureUrl: null,
    screenshots: [],
    release: {
      versionCode: 10,
      versionName: "1.0.0",
      releasedAt: "2026-11-29T00:00:00Z",
      variantsAreUserChoice: false,
      variants: [
        {
          sha256: APK_SHA,
          sizeBytes: 123_456,
          abis: ["arm64-v8a"],
          minSdk: 26,
          targetSdk: 35,
          label: null,
          note: null,
          upstreamUrl: "https://emu.example/emu.apk",
        },
      ],
    },
    changelogs: [],
  };

  const landingEntry: Entry = {
    ...rehostEntry,
    packageName: "org.example.landing",
    slug: "landing",
    rank: 2,
    name: { en: "Landing App" },
    category: "utilities",
    rehostMode: "landing",
    landing: {
      reason: { en: "Publisher prefers direct distribution." },
      url: "https://landing.example/download",
    },
    allowedSigningCerts: [],
    capabilities: [],
    release: null,
  };

  const catalog: Catalog = {
    schemaVersion: 1,
    generatedAt: "2026-11-30T12:00:00.000Z",
    apkBaseUrl: "https://dl.tshop.example/apk",
    client: {
      versionCode: 5,
      versionName: "0.5.0",
      releasedAt: "2026-11-29T00:00:00Z",
      notes: { en: ["Initial"] },
      sha256: CLIENT_APK_SHA,
      sizeBytes: 500_000,
      minSdk: 26,
      upstreamUrl: "https://tshop.example/client.apk",
    },
    capabilityTags: [{ tag: "vulkan:1.1", label: { en: "Vulkan 1.1" } }],
    categories: [
      {
        id: "emulators",
        name: { en: "Emulators" },
        entries: ["org.example.emu"],
      },
      {
        id: "utilities",
        name: { en: "Utilities" },
        entries: ["org.example.landing"],
      },
    ],
    entries: [rehostEntry, landingEntry],
  };

  const verifiedApks: Array<VerifyApkResult> = [
    {
      sha256: APK_SHA,
      exists: true,
      sizeBytes: 123_456,
      expectedSizeBytes: 123_456,
      sizeMatches: true,
    },
    {
      sha256: CLIENT_APK_SHA,
      exists: true,
      sizeBytes: 500_000,
      expectedSizeBytes: 500_000,
      sizeMatches: true,
    },
  ];

  const categoryDefinitions: Array<PublishCategoryRow> = [
    {
      id: "emulators",
      name_i18n: JSON.stringify({ en: "Emulators" }),
      description_i18n: null,
      sort_order: 10,
    },
    {
      id: "utilities",
      name_i18n: JSON.stringify({ en: "Utilities" }),
      description_i18n: null,
      sort_order: 40,
    },
  ];

  const capabilityTagDefinitions: Array<PublishCapabilityTagRow> = [
    {
      tag: "vulkan:1.1",
      label_i18n: JSON.stringify({ en: "Vulkan 1.1" }),
      min_client_version_code: 2,
    },
  ];

  const previousPublish: PublishHistoryRecord = {
    id: 1,
    generatedAt: "2026-11-29T12:00:00.000Z",
    schemaVersion: 1,
    minClientVersionCode: 2,
    keyId: "prod-1",
    catalogSha256: PREV_CATALOG_SHA,
    pagesDeploymentId: "dep-1",
    apkBaseUrl: "https://dl.tshop.example/apk",
    entryCount: 2,
    trigger: "cli",
    createdAt: "2026-11-29T12:00:01.000Z",
  };

  return {
    catalog,
    minClientVersionCode: 5,
    categoryDefinitions,
    capabilityTagDefinitions,
    verifiedApks,
    previousPublish,
    allowEntryDrop: false,
  };
}
