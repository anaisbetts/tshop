import { isValidCategoryId, normalizeSearchTags } from "./admin-api";
import type { PublishBundle, VerifyApkSpec } from "./admin-api";
import { computeGitHubStarBonus, rankPublishedApps } from "./ranking";
import type { RankableCategory, RankingResult } from "./ranking";
import {
  DEV_KEY_ID,
  DEV_PRIVATE_SEED_BASE64,
  sha256Hex,
  signPointer,
} from "./signing";
import type { UnsignedPointer } from "./signing";
import type {
  AssetKind,
  CapabilityTag,
  Catalog,
  CategoryFrame,
  CategoryId,
  Changelog,
  ClientRelease,
  Entry,
  JsonObject,
  JsonValue,
  LandingInfo,
  Localized,
  Pointer,
  RehostMode,
  Release,
  Screenshot,
  Variant,
} from "./types";

const DEFAULT_APK_BASE_URL = "/apk";
const DEFAULT_MIN_CLIENT_VERSION_CODE = 1;
const DEFAULT_STATS_URL = "/stats";
const MAX_CHANGELOGS_PER_ENTRY = 5;
const ART_FILENAME_PATTERN = /^[a-f0-9]{64}\.(webp|png|jpg|jpeg)$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const ART_URL_PREFIX = "/art/";

const SELECT_PUBLISHED_APPS_SQL = `SELECT
  package_name,
  slug,
  rehost_mode,
  landing_reason_i18n,
  landing_url,
  name_i18n,
  summary_i18n,
  description_i18n,
  compat_notes_i18n,
  publisher,
  homepage_url,
  primary_category,
  search_tags,
  capabilities,
  backdrop_colors,
  backdrop_angle,
  icon_scale,
  seed_rank,
  editorial_pin,
  github_stars,
  approved_release_id
FROM apps
WHERE status = 'published'
ORDER BY
  CASE WHEN editorial_pin IS NULL THEN 1 ELSE 0 END ASC,
  editorial_pin ASC,
  seed_rank ASC,
  slug ASC`;

const SELECT_CATEGORIES_SQL = `SELECT
  id,
  name_i18n,
  description_i18n,
  sort_order
FROM categories
ORDER BY sort_order ASC, id ASC`;

const SELECT_ACTIVE_CERTS_SQL = `SELECT package_name, sha256_fingerprint
FROM app_certs
WHERE active = 1
ORDER BY id ASC`;

const SELECT_CAPABILITY_TAGS_SQL = `SELECT tag, label_i18n
FROM capability_tags
ORDER BY tag ASC`;

const SELECT_RELEASES_SQL = `SELECT
  id,
  package_name,
  version_code,
  version_name,
  released_at,
  changelog_i18n,
  state,
  variants_are_user_choice
FROM releases
WHERE state IN ('approved', 'superseded')
ORDER BY
  package_name ASC,
  CASE WHEN version_code IS NULL THEN 1 ELSE 0 END ASC,
  version_code DESC,
  released_at DESC,
  id DESC`;

const SELECT_VARIANTS_SQL = `SELECT
  release_id,
  sha256,
  size_bytes,
  abis,
  min_sdk,
  target_sdk,
  label_i18n,
  note_i18n,
  upstream_url
FROM release_variants
ORDER BY id ASC`;

const SELECT_ASSETS_SQL = `SELECT
  package_name,
  kind,
  sort_order,
  webp_sha256,
  thumb_webp_sha256,
  width,
  height
FROM app_assets
ORDER BY sort_order ASC, id ASC`;

const SELECT_CURRENT_CLIENT_RELEASE_SQL = `SELECT
  version_code,
  version_name,
  released_at,
  changelog_i18n,
  sha256,
  size_bytes,
  min_sdk,
  upstream_url
FROM client_releases
WHERE is_current = 1
ORDER BY version_code DESC
LIMIT 1`;

export type SqlParam = string | number | bigint | Uint8Array | null;

export interface CatalogQueryDb {
  all<T>(
    sql: string,
    params?: ReadonlyArray<SqlParam>,
  ): Array<T> | Promise<Array<T>>;
}

export interface CompileCatalogOptions {
  generatedAt?: string;
  apkBaseUrl?: string;
}

export interface CompileFromBundleOptions {
  generatedAt?: string;
  apkBaseUrl?: string;
  minClientVersionCode?: number;
  statsUrl?: string;
}

