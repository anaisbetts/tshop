import { describe, expect, it } from "vite-plus/test";
import {
  DEV_KEY_ID,
  DEV_PRIVATE_SEED_BASE64,
  DEV_PUBLIC_KEY_BASE64,
  buildSignedArtifacts,
  canonicalPointerBytes,
  compileCatalog,
  compileCatalogFromBundle,
  derivePublicKeyBase64,
  diffSearchTags,
  generateEd25519KeyPair,
  mergeSearchTags,
  normalizeSearchTags,
  sha256Hex,
  signPointer,
  verifyPointer,
} from "../src/index";
import type {
  CatalogQueryDb,
  CompilerAppRow,
  CompilerAssetRow,
  CompilerCapabilityTagRow,
  CompilerCategoryRow,
  CompilerCertRow,
  CompilerClientReleaseRow,
  CompilerReleaseRow,
  CompilerVariantRow,
  PublishBundle,
  UnsignedPointer,
} from "../src/index";

const SAMPLE_CATALOG_SHA = "a".repeat(64);
const ICON_SHA = "1".repeat(64);
const FEATURE_SHA = "2".repeat(64);
const SHOT_FULL_SHA = "3".repeat(64);
const SHOT_THUMB_SHA = "4".repeat(64);
const CERT_SHA = "5".repeat(64);
const APK_SHA_1 = "6".repeat(64);
const APK_SHA_2 = "7".repeat(64);
const CLIENT_APK_SHA = "8".repeat(64);

const SAMPLE_POINTER: UnsignedPointer = {
  schemaVersion: 1,
  minClientVersionCode: 10,
  generatedAt: "2026-11-30T12:00:00.000Z",
  keyId: DEV_KEY_ID,
  catalogUrl: `/catalog/catalog-${SAMPLE_CATALOG_SHA}.json`,
  catalogSha256: SAMPLE_CATALOG_SHA,
  catalogSize: 4096,
  statsUrl: "https://stats.tshop.example/",
};

describe("Ed25519 signing and key generation", () => {
  it("generates fresh Ed25519 keypairs and derives matching public keys", () => {
    const first = generateEd25519KeyPair();
    const second = generateEd25519KeyPair();

    expect(first.privateSeedBase64).not.toBe(second.privateSeedBase64);
    expect(derivePublicKeyBase64(first.privateSeedBase64)).toBe(
      first.publicKeyBase64,
    );
    expect(derivePublicKeyBase64(DEV_PRIVATE_SEED_BASE64)).toBe(
      DEV_PUBLIC_KEY_BASE64,
    );

    const signed = signPointer(
      { ...SAMPLE_POINTER, keyId: "prod-2026-11" },
      first.privateSeedBase64,
    );
    expect(verifyPointer(signed, first.publicKeyBase64)).toBe(true);
    expect(verifyPointer(signed, second.publicKeyBase64)).toBe(false);
  });

  it("serializes canonical pointer bytes with strictly sorted keys excluding signature", () => {
    const bytes = canonicalPointerBytes(SAMPLE_POINTER);
    const json = new TextDecoder().decode(bytes);
    expect(json).toBe(
      `{"catalogSha256":"${SAMPLE_CATALOG_SHA}","catalogSize":4096,"catalogUrl":"/catalog/catalog-${SAMPLE_CATALOG_SHA}.json","generatedAt":"2026-11-30T12:00:00.000Z","keyId":"tshop-dev-1","minClientVersionCode":10,"schemaVersion":1,"statsUrl":"https://stats.tshop.example/"}`,
    );

    const signed = signPointer(SAMPLE_POINTER, DEV_PRIVATE_SEED_BASE64);
    expect(canonicalPointerBytes(signed)).toEqual(bytes);
  });

  it("rejects invalid seeds, tampered pointers, and bad base64 inputs", () => {
    expect(() => derivePublicKeyBase64("not-32-bytes")).toThrow(
      /Invalid Ed25519 private seed/,
    );

    const signed = signPointer(SAMPLE_POINTER, DEV_PRIVATE_SEED_BASE64);
    expect(verifyPointer(signed, DEV_PUBLIC_KEY_BASE64)).toBe(true);
    expect(
      verifyPointer(
        { ...signed, statsUrl: "https://evil.example/" },
        DEV_PUBLIC_KEY_BASE64,
      ),
    ).toBe(false);
    expect(
      verifyPointer(
        { ...signed, signature: "!!!bad!!!" },
        DEV_PUBLIC_KEY_BASE64,
      ),
    ).toBe(false);
    expect(verifyPointer(signed, "invalid-key")).toBe(false);
  });

  it("hashes string and Uint8Array payloads with lowercase sha256Hex", () => {
    const expected =
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(sha256Hex("abc")).toBe(expected);
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe(expected);
  });
});