export interface CompileFromBundleResult {
  catalog: Catalog;
  ranking: RankingResult;
  minClientVersionCode: number;
  statsUrl: string;
  referencedApks: Array<VerifyApkSpec>;
  referencedArtFiles: Array<string>;
}

export interface BuildSignedArtifactsOptions {
  keyId?: string;
  privateSeedBase64?: string;
  minClientVersionCode?: number;
  statsUrl?: string;
}

export interface SignedArtifacts {
  catalogBytes: Uint8Array;
  catalogSha256: string;
  catalogUrl: string;
  pointer: Pointer;
  pointerJson: string;
}

export interface CompilerAppRow {
  package_name: string;
  slug: string;
  rehost_mode: RehostMode;
  landing_reason_i18n: string | null;
  landing_url: string | null;
  name_i18n: string;
  summary_i18n: string;
  description_i18n: string;
  compat_notes_i18n: string | null;
  publisher: string;
  homepage_url: string;
  primary_category: CategoryId;
  search_tags: string;
  capabilities: string;
  backdrop_colors: string;
  backdrop_angle: number;
  icon_scale: number;
  seed_rank: number;
  editorial_pin: number | null;
  github_stars?: number | null;
  approved_release_id: number | null;
}

export interface CompilerCategoryRow {
  id: CategoryId;
  name_i18n: string;
  description_i18n: string | null;
  sort_order: number;
}

export interface CompilerCertRow {
  package_name: string;
  sha256_fingerprint: string;
}

export interface CompilerCapabilityTagRow {
  tag: string;
  label_i18n: string;
}

export interface CompilerReleaseRow {
  id: number;
  package_name: string;
  version_code: number | null;
  version_name: string;
  released_at: string;
  changelog_i18n: string | null;
  state: string;
  variants_are_user_choice: number;
}

export interface CompilerVariantRow {
  release_id: number;
  sha256: string;
  size_bytes: number;
  abis: string;
  min_sdk: number;
  target_sdk: number;
  label_i18n: string | null;
  note_i18n: string | null;
  upstream_url: string;
}

export interface CompilerAssetRow {
  package_name: string;
  kind: AssetKind;
  sort_order: number;
  webp_sha256: string;
  thumb_webp_sha256: string | null;
  width: number;
  height: number;
}

export interface CompilerClientReleaseRow {
  version_code: number;
  version_name: string;
  released_at: string;
  changelog_i18n: string;
  sha256: string;
  size_bytes: number;
  min_sdk: number;
  upstream_url: string;
}

interface GroupedAssets {
  iconUrl: string | null;
  featureUrl: string | null;
  screenshots: Array<Screenshot>;
}

export async function compileCatalog(
  db: CatalogQueryDb,
  options: CompileCatalogOptions = {},
): Promise<Catalog> {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const apkBaseUrl = options.apkBaseUrl ?? DEFAULT_APK_BASE_URL;

  const [
    appRows,
    categoryRows,
    certRows,
    capabilityTagRows,
    releaseRows,
    variantRows,
    assetRows,
    clientReleaseRows,
  ] = await Promise.all([
    db.all<CompilerAppRow>(SELECT_PUBLISHED_APPS_SQL),
    db.all<CompilerCategoryRow>(SELECT_CATEGORIES_SQL),
    db.all<CompilerCertRow>(SELECT_ACTIVE_CERTS_SQL),
    db.all<CompilerCapabilityTagRow>(SELECT_CAPABILITY_TAGS_SQL),
    db.all<CompilerReleaseRow>(SELECT_RELEASES_SQL),
    db.all<CompilerVariantRow>(SELECT_VARIANTS_SQL),
    db.all<CompilerAssetRow>(SELECT_ASSETS_SQL),
    db.all<CompilerClientReleaseRow>(SELECT_CURRENT_CLIENT_RELEASE_SQL),
  ]);

  const categoryDefs = parseCategoryRows(categoryRows);
  const validCategoryIds = new Set(categoryDefs.map((cat) => cat.id));
  const certsByPackage = groupCertsByPackage(certRows);
  const releasesByPackage = groupReleasesByPackage(releaseRows);
  const releasesById = indexReleasesById(releaseRows);
  const variantsByReleaseId = groupVariantsByReleaseId(variantRows);
  const assetsByPackage = groupAssetsByPackage(assetRows);

  const sortedApps = [...appRows].sort(compareAppRows);
  const entries = sortedApps.map((app, index) =>
    buildEntry(
      app,
      index + 1,
      validCategoryIds,
      certsByPackage.get(app.package_name) ?? [],
      releasesById,
      releasesByPackage.get(app.package_name) ?? [],
      variantsByReleaseId,
      assetsByPackage.get(app.package_name),
    ),
  );

  const capabilityTags: Array<CapabilityTag> = capabilityTagRows.map((row) => ({
    tag: row.tag,
    label: parseJsonLocalized(row.label_i18n, `capability_tags.${row.tag}`),
  }));

  const categories = buildCategoryFrames(entries, categoryDefs);
  const client = buildClientRelease(clientReleaseRows[0] ?? null);

  return {
    schemaVersion: 1,
    generatedAt,
    apkBaseUrl,
    client,
    capabilityTags,
    categories,
    entries,
  };
}

export function compileCatalogFromBundle(
  bundle: PublishBundle,
  options: CompileFromBundleOptions = {},
): CompileFromBundleResult {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const apkBaseUrl = options.apkBaseUrl ?? bundle.activeApkBaseUrl;
  const minClientVersionCode =
    options.minClientVersionCode ??
    bundle.currentClientRelease?.min_supported_version_code ??
    DEFAULT_MIN_CLIENT_VERSION_CODE;
  const statsUrl = options.statsUrl ?? bundle.settings.statsUrl;

  const categoryDefs = parseCategoryRows(bundle.categories);
  const validCategoryIds = new Set(categoryDefs.map((cat) => cat.id));

  const releasesById = indexReleasesById(bundle.releases);
  const sha256ToPackage = new Map<string, string>();
  for (const variant of bundle.variants) {
    const release = releasesById.get(variant.release_id);
    if (release) {
      sha256ToPackage.set(variant.sha256, release.package_name);
    }
  }

  const ranking = rankPublishedApps({
    apps: bundle.apps.map((app) => ({
      packageName: app.package_name,
      rehostMode: validateRehostMode(app.rehost_mode),
      category: validateCategoryId(
        app.primary_category,
        validCategoryIds,
        app.package_name,
      ),
      seedRank: app.seed_rank,
      editorialPin: app.editorial_pin,
      githubStars: app.github_stars ?? null,
      publishedAt: app.created_at,
    })),
    categories: categoryDefs,
    completions: bundle.completions,
    sha256ToPackage,
    asOfDate: generatedAt,
  });

  const appByPackage = new Map(
    bundle.apps.map((app) => [app.package_name, app] as const),
  );
  const certsByPackage = groupCertsByPackage(bundle.certs);
  const releasesByPackage = groupReleasesByPackage(bundle.releases);
  const variantsByReleaseId = groupVariantsByReleaseId(bundle.variants);
  const assetsByPackage = groupAssetsByPackage(bundle.assets);

  const entries: Array<Entry> = [];
  for (const ranked of ranking.rankedApps) {
    const app = appByPackage.get(ranked.packageName);
    if (!app) {
      continue;
    }
    entries.push(
      buildEntry(
        app,
        ranked.rank,
        validCategoryIds,
        certsByPackage.get(app.package_name) ?? [],
        releasesById,
        releasesByPackage.get(app.package_name) ?? [],
        variantsByReleaseId,
        assetsByPackage.get(app.package_name),
      ),
    );
  }

  const capabilityTags: Array<CapabilityTag> = bundle.capabilityTags.map(
    (row) => ({
      tag: row.tag,
      label: parseJsonLocalized(row.label_i18n, `capability_tags.${row.tag}`),
    }),
  );

  const client = buildClientRelease(bundle.currentClientRelease);
  const catalog: Catalog = {
    schemaVersion: 1,
    generatedAt,
    apkBaseUrl,
    client,
    capabilityTags,
    categories: ranking.categoryFrames,
    entries,
  };

  const referencedApks = collectReferencedApks(catalog);
  const referencedArtFiles = collectReferencedArtFiles(catalog);

  return {
    catalog,
    ranking,
    minClientVersionCode,
    statsUrl,
    referencedApks,
    referencedArtFiles,
  };
}