describe("compileCatalog and compileCatalogFromBundle", () => {
  it("compiles a catalog from CatalogQueryDb with capped changelogs, client release, and art URLs", async () => {
    const appRows: Array<CompilerAppRow> = [
      makeCompilerApp({
        package_name: "org.example.beta",
        slug: "beta",
        primary_category: "utilities",
        seed_rank: 2,
        editorial_pin: null,
        approved_release_id: 16,
      }),
      makeCompilerApp({
        package_name: "org.example.landing",
        slug: "landing",
        rehost_mode: "landing",
        landing_reason_i18n: JSON.stringify({ en: "Publisher hosts APKs." }),
        landing_url: "https://publisher.example/dl",
        primary_category: "pc-emulation",
        seed_rank: 10,
        editorial_pin: 1,
        approved_release_id: null,
      }),
    ];

    const categoryRows: Array<CompilerCategoryRow> = [
      {
        id: "pc-emulation",
        name_i18n: JSON.stringify({
          en: "PC Emulation",
          ja: "PCエミュレーション",
        }),
        description_i18n: JSON.stringify({ en: "x86 and Windows runners." }),
        sort_order: 15,
      },
      {
        id: "utilities",
        name_i18n: JSON.stringify({ en: "Utilities" }),
        description_i18n: null,
        sort_order: 40,
      },
    ];

    const certRows: Array<CompilerCertRow> = [
      { package_name: "org.example.beta", sha256_fingerprint: CERT_SHA },
      { package_name: "org.example.landing", sha256_fingerprint: CERT_SHA },
    ];

    const tagRows: Array<CompilerCapabilityTagRow> = [
      { tag: "vulkan:1.1", label_i18n: JSON.stringify({ en: "Vulkan 1.1" }) },
    ];

    // 6 releases to verify changelog cap of 5 ordered descending by version_code.
    const releaseRows: Array<CompilerReleaseRow> = [11, 12, 13, 14, 15, 16].map(
      (id) => ({
        id,
        package_name: "org.example.beta",
        version_code: id,
        version_name: `1.0.${id}`,
        released_at: `2026-11-${String(id).padStart(2, "0")}T00:00:00Z`,
        changelog_i18n: JSON.stringify({ en: [`Change ${id}`] }),
        state: id === 16 ? "approved" : "superseded",
        variants_are_user_choice: 0,
      }),
    );

    const variantRows: Array<CompilerVariantRow> = [
      {
        release_id: 16,
        sha256: APK_SHA_1,
        size_bytes: 500_000,
        abis: JSON.stringify(["arm64-v8a"]),
        min_sdk: 26,
        target_sdk: 35,
        label_i18n: null,
        note_i18n: null,
        upstream_url: "https://example.org/beta-16.apk",
      },
    ];

    const assetRows: Array<CompilerAssetRow> = [
      {
        package_name: "org.example.beta",
        kind: "icon",
        sort_order: 0,
        webp_sha256: ICON_SHA,
        thumb_webp_sha256: null,
        width: 512,
        height: 512,
      },
      {
        package_name: "org.example.beta",
        kind: "feature",
        sort_order: 0,
        webp_sha256: `${FEATURE_SHA}.webp`,
        thumb_webp_sha256: null,
        width: 1600,
        height: 900,
      },
      {
        package_name: "org.example.beta",
        kind: "screenshot",
        sort_order: 0,
        webp_sha256: SHOT_FULL_SHA,
        thumb_webp_sha256: SHOT_THUMB_SHA,
        width: 1920,
        height: 1080,
      },
      {
        package_name: "org.example.landing",
        kind: "icon",
        sort_order: 0,
        webp_sha256: `${ICON_SHA}.png`,
        thumb_webp_sha256: null,
        width: 256,
        height: 256,
      },
    ];

    const clientRows: Array<CompilerClientReleaseRow> = [
      {
        version_code: 5,
        version_name: "0.5.0",
        released_at: "2026-11-29T00:00:00Z",
        changelog_i18n: JSON.stringify({ en: ["Improved installs"] }),
        sha256: CLIENT_APK_SHA,
        size_bytes: 9_000_000,
        min_sdk: 26,
        upstream_url: "https://github.com/tshop/client/v0.5.0.apk",
      },
    ];

    const db: CatalogQueryDb = {
      all<T>(sql: string): Array<T> {
        if (sql.includes("FROM apps")) {
          return appRows as Array<T>;
        }
        if (sql.includes("FROM categories")) {
          return categoryRows as Array<T>;
        }
        if (sql.includes("FROM app_certs")) {
          return certRows as Array<T>;
        }
        if (sql.includes("FROM capability_tags")) {
          return tagRows as Array<T>;
        }
        if (sql.includes("FROM releases")) {
          return releaseRows as Array<T>;
        }
        if (sql.includes("FROM release_variants")) {
          return variantRows as Array<T>;
        }
        if (sql.includes("FROM app_assets")) {
          return assetRows as Array<T>;
        }
        if (sql.includes("FROM client_releases")) {
          return clientRows as Array<T>;
        }
        return [];
      },
    };

    const catalog = await compileCatalog(db, {
      generatedAt: "2026-11-30T10:00:00.000Z",
      apkBaseUrl: "https://dl.tshop.example/apk",
    });

    expect(catalog.apkBaseUrl).toBe("https://dl.tshop.example/apk");
    expect(catalog.client?.versionCode).toBe(5);
    expect(catalog.categories).toEqual([
      {
        id: "pc-emulation",
        name: { en: "PC Emulation", ja: "PCエミュレーション" },
        entries: ["org.example.landing"],
      },
      {
        id: "utilities",
        name: { en: "Utilities" },
        entries: ["org.example.beta"],
      },
    ]);
    expect(catalog.entries.map((entry) => entry.packageName)).toEqual([
      "org.example.landing",
      "org.example.beta",
    ]);

    const landing = catalog.entries[0];
    expect(landing.allowedSigningCerts).toEqual([]);
    expect(landing.landing?.url).toBe("https://publisher.example/dl");

    const beta = catalog.entries[1];
    expect(beta.changelogs).toHaveLength(5);
    expect(beta.changelogs.map((c) => c.versionCode)).toEqual([
      16, 15, 14, 13, 12,
    ]);
    expect(beta.tile.iconUrl).toBe(`/art/${ICON_SHA}.webp`);
    expect(beta.featureUrl).toBe(`/art/${FEATURE_SHA}.webp`);
    expect(beta.screenshots[0]).toEqual({
      thumbUrl: `/art/${SHOT_THUMB_SHA}.webp`,
      fullUrl: `/art/${SHOT_FULL_SHA}.webp`,
      width: 1920,
      height: 1080,
    });
  });

  it("compiles from PublishBundle with EWMA ranking, referenced APKs/art, and signed pointer", () => {
    const bundle: PublishBundle = {
      fetchedAt: "2026-11-30T00:00:00Z",
      settings: {
        mode: "normal",
        normalApkBaseUrl: "https://dl.tshop.example/apk",
        degradeApkBaseUrl: "https://cdn.tshop.example/apk",
        statsUrl: "https://stats.tshop.example/",
        pagesProject: "tshop-catalog",
        updatedBy: "ops@tshop.example",
        updatedAt: "2026-11-29T00:00:00Z",
      },
      activeApkBaseUrl: "https://dl.tshop.example/apk",
      previousPublish: null,
      apps: [
        {
          ...makeCompilerApp({
            package_name: "org.example.hot",
            slug: "hot",
            primary_category: "emulators",
            seed_rank: 5,
            editorial_pin: null,
            approved_release_id: 1,
          }),
          created_at: "2026-10-01T00:00:00Z",
        },
        {
          ...makeCompilerApp({
            package_name: "org.example.warm",
            slug: "warm",
            primary_category: "emulators",
            seed_rank: 1,
            editorial_pin: 1,
            approved_release_id: 2,
          }),
          created_at: "2026-10-01T00:00:00Z",
        },
      ],
      categories: [
        {
          id: "emulators",
          name_i18n: JSON.stringify({ en: "Emulators" }),
          description_i18n: null,
          sort_order: 10,
        },
      ],
      certs: [
        { package_name: "org.example.hot", sha256_fingerprint: CERT_SHA },
        { package_name: "org.example.warm", sha256_fingerprint: CERT_SHA },
      ],
      capabilityTags: [],
      releases: [
        {
          id: 1,
          package_name: "org.example.hot",
          version_code: 2,
          version_name: "2.0",
          released_at: "2026-11-01T00:00:00Z",
          changelog_i18n: null,
          state: "approved",
          variants_are_user_choice: 0,
        },
        {
          id: 2,
          package_name: "org.example.warm",
          version_code: 1,
          version_name: "1.0",
          released_at: "2026-11-01T00:00:00Z",
          changelog_i18n: null,
          state: "approved",
          variants_are_user_choice: 0,
        },
      ],
      variants: [
        {
          release_id: 1,
          sha256: APK_SHA_1,
          size_bytes: 1111,
          abis: JSON.stringify(["arm64-v8a"]),
          min_sdk: 26,
          target_sdk: 35,
          label_i18n: null,
          note_i18n: null,
          upstream_url: "https://example.org/hot.apk",
        },
        {
          release_id: 2,
          sha256: APK_SHA_2,
          size_bytes: 2222,
          abis: JSON.stringify(["arm64-v8a"]),
          min_sdk: 26,
          target_sdk: 35,
          label_i18n: null,
          note_i18n: null,
          upstream_url: "https://example.org/warm.apk",
        },
      ],
      assets: [
        {
          package_name: "org.example.hot",
          kind: "icon",
          sort_order: 0,
          webp_sha256: ICON_SHA,
          thumb_webp_sha256: null,
          width: 512,
          height: 512,
        },
        {
          package_name: "org.example.warm",
          kind: "icon",
          sort_order: 0,
          webp_sha256: FEATURE_SHA,
          thumb_webp_sha256: null,
          width: 512,
          height: 512,
        },
      ],
      currentClientRelease: {
        version_code: 4,
        version_name: "0.4.0",
        released_at: "2026-11-25T00:00:00Z",
        changelog_i18n: JSON.stringify({ en: ["Release 0.4.0"] }),
        sha256: CLIENT_APK_SHA,
        size_bytes: 3333,
        min_sdk: 26,
        upstream_url: "https://example.org/client.apk",
        min_supported_version_code: 3,
      },
      completions: [
        { sha256: APK_SHA_1, utc_day: "2026-11-29", intent: "install", n: 40 },
        { sha256: APK_SHA_2, utc_day: "2026-11-29", intent: "install", n: 25 },
      ],
      installFailures: [],
      artFiles: [`${ICON_SHA}.webp`, `${FEATURE_SHA}.webp`],
    };

    const compiled = compileCatalogFromBundle(bundle, {
      generatedAt: "2026-11-30T12:00:00.000Z",
    });

    expect(compiled.minClientVersionCode).toBe(3);
    expect(compiled.statsUrl).toBe("https://stats.tshop.example/");
    // Hot has higher EWMA score so global rank is #1, while warm is pinned #1 in Emulators frame.
    expect(
      compiled.catalog.entries.map((e) => [e.packageName, e.rank]),
    ).toEqual([
      ["org.example.hot", 1],
      ["org.example.warm", 2],
    ]);
    expect(compiled.catalog.categories).toEqual([
      {
        id: "emulators",
        name: { en: "Emulators" },
        entries: ["org.example.warm", "org.example.hot"],
      },
    ]);
    expect(compiled.referencedApks).toEqual([
      { sha256: APK_SHA_1, expectedSizeBytes: 1111 },
      { sha256: APK_SHA_2, expectedSizeBytes: 2222 },
      { sha256: CLIENT_APK_SHA, expectedSizeBytes: 3333 },
    ]);
    expect(compiled.referencedArtFiles).toEqual([
      `${ICON_SHA}.webp`,
      `${FEATURE_SHA}.webp`,
    ]);

    const keyPair = generateEd25519KeyPair();
    const signed = buildSignedArtifacts(compiled.catalog, {
      keyId: "prod-1",
      privateSeedBase64: keyPair.privateSeedBase64,
      minClientVersionCode: compiled.minClientVersionCode,
      statsUrl: compiled.statsUrl,
    });

    expect(signed.pointer.keyId).toBe("prod-1");
    expect(signed.pointer.minClientVersionCode).toBe(3);
    expect(verifyPointer(signed.pointer, keyPair.publicKeyBase64)).toBe(true);
    expect(sha256Hex(signed.catalogBytes)).toBe(signed.catalogSha256);
  });

  it("ranks zero-download PublishBundle apps by github_stars when present", () => {
    const bundle: PublishBundle = {
      fetchedAt: "2026-11-30T00:00:00Z",
      settings: {
        mode: "normal",
        normalApkBaseUrl: "https://dl.tshop.example/apk",
        degradeApkBaseUrl: "https://cdn.tshop.example/apk",
        statsUrl: "https://stats.tshop.example/",
        pagesProject: "tshop-catalog",
        updatedBy: "ops@tshop.example",
        updatedAt: "2026-11-29T00:00:00Z",
      },
      activeApkBaseUrl: "https://dl.tshop.example/apk",
      previousPublish: null,
      apps: [
        {
          ...makeCompilerApp({
            package_name: "org.example.lowstars",
            slug: "lowstars",
            primary_category: "emulators",
            seed_rank: 100,
            editorial_pin: null,
            github_stars: 120,
            approved_release_id: 1,
          }),
          created_at: "2026-11-29T00:00:00Z",
        },
        {
          ...makeCompilerApp({
            package_name: "org.example.highstars",
            slug: "highstars",
            primary_category: "emulators",
            seed_rank: 100,
            editorial_pin: null,
            github_stars: 15_000,
            approved_release_id: 2,
          }),
          created_at: "2026-11-29T00:00:00Z",
        },
      ],
      categories: [
        {
          id: "emulators",
          name_i18n: JSON.stringify({ en: "Emulators" }),
          description_i18n: null,
          sort_order: 10,
        },
      ],
      certs: [
        { package_name: "org.example.lowstars", sha256_fingerprint: CERT_SHA },
        { package_name: "org.example.highstars", sha256_fingerprint: CERT_SHA },
      ],
      capabilityTags: [],
      releases: [
        {
          id: 1,
          package_name: "org.example.lowstars",
          version_code: 1,
          version_name: "1.0",
          released_at: "2026-11-29T00:00:00Z",
          changelog_i18n: null,
          state: "approved",
          variants_are_user_choice: 0,
        },
        {
          id: 2,
          package_name: "org.example.highstars",
          version_code: 1,
          version_name: "1.0",
          released_at: "2026-11-29T00:00:00Z",
          changelog_i18n: null,
          state: "approved",
          variants_are_user_choice: 0,
        },
      ],
      variants: [
        {
          release_id: 1,
          sha256: APK_SHA_1,
          size_bytes: 1000,
          abis: JSON.stringify(["arm64-v8a"]),
          min_sdk: 26,
          target_sdk: 35,
          label_i18n: null,
          note_i18n: null,
          upstream_url: "https://example.org/low.apk",
        },
        {
          release_id: 2,
          sha256: APK_SHA_2,
          size_bytes: 2000,
          abis: JSON.stringify(["arm64-v8a"]),
          min_sdk: 26,
          target_sdk: 35,
          label_i18n: null,
          note_i18n: null,
          upstream_url: "https://example.org/high.apk",
        },
      ],
      assets: [
        {
          package_name: "org.example.lowstars",
          kind: "icon",
          sort_order: 0,
          webp_sha256: ICON_SHA,
          thumb_webp_sha256: null,
          width: 512,
          height: 512,
        },
        {
          package_name: "org.example.highstars",
          kind: "icon",
          sort_order: 0,
          webp_sha256: FEATURE_SHA,
          thumb_webp_sha256: null,
          width: 512,
          height: 512,
        },
      ],
      currentClientRelease: null,
      completions: [],
      installFailures: [],
      artFiles: [`${ICON_SHA}.webp`, `${FEATURE_SHA}.webp`],
    };

    const compiled = compileCatalogFromBundle(bundle, {
      generatedAt: "2026-11-30T12:00:00.000Z",
    });

    expect(
      compiled.catalog.entries.map((entry) => [entry.packageName, entry.rank]),
    ).toEqual([
      ["org.example.highstars", 1],
      ["org.example.lowstars", 2],
    ]);
    expect(compiled.ranking.rankedApps[0]?.rankingSource).toBe("stars");
    expect(compiled.ranking.rankedApps[0]?.starBonus).toBeCloseTo(
      Math.log10(15_001),
      8,
    );
  });

  it("normalizes, merges, diffs, and compiles hidden alias searchTags", () => {
    expect(
      normalizeSearchTags([
        "  GameCube ",
        "gamecube",
        "Nintendo   Wii",
        "",
        "   ",
        "gcn",
        "NINTENDO WII",
      ]),
    ).toEqual(["GameCube", "Nintendo Wii", "gcn"]);

    expect(
      mergeSearchTags(["gamecube", "wii", "old-tag"], {
        add: ["GCN", "GameCube", "nintendo"],
        remove: ["OLD-TAG"],
      }),
    ).toEqual(["gamecube", "wii", "GCN", "nintendo"]);

    expect(
      diffSearchTags(
        ["gamecube", "wii", "old"],
        ["GameCube", "gcn", "nintendo"],
      ),
    ).toEqual({
      added: ["gcn", "nintendo"],
      removed: ["wii", "old"],
      changed: true,
    });

    const bundle: PublishBundle = {
      fetchedAt: "2026-11-30T12:00:00.000Z",
      settings: {
        mode: "normal",
        normalApkBaseUrl: "https://apk.tshop.example",
        degradeApkBaseUrl: "https://degrade.tshop.example",
        statsUrl: "https://stats.tshop.example/",
        pagesProject: null,
        updatedBy: null,
        updatedAt: null,
      },
      activeApkBaseUrl: "https://apk.tshop.example",
      previousPublish: null,
      apps: [
        {
          ...makeCompilerApp({
            package_name: "org.dolphinemu.dolphinemu",
            slug: "dolphin",
            primary_category: "emulators",
            search_tags: JSON.stringify([
              " GameCube ",
              "gamecube",
              "wii",
              "  ",
              "gcn",
            ]),
            approved_release_id: 1,
          }),
          created_at: "2026-11-28T00:00:00.000Z",
        },
      ],
      categories: [
        {
          id: "emulators",
          name_i18n: JSON.stringify({ en: "Emulators" }),
          description_i18n: null,
          sort_order: 10,
        },
      ],
      certs: [
        {
          package_name: "org.dolphinemu.dolphinemu",
          sha256_fingerprint: CERT_SHA,
        },
      ],
      capabilityTags: [],
      releases: [
        {
          id: 1,
          package_name: "org.dolphinemu.dolphinemu",
          version_code: 10,
          version_name: "5.0",
          released_at: "2026-11-28T00:00:00.000Z",
          changelog_i18n: null,
          state: "approved",
          variants_are_user_choice: 0,
        },
      ],
      variants: [
        {
          release_id: 1,
          sha256: APK_SHA_1,
          size_bytes: 1111,
          abis: JSON.stringify(["arm64-v8a"]),
          min_sdk: 26,
          target_sdk: 34,
          label_i18n: null,
          note_i18n: null,
          upstream_url: "https://example.org/dolphin.apk",
        },
      ],
      assets: [
        {
          package_name: "org.dolphinemu.dolphinemu",
          kind: "icon",
          sort_order: 0,
          webp_sha256: ICON_SHA,
          thumb_webp_sha256: null,
          width: 512,
          height: 512,
        },
      ],
      currentClientRelease: null,
      completions: [],
      installFailures: [],
      artFiles: [`${ICON_SHA}.webp`],
    };

    const compiled = compileCatalogFromBundle(bundle, {
      generatedAt: "2026-11-30T12:00:00.000Z",
    });
    expect(compiled.catalog.entries[0]?.searchTags).toEqual([
      "GameCube",
      "wii",
      "gcn",
    ]);
  });
});