export function buildSignedArtifacts(
  catalog: Catalog,
  options: BuildSignedArtifactsOptions = {},
): SignedArtifacts {
  const keyId = options.keyId ?? DEV_KEY_ID;
  const privateSeedBase64 =
    options.privateSeedBase64 ?? DEV_PRIVATE_SEED_BASE64;
  const minClientVersionCode =
    options.minClientVersionCode ?? DEFAULT_MIN_CLIENT_VERSION_CODE;
  const statsUrl = options.statsUrl ?? DEFAULT_STATS_URL;

  const catalogJson = JSON.stringify(catalog);
  const catalogBytes = new TextEncoder().encode(catalogJson);
  const catalogSha256 = sha256Hex(catalogBytes);
  const catalogUrl = `/catalog/catalog-${catalogSha256}.json`;

  const unsignedPointer: UnsignedPointer = {
    schemaVersion: 1,
    minClientVersionCode,
    generatedAt: catalog.generatedAt,
    keyId,
    catalogUrl,
    catalogSha256,
    catalogSize: catalogBytes.byteLength,
    statsUrl,
  };

  const pointer = signPointer(unsignedPointer, privateSeedBase64);
  const pointerJson = JSON.stringify(pointer, null, 2);

  return {
    catalogBytes,
    catalogSha256,
    catalogUrl,
    pointer,
    pointerJson,
  };
}

function collectReferencedApks(catalog: Catalog): Array<VerifyApkSpec> {
  const bySha = new Map<string, number>();

  for (const entry of catalog.entries) {
    if (entry.rehostMode !== "rehost" || entry.release === null) {
      continue;
    }
    for (const variant of entry.release.variants) {
      if (!bySha.has(variant.sha256)) {
        bySha.set(variant.sha256, variant.sizeBytes);
      }
    }
  }

  if (catalog.client !== null && !bySha.has(catalog.client.sha256)) {
    bySha.set(catalog.client.sha256, catalog.client.sizeBytes);
  }

  return [...bySha.entries()].map(([sha256, expectedSizeBytes]) => ({
    sha256,
    expectedSizeBytes,
  }));
}

function collectReferencedArtFiles(catalog: Catalog): Array<string> {
  const files = new Set<string>();

  for (const entry of catalog.entries) {
    addArtUrl(files, entry.tile.iconUrl);
    if (entry.featureUrl !== null) {
      addArtUrl(files, entry.featureUrl);
    }
    for (const shot of entry.screenshots) {
      addArtUrl(files, shot.thumbUrl);
      addArtUrl(files, shot.fullUrl);
    }
  }

  return [...files].sort();
}

function addArtUrl(target: Set<string>, url: string): void {
  if (url.startsWith(ART_URL_PREFIX)) {
    target.add(url.slice(ART_URL_PREFIX.length));
  }
}

function buildEntry(
  app: CompilerAppRow,
  rank: number,
  validCategoryIds: ReadonlySet<CategoryId>,
  activeCerts: ReadonlyArray<string>,
  releasesById: ReadonlyMap<number, CompilerReleaseRow>,
  packageReleases: ReadonlyArray<CompilerReleaseRow>,
  variantsByReleaseId: ReadonlyMap<number, Array<Variant>>,
  assets: GroupedAssets | undefined,
): Entry {
  if (assets?.iconUrl === undefined || assets.iconUrl === null) {
    throw new Error(
      `Published app "${app.package_name}" is missing an icon asset.`,
    );
  }

  const rehostMode = validateRehostMode(app.rehost_mode);
  const landing = buildLandingInfo(app, rehostMode);
  const allowedSigningCerts = rehostMode === "landing" ? [] : [...activeCerts];

  const approvedReleaseRow =
    app.approved_release_id === null
      ? null
      : (releasesById.get(app.approved_release_id) ?? null);

  const release = buildRelease(
    approvedReleaseRow,
    rehostMode,
    variantsByReleaseId,
  );
  const changelogs = buildChangelogs(packageReleases);

  return {
    packageName: app.package_name,
    slug: app.slug,
    rank,
    name: parseJsonLocalized(app.name_i18n, `${app.package_name}.name_i18n`),
    publisher: app.publisher,
    category: validateCategoryId(
      app.primary_category,
      validCategoryIds,
      app.package_name,
    ),
    searchTags: normalizeSearchTags(
      parseJsonStringArray(app.search_tags, `${app.package_name}.search_tags`),
    ),
    summary: parseJsonLocalized(
      app.summary_i18n,
      `${app.package_name}.summary_i18n`,
    ),
    description: parseJsonLocalizedStringArray(
      app.description_i18n,
      `${app.package_name}.description_i18n`,
    ),
    compatNotes:
      app.compat_notes_i18n === null
        ? null
        : parseJsonLocalizedStringArray(
            app.compat_notes_i18n,
            `${app.package_name}.compat_notes_i18n`,
          ),
    homepageUrl: app.homepage_url,
    rehostMode,
    landing,
    allowedSigningCerts,
    capabilities: parseJsonStringArray(
      app.capabilities,
      `${app.package_name}.capabilities`,
    ),
    tile: {
      iconUrl: assets.iconUrl,
      backdropColors: parseBackdropColors(
        app.backdrop_colors,
        app.package_name,
      ),
      backdropAngle: app.backdrop_angle,
      iconScale: app.icon_scale,
    },
    featureUrl: assets.featureUrl,
    screenshots: assets.screenshots,
    release,
    changelogs,
  };
}

function buildLandingInfo(
  app: CompilerAppRow,
  rehostMode: RehostMode,
): LandingInfo | null {
  switch (rehostMode) {
    case "rehost":
      return null;
    case "landing": {
      if (app.landing_reason_i18n === null || app.landing_url === null) {
        throw new Error(
          `Landing app "${app.package_name}" is missing landing_reason_i18n or landing_url.`,
        );
      }
      return {
        reason: parseJsonLocalized(
          app.landing_reason_i18n,
          `${app.package_name}.landing_reason_i18n`,
        ),
        url: app.landing_url,
      };
    }
    default:
      return assertNever(rehostMode);
  }
}

function buildRelease(
  row: CompilerReleaseRow | null,
  rehostMode: RehostMode,
  variantsByReleaseId: ReadonlyMap<number, Array<Variant>>,
): Release | null {
  if (row === null) {
    return null;
  }

  const variants =
    rehostMode === "landing"
      ? []
      : [...(variantsByReleaseId.get(row.id) ?? [])];

  return {
    versionCode: row.version_code,
    versionName: row.version_name,
    releasedAt: row.released_at,
    variantsAreUserChoice: row.variants_are_user_choice === 1,
    variants,
  };
}

function buildChangelogs(
  packageReleases: ReadonlyArray<CompilerReleaseRow>,
): Array<Changelog> {
  return [...packageReleases]
    .sort(compareReleaseRowsDesc)
    .slice(0, MAX_CHANGELOGS_PER_ENTRY)
    .map((row) => ({
      versionCode: row.version_code,
      versionName: row.version_name,
      releasedAt: row.released_at,
      notes:
        row.changelog_i18n === null
          ? { en: [] }
          : parseJsonLocalizedStringArray(
              row.changelog_i18n,
              `releases.${row.id}.changelog_i18n`,
            ),
    }));
}

function buildCategoryFrames(
  entries: ReadonlyArray<Entry>,
  categories: ReadonlyArray<RankableCategory>,
): Array<CategoryFrame> {
  const ordered = [...categories].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const frames: Array<CategoryFrame> = [];
  for (const category of ordered) {
    const matching: Array<string> = [];
    for (const entry of entries) {
      if (entry.category === category.id) {
        matching.push(entry.packageName);
      }
    }
    if (matching.length > 0) {
      frames.push({
        id: category.id,
        name: category.name,
        entries: matching,
      });
    }
  }
  return frames;
}

function parseCategoryRows(
  rows: ReadonlyArray<CompilerCategoryRow>,
): Array<RankableCategory> {
  const seen = new Set<string>();
  const categories: Array<RankableCategory> = [];
  for (const row of rows) {
    if (!isValidCategoryId(row.id)) {
      throw new Error(
        `Invalid category id "${row.id}": expected lowercase slug.`,
      );
    }
    if (seen.has(row.id)) {
      throw new Error(`Duplicate category id "${row.id}".`);
    }
    seen.add(row.id);
    categories.push({
      id: row.id,
      name: parseJsonLocalized(row.name_i18n, `categories.${row.id}.name_i18n`),
      sortOrder: row.sort_order,
    });
  }
  return categories;
}