function makeCompilerApp(
  overrides: Partial<CompilerAppRow> & {
    package_name: string;
    slug: string;
  },
): CompilerAppRow {
  return {
    package_name: overrides.package_name,
    slug: overrides.slug,
    rehost_mode: overrides.rehost_mode ?? "rehost",
    landing_reason_i18n: overrides.landing_reason_i18n ?? null,
    landing_url: overrides.landing_url ?? null,
    name_i18n: overrides.name_i18n ?? JSON.stringify({ en: overrides.slug }),
    summary_i18n: overrides.summary_i18n ?? JSON.stringify({ en: "Summary" }),
    description_i18n:
      overrides.description_i18n ?? JSON.stringify({ en: ["Description"] }),
    compat_notes_i18n: overrides.compat_notes_i18n ?? null,
    publisher: overrides.publisher ?? "Publisher",
    homepage_url: overrides.homepage_url ?? "https://example.org",
    primary_category: overrides.primary_category ?? "utilities",
    search_tags: overrides.search_tags ?? "[]",
    capabilities: overrides.capabilities ?? "[]",
    backdrop_colors: overrides.backdrop_colors ?? JSON.stringify(["#112233"]),
    backdrop_angle: overrides.backdrop_angle ?? 160,
    icon_scale: overrides.icon_scale ?? 1,
    seed_rank: overrides.seed_rank ?? 10,
    editorial_pin: overrides.editorial_pin ?? null,
    github_stars: overrides.github_stars ?? null,
    approved_release_id: overrides.approved_release_id ?? null,
  };
}