function buildClientRelease(
  row: CompilerClientReleaseRow | null,
): ClientRelease | null {
  if (row === null) {
    return null;
  }
  return {
    versionCode: row.version_code,
    versionName: row.version_name,
    releasedAt: row.released_at,
    notes: parseJsonLocalizedStringArray(
      row.changelog_i18n,
      `client_releases.${row.version_code}.changelog_i18n`,
    ),
    sha256: row.sha256,
    sizeBytes: row.size_bytes,
    minSdk: row.min_sdk,
    upstreamUrl: row.upstream_url,
  };
}

function groupCertsByPackage(
  rows: ReadonlyArray<CompilerCertRow>,
): Map<string, Array<string>> {
  const map = new Map<string, Array<string>>();
  for (const row of rows) {
    const list = map.get(row.package_name);
    if (list) {
      list.push(row.sha256_fingerprint);
    } else {
      map.set(row.package_name, [row.sha256_fingerprint]);
    }
  }
  return map;
}

function groupReleasesByPackage(
  rows: ReadonlyArray<CompilerReleaseRow>,
): Map<string, Array<CompilerReleaseRow>> {
  const map = new Map<string, Array<CompilerReleaseRow>>();
  for (const row of rows) {
    const list = map.get(row.package_name);
    if (list) {
      list.push(row);
    } else {
      map.set(row.package_name, [row]);
    }
  }
  return map;
}

function indexReleasesById(
  rows: ReadonlyArray<CompilerReleaseRow>,
): Map<number, CompilerReleaseRow> {
  const map = new Map<number, CompilerReleaseRow>();
  for (const row of rows) {
    map.set(row.id, row);
  }
  return map;
}

function groupVariantsByReleaseId(
  rows: ReadonlyArray<CompilerVariantRow>,
): Map<number, Array<Variant>> {
  const map = new Map<number, Array<Variant>>();
  for (const row of rows) {
    const variant: Variant = {
      sha256: row.sha256,
      sizeBytes: row.size_bytes,
      abis: parseJsonStringArray(
        row.abis,
        `release_variants.${row.sha256}.abis`,
      ),
      minSdk: row.min_sdk,
      targetSdk: row.target_sdk,
      label:
        row.label_i18n === null
          ? null
          : parseJsonLocalized(
              row.label_i18n,
              `release_variants.${row.sha256}.label_i18n`,
            ),
      note:
        row.note_i18n === null
          ? null
          : parseJsonLocalized(
              row.note_i18n,
              `release_variants.${row.sha256}.note_i18n`,
            ),
      upstreamUrl: row.upstream_url,
    };
    const list = map.get(row.release_id);
    if (list) {
      list.push(variant);
    } else {
      map.set(row.release_id, [variant]);
    }
  }
  return map;
}

function groupAssetsByPackage(
  rows: ReadonlyArray<CompilerAssetRow>,
): Map<string, GroupedAssets> {
  const map = new Map<string, GroupedAssets>();
  const sorted = [...rows].sort((a, b) => a.sort_order - b.sort_order);

  for (const row of sorted) {
    let grouped = map.get(row.package_name);
    if (!grouped) {
      grouped = { iconUrl: null, featureUrl: null, screenshots: [] };
      map.set(row.package_name, grouped);
    }

    const fullUrl = formatArtUrl(row.webp_sha256);
    switch (row.kind) {
      case "icon":
        if (grouped.iconUrl === null) {
          grouped.iconUrl = fullUrl;
        }
        break;
      case "feature":
        if (grouped.featureUrl === null) {
          grouped.featureUrl = fullUrl;
        }
        break;
      case "screenshot": {
        const thumbUrl =
          row.thumb_webp_sha256 === null
            ? fullUrl
            : formatArtUrl(row.thumb_webp_sha256);
        grouped.screenshots.push({
          thumbUrl,
          fullUrl,
          width: row.width,
          height: row.height,
        });
        break;
      }
      default:
        assertNever(row.kind);
    }
  }

  return map;
}

function formatArtUrl(assetRef: string): string {
  if (ART_FILENAME_PATTERN.test(assetRef)) {
    return `${ART_URL_PREFIX}${assetRef}`;
  }
  if (SHA256_HEX_PATTERN.test(assetRef)) {
    return `${ART_URL_PREFIX}${assetRef}.webp`;
  }
  throw new Error(
    `Invalid app_assets reference "${assetRef}": expected 64-char lowercase hex sha256 or <sha256>.(webp|png|jpg|jpeg).`,
  );
}

function compareAppRows(a: CompilerAppRow, b: CompilerAppRow): number {
  if (a.editorial_pin !== null && b.editorial_pin === null) {
    return -1;
  }
  if (a.editorial_pin === null && b.editorial_pin !== null) {
    return 1;
  }
  if (
    a.editorial_pin !== null &&
    b.editorial_pin !== null &&
    a.editorial_pin !== b.editorial_pin
  ) {
    return a.editorial_pin - b.editorial_pin;
  }
  const starBonusA = computeGitHubStarBonus(a.github_stars ?? null, 0);
  const starBonusB = computeGitHubStarBonus(b.github_stars ?? null, 0);
  if (starBonusB !== starBonusA) {
    return starBonusB - starBonusA;
  }
  if (a.seed_rank !== b.seed_rank) {
    return a.seed_rank - b.seed_rank;
  }
  return a.slug.localeCompare(b.slug);
}

function compareReleaseRowsDesc(
  a: CompilerReleaseRow,
  b: CompilerReleaseRow,
): number {
  if (a.version_code !== null && b.version_code === null) {
    return -1;
  }
  if (a.version_code === null && b.version_code !== null) {
    return 1;
  }
  if (
    a.version_code !== null &&
    b.version_code !== null &&
    a.version_code !== b.version_code
  ) {
    return b.version_code - a.version_code;
  }
  if (a.released_at !== b.released_at) {
    return b.released_at.localeCompare(a.released_at);
  }
  return b.id - a.id;
}

function parseBackdropColors(
  raw: string,
  packageName: string,
): [string] | [string, string] {
  const parsed = parseJsonStringArray(raw, `${packageName}.backdrop_colors`);
  if (parsed.length === 1) {
    return [parsed[0]];
  }
  if (parsed.length === 2) {
    return [parsed[0], parsed[1]];
  }
  throw new Error(
    `Invalid backdrop_colors for "${packageName}": expected 1 or 2 colors, got ${parsed.length}.`,
  );
}

function validateCategoryId(
  value: CategoryId,
  validCategoryIds: ReadonlySet<CategoryId>,
  packageName: string,
): CategoryId {
  if (!isValidCategoryId(value) || !validCategoryIds.has(value)) {
    throw new Error(
      `App "${packageName}" references unknown category "${value}".`,
    );
  }
  return value;
}

function validateRehostMode(value: RehostMode): RehostMode {
  switch (value) {
    case "rehost":
    case "landing":
      return value;
    default:
      return assertNever(value);
  }
}

function parseJsonValue(raw: string, context: string): JsonValue {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse JSON for ${context}: ${message}`, {
      cause: error,
    });
  }
  if (!isJsonValue(parsed)) {
    throw new Error(`Invalid JSON value for ${context}.`);
  }
  return parsed;
}

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }
  if (typeof value === "object") {
    return Object.values(value).every(isJsonValue);
  }
  return false;
}

function parseJsonStringArray(raw: string, context: string): Array<string> {
  const parsed = parseJsonValue(raw, context);
  if (!isStringArray(parsed)) {
    throw new Error(`Expected string array JSON for ${context}.`);
  }
  return parsed;
}

function parseJsonLocalized(raw: string, context: string): Localized {
  const parsed = parseJsonValue(raw, context);
  if (!isJsonObject(parsed)) {
    throw new Error(`Expected localized object JSON for ${context}.`);
  }
  const enValue = parsed.en;
  if (typeof enValue !== "string") {
    throw new Error(`Expected localized string "en" for ${context}.`);
  }
  const result: Localized = { en: enValue };
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") {
      throw new Error(`Expected localized string "${key}" for ${context}.`);
    }
    result[key] = value;
  }
  return result;
}

function parseJsonLocalizedStringArray(
  raw: string,
  context: string,
): Localized<Array<string>> {
  const parsed = parseJsonValue(raw, context);
  if (!isJsonObject(parsed)) {
    throw new Error(`Expected localized array object JSON for ${context}.`);
  }
  const enValue = parsed.en;
  if (!isStringArray(enValue)) {
    throw new Error(`Expected localized string array "en" for ${context}.`);
  }
  const result: Localized<Array<string>> = { en: enValue };
  for (const [key, value] of Object.entries(parsed)) {
    if (!isStringArray(value)) {
      throw new Error(
        `Expected localized string array "${key}" for ${context}.`,
      );
    }
    result[key] = value;
  }
  return result;
}

function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: JsonValue): value is Array<string> {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
