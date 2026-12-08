import type {
  PublishCompletionRow,
  PublishInstallFailureRow,
  PublishReleaseRow,
  PublishVariantRow,
} from "./admin-api";
import { WARM_MIN_CUMULATIVE_INSTALLS } from "./ranking";
import type {
  Catalog,
  CategoryId,
  DownloadIntent,
  Entry,
  InstallFailureReason,
  Tile,
} from "./types";

export const STATS_SUPPRESSION_THRESHOLD = 5;
export const STATS_SUPPRESSED_LABEL = "<5" as const;
export const STATS_CHART_WEEKS = 12;

const MS_PER_DAY = 86_400_000;
const DAYS_IN_7D_WINDOW = 7;
const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const STATS_PAGE_CSS = `
:root {
  --ts-wall-top: #f3f5f9;
  --ts-wall-bottom: #dfe4ec;
  --ts-wall-stripe: rgba(40, 52, 80, 0.035);
  --ts-card: #ffffff;
  --ts-card-shadow: 0 1px 0 rgba(255, 255, 255, 0.9) inset, 0 6px 18px rgba(40, 52, 80, 0.1);
  --ts-chip: rgba(40, 52, 80, 0.07);
  --ts-ink: #1d2230;
  --ts-ink-2: #5a6274;
  --ts-ink-3: #8c93a3;
  --ts-hairline: rgba(40, 52, 80, 0.1);
  --ts-accent: #ff7a1a;
  --ts-accent-soft: rgba(255, 122, 26, 0.32);
  --ts-font: 'M PLUS Rounded 1c', 'Nunito', system-ui, -apple-system, sans-serif;
  --ts-r-card: 16px;
  --ts-r-pill: 999px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --ts-wall-top: #1a1d26;
    --ts-wall-bottom: #10121a;
    --ts-wall-stripe: rgba(255, 255, 255, 0.025);
    --ts-card: #232733;
    --ts-card-shadow: 0 1px 0 rgba(255, 255, 255, 0.06) inset, 0 8px 22px rgba(0, 0, 0, 0.35);
    --ts-chip: rgba(255, 255, 255, 0.08);
    --ts-ink: #f2f4f8;
    --ts-ink-2: #aab1c0;
    --ts-ink-3: #727a8c;
    --ts-hairline: rgba(255, 255, 255, 0.08);
  }
}

* { box-sizing: border-box; }

body {
  margin: 0;
  min-height: 100vh;
  color: var(--ts-ink);
  font-family: var(--ts-font);
  font-weight: 500;
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
  background:
    repeating-linear-gradient(135deg, var(--ts-wall-stripe) 0 2px, transparent 2px 9px),
    linear-gradient(180deg, var(--ts-wall-top), var(--ts-wall-bottom));
}

a { color: var(--ts-accent); }

.ts-root.ts-web {
  display: grid;
  gap: 16px;
  max-width: 1100px;
  margin: 0 auto;
  padding: 28px 24px 40px;
}

.ts-web__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}

.ts-logo {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: linear-gradient(160deg, #ff9a3d 0%, var(--ts-accent) 60%, #f05f00 100%);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.45) inset, 0 2px 6px var(--ts-accent-soft);
  color: #fff;
  font-size: 28px;
  font-weight: 900;
  line-height: 1;
  letter-spacing: -0.04em;
}

.ts-web__title {
  margin: 0 0 2px;
  font-size: 26px;
  font-weight: 900;
  letter-spacing: -0.015em;
}

.ts-row__desc {
  margin: 2px 0 0;
  color: var(--ts-ink-2);
  font-size: 13px;
}

.ts-topbar__spacer { flex: 1; }

.ts-chip {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 12px;
  border-radius: var(--ts-r-pill);
  background: var(--ts-chip);
  color: var(--ts-ink-2);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.ts-web__totals {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.ts-card {
  min-width: 0;
  padding: 14px 16px;
  border-radius: var(--ts-r-card);
  background: var(--ts-card);
  box-shadow: var(--ts-card-shadow);
}

.ts-card h3 {
  margin: 0 0 8px;
  font-size: 11.5px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ts-ink-3);
}

.ts-card p {
  margin: 0 0 8px;
  line-height: 1.5;
}

.ts-card p:last-child { margin-bottom: 0; }

.ts-card ul {
  margin: 0;
  padding-left: 16px;
  line-height: 1.6;
}

.ts-card__lead { font-weight: 700; }

.ts-web__total p {
  margin: 0;
  font-size: 28px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}

.ts-web__body {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
  align-items: start;
  gap: 12px;
}

.ts-web__side {
  display: grid;
  gap: 12px;
}

.ts-web__table { overflow-x: auto; }

.ts-web__table table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.ts-web__table th {
  padding: 6px 8px;
  color: var(--ts-ink-3);
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-align: left;
  text-transform: uppercase;
}

.ts-web__table td {
  padding: 6px 8px;
  border-top: 1px solid var(--ts-hairline);
  font-weight: 700;
}

.ts-web__table .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ts-web__table .rank,
.muted { color: var(--ts-ink-3); }

.ts-web__app {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.ts-tile.ts-web__tile {
  position: relative;
  display: inline-block;
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--ts-tile-bg, #ccc);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.28) inset, 0 2px 5px rgba(20, 28, 48, 0.16);
}

.ts-tile__clip {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
}

.ts-tile__art {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  transform: scale(var(--ts-tile-scale, 1));
}

.ts-web__bar {
  display: inline-block;
  width: 70px;
  height: 6px;
  margin-right: 10px;
  overflow: hidden;
  border-radius: var(--ts-r-pill);
  background: var(--ts-chip);
  vertical-align: middle;
}

.ts-web__bar > span {
  display: block;
  height: 100%;
  background: var(--ts-accent);
}

.ts-policy p { font-size: 12px; }

.ts-policy__cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin: 4px 0 8px;
}

.ts-policy__head {
  margin: 0 0 4px;
  color: var(--ts-ink);
  font-weight: 800;
}

.ts-policy ul,
.ts-not-counted-list {
  font-size: 12px;
  line-height: 1.5;
}

.ts-not-counted-list {
  margin-top: 8px;
  color: var(--ts-ink-2);
}

@media (max-width: 820px) {
  .ts-web__body { grid-template-columns: 1fr; }
  .ts-web__totals { grid-template-columns: 1fr; }
}
`.trim();

export type StatCount = number | typeof STATS_SUPPRESSED_LABEL;
export type FailureReasonFamily = "source" | "user" | "compat" | "installer";

export interface StatsWindow {
  startUtcDay: string;
  endUtcDay: string;
}

export interface StatsCategoryMeta {
  id: CategoryId;
  name: string;
}

export interface StatsTotals {
  last7Days: number;
  allTime: number;
  failuresLast7Days: number;
  failuresAllTime: number;
  apps: number;
}

export interface StatsAppVariantSummary {
  sha256: string;
  versionCode: number | null;
  versionName: string;
  releasedAt: string;
  abis: Array<string>;
  label: string | null;
  sizeBytes: number;
  current: boolean;
  installs: StatCount;
  updates: StatCount;
  unknown: StatCount;
  total: StatCount;
}

export interface StatsAppRow {
  packageName: string;
  slug: string;
  name: string;
  category: CategoryId;
  categoryName: string;
  rank: number;
  tile: Tile;
  isWarm: boolean;
  installs7d: StatCount;
  updates7d: StatCount;
  allTime: StatCount;
  failures7d: StatCount;
  failuresAllTime: StatCount;
  variants: Array<StatsAppVariantSummary>;
}

export interface StatsNotCountedApp {
  packageName: string;
  slug: string;
  name: string;
  reason: string;
}

export interface StatsWeeklySeriesRow {
  weekStartUtcDay: string;
  packageName: string;
  versionCode: number | null;
  versionName: string;
  variantSha256: string;
  install: StatCount;
  update: StatCount;
  unknown: StatCount;
}

export interface StatsFailureReasonRow {
  reason: InstallFailureReason;
  last7Days: StatCount;
  allTime: StatCount;
}

export interface StatsFailureWeeklySeriesRow {
  weekStartUtcDay: string;
  packageName: string;
  versionCode: number | null;
  versionName: string;
  variantSha256: string;
  intent: DownloadIntent;
  reason: InstallFailureReason;
  androidRelease: string;
  sdkInt: number;
  buildInfo: string;
  count: StatCount;
}

export interface StatsDocument {
  generatedAt: string;
  window7d: StatsWindow;
  suppressionThreshold: typeof STATS_SUPPRESSION_THRESHOLD;
  categories: Array<StatsCategoryMeta>;
  weeks: Array<string>;
  totals: StatsTotals;
  rows: Array<StatsAppRow>;
  notCounted: Array<StatsNotCountedApp>;
  weeklySeries: Array<StatsWeeklySeriesRow>;
  failuresByReason: Array<StatsFailureReasonRow>;
  failureWeeklySeries: Array<StatsFailureWeeklySeriesRow>;
}

export interface BuildStatsInput {
  catalog: Catalog;
  releases: ReadonlyArray<PublishReleaseRow>;
  variants: ReadonlyArray<PublishVariantRow>;
  completions: ReadonlyArray<PublishCompletionRow>;
  installFailures?: ReadonlyArray<PublishInstallFailureRow>;
  /** Override generatedAt (ISO timestamp); defaults to catalog.generatedAt. */
  generatedAt?: string;
  /** Optional warm-state map computed by ranking logic. */
  warmByPackage?: ReadonlyMap<string, boolean>;
}

export interface StatsArtifacts {
  document: StatsDocument;
  statsJson: string;
  statsHtml: string;
}

interface VariantMeta {
  packageName: string;
  versionCode: number | null;
  versionName: string;
  releasedAt: string;
  abis: Array<string>;
  label: string | null;
  sizeBytes: number;
  current: boolean;
  sha256: string;
}

interface RawVariantCounts {
  install: number;
  update: number;
  unknown: number;
}

interface RawAppCounts {
  installs7d: number;
  updates7d: number;
  allTime: number;
  failures7d: number;
  failuresAllTime: number;
}

interface RawFailureReasonCounts {
  last7Days: number;
  allTime: number;
}

interface RawWeeklyBucket {
  weekStartUtcDay: string;
  packageName: string;
  versionCode: number | null;
  versionName: string;
  variantSha256: string;
  install: number;
  update: number;
  unknown: number;
}

interface RawFailureWeeklyBucket {
  weekStartUtcDay: string;
  packageName: string;
  versionCode: number | null;
  versionName: string;
  variantSha256: string;
  intent: DownloadIntent;
  reason: InstallFailureReason;
  androidRelease: string;
  sdkInt: number;
  buildInfo: string;
  count: number;
}

export function buildStatsArtifacts(input: BuildStatsInput): StatsArtifacts {
  const document = buildStatsDocument(input);
  const statsJson = JSON.stringify(document, null, 2);
  const statsHtml = renderStatsHtml(document, input.catalog);
  return { document, statsJson, statsHtml };
}

export function buildStatsDocument(input: BuildStatsInput): StatsDocument {
  const generatedAt = input.generatedAt ?? input.catalog.generatedAt;
  const todayIndex = parseUtcDayIndex(generatedAt);
  const windowEndIndex = todayIndex - 1;
  const windowStartIndex = todayIndex - DAYS_IN_7D_WINDOW;
  const weeks = buildRecentUtcWeeks(todayIndex, STATS_CHART_WEEKS);
  const recentWeekSet = new Set<string>(weeks);

  const categories: Array<StatsCategoryMeta> = input.catalog.categories.map(
    (category) => ({
      id: category.id,
      name: category.name.en,
    }),
  );
  const categoryNameById = new Map<CategoryId, string>();
  for (const category of categories) {
    categoryNameById.set(category.id, category.name);
  }

  const releaseById = new Map<number, PublishReleaseRow>();
  for (const release of input.releases) {
    releaseById.set(release.id, release);
  }

  const variantMetaBySha = new Map<string, VariantMeta>();
  const variantsByPackage = new Map<string, Array<VariantMeta>>();
  for (const variant of input.variants) {
    const release = releaseById.get(variant.release_id);
    if (!release) {
      continue;
    }
    const meta: VariantMeta = {
      packageName: release.package_name,
      versionCode: release.version_code,
      versionName: release.version_name,
      releasedAt: release.released_at,
      abis: parseVariantAbis(variant.abis),
      label: parseVariantLabel(variant.label_i18n),
      sizeBytes: variant.size_bytes,
      current: release.state === "approved",
      sha256: variant.sha256,
    };
    variantMetaBySha.set(variant.sha256, meta);
    const list = variantsByPackage.get(release.package_name);
    if (list) {
      list.push(meta);
    } else {
      variantsByPackage.set(release.package_name, [meta]);
    }
  }

  const countsByPackage = new Map<string, RawAppCounts>();
  const variantCounts12w = new Map<string, RawVariantCounts>();
  const weeklyBuckets = new Map<string, RawWeeklyBucket>();
  const failureCountsByReason = new Map<
    InstallFailureReason,
    RawFailureReasonCounts
  >();
  const failureWeeklyBuckets = new Map<string, RawFailureWeeklyBucket>();

  for (const row of input.completions) {
    if (row.n <= 0) {
      continue;
    }
    const meta = variantMetaBySha.get(row.sha256);
    if (!meta) {
      continue;
    }
    const dayIndex = parseUtcDayIndex(row.utc_day);
    if (dayIndex > todayIndex) {
      continue;
    }

    let pkgCounts = countsByPackage.get(meta.packageName);
    if (!pkgCounts) {
      pkgCounts = {
        installs7d: 0,
        updates7d: 0,
        allTime: 0,
        failures7d: 0,
        failuresAllTime: 0,
      };
      countsByPackage.set(meta.packageName, pkgCounts);
    }

    pkgCounts.allTime += row.n;
    const inWindow = dayIndex >= windowStartIndex && dayIndex <= windowEndIndex;
    if (inWindow) {
      switch (row.intent) {
        case "install":
          pkgCounts.installs7d += row.n;
          break;
        case "update":
          pkgCounts.updates7d += row.n;
          break;
        case "unknown":
          break;
        default:
          assertNever(row.intent);
      }
    }

    const weekStartUtcDay = mondayOfUtcDayIndex(dayIndex);
    if (recentWeekSet.has(weekStartUtcDay)) {
      let vc = variantCounts12w.get(row.sha256);
      if (!vc) {
        vc = { install: 0, update: 0, unknown: 0 };
        variantCounts12w.set(row.sha256, vc);
      }
      switch (row.intent) {
        case "install":
          vc.install += row.n;
          break;
        case "update":
          vc.update += row.n;
          break;
        case "unknown":
          vc.unknown += row.n;
          break;
        default:
          assertNever(row.intent);
      }
    }

    const bucketKey = `${weekStartUtcDay}|${meta.packageName}|${row.sha256}`;
    let bucket = weeklyBuckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        weekStartUtcDay,
        packageName: meta.packageName,
        versionCode: meta.versionCode,
        versionName: meta.versionName,
        variantSha256: row.sha256,
        install: 0,
        update: 0,
        unknown: 0,
      };
      weeklyBuckets.set(bucketKey, bucket);
    }

    switch (row.intent) {
      case "install":
        bucket.install += row.n;
        break;
      case "update":
        bucket.update += row.n;
        break;
      case "unknown":
        bucket.unknown += row.n;
        break;
      default:
        assertNever(row.intent);
    }
  }

  for (const row of input.installFailures ?? []) {
    if (row.n <= 0) {
      continue;
    }
    const dayIndex = parseUtcDayIndex(row.utc_day);
    if (dayIndex > todayIndex) {
      continue;
    }
    const meta = row.sha256 ? variantMetaBySha.get(row.sha256) : undefined;
    const packageName = meta?.packageName ?? row.package_name;

    let pkgCounts = countsByPackage.get(packageName);
    if (!pkgCounts) {
      pkgCounts = {
        installs7d: 0,
        updates7d: 0,
        allTime: 0,
        failures7d: 0,
        failuresAllTime: 0,
      };
      countsByPackage.set(packageName, pkgCounts);
    }

    const inWindow = dayIndex >= windowStartIndex && dayIndex <= windowEndIndex;
    pkgCounts.failuresAllTime += row.n;
    if (inWindow) {
      pkgCounts.failures7d += row.n;
    }

    let reasonCounts = failureCountsByReason.get(row.reason);
    if (!reasonCounts) {
      reasonCounts = { last7Days: 0, allTime: 0 };
      failureCountsByReason.set(row.reason, reasonCounts);
    }
    reasonCounts.allTime += row.n;
    if (inWindow) {
      reasonCounts.last7Days += row.n;
    }

    const weekStartUtcDay = mondayOfUtcDayIndex(dayIndex);
    const bucketKey = [
      weekStartUtcDay,
      packageName,
      row.sha256,
      row.intent,
      row.reason,
      row.android_release,
      String(row.sdk_int),
      row.build_info,
    ].join("|");
    let bucket = failureWeeklyBuckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        weekStartUtcDay,
        packageName,
        versionCode: meta?.versionCode ?? null,
        versionName: meta?.versionName ?? "",
        variantSha256: row.sha256,
        intent: row.intent,
        reason: row.reason,
        androidRelease: row.android_release,
        sdkInt: row.sdk_int,
        buildInfo: row.build_info,
        count: 0,
      };
      failureWeeklyBuckets.set(bucketKey, bucket);
    }
    bucket.count += row.n;
  }

  const rows: Array<StatsAppRow> = [];
  const notCounted: Array<StatsNotCountedApp> = [];
  let totalLast7Days = 0;
  let totalAllTime = 0;
  let totalFailuresLast7Days = 0;
  let totalFailuresAllTime = 0;

  for (const entry of input.catalog.entries) {
    switch (entry.rehostMode) {
      case "landing": {
        notCounted.push({
          packageName: entry.packageName,
          slug: entry.slug,
          name: entry.name.en,
          reason: entry.landing?.reason.en ?? "",
        });
        break;
      }
      case "rehost": {
        const raw = countsByPackage.get(entry.packageName) ?? {
          installs7d: 0,
          updates7d: 0,
          allTime: 0,
          failures7d: 0,
          failuresAllTime: 0,
        };
        const installs7d = suppressCount(raw.installs7d);
        const updates7d = suppressCount(raw.updates7d);
        const allTime = suppressCount(raw.allTime);
        const failures7d = suppressCount(raw.failures7d);
        const failuresAllTime = suppressCount(raw.failuresAllTime);

        totalLast7Days += shownNumericValue(installs7d);
        totalLast7Days += shownNumericValue(updates7d);
        totalAllTime += shownNumericValue(allTime);
        totalFailuresLast7Days += shownNumericValue(failures7d);
        totalFailuresAllTime += shownNumericValue(failuresAllTime);

        const packageVariants = (variantsByPackage.get(entry.packageName) ?? [])
          .slice()
          .sort(compareVariantMeta)
          .map((meta): StatsAppVariantSummary => {
            const vc = variantCounts12w.get(meta.sha256) ?? {
              install: 0,
              update: 0,
              unknown: 0,
            };
            const totalRaw = vc.install + vc.update + vc.unknown;
            return {
              sha256: meta.sha256,
              versionCode: meta.versionCode,
              versionName: meta.versionName,
              releasedAt: meta.releasedAt,
              abis: meta.abis,
              label: meta.label,
              sizeBytes: meta.sizeBytes,
              current: meta.current,
              installs: suppressCount(vc.install),
              updates: suppressCount(vc.update),
              unknown: suppressCount(vc.unknown),
              total: suppressCount(totalRaw),
            };
          });

        const isWarm =
          input.warmByPackage?.get(entry.packageName) ??
          raw.allTime >= WARM_MIN_CUMULATIVE_INSTALLS;

        rows.push({
          packageName: entry.packageName,
          slug: entry.slug,
          name: entry.name.en,
          category: entry.category,
          categoryName: categoryNameById.get(entry.category) ?? entry.category,
          rank: entry.rank,
          tile: entry.tile,
          isWarm,
          installs7d,
          updates7d,
          allTime,
          failures7d,
          failuresAllTime,
          variants: packageVariants,
        });
        break;
      }
      default:
        assertNever(entry.rehostMode);
    }
  }

  const weeklySeries: Array<StatsWeeklySeriesRow> = [...weeklyBuckets.values()]
    .sort(compareWeeklyBuckets)
    .map((bucket) => ({
      weekStartUtcDay: bucket.weekStartUtcDay,
      packageName: bucket.packageName,
      versionCode: bucket.versionCode,
      versionName: bucket.versionName,
      variantSha256: bucket.variantSha256,
      install: suppressCount(bucket.install),
      update: suppressCount(bucket.update),
      unknown: suppressCount(bucket.unknown),
    }));

  const failuresByReason: Array<StatsFailureReasonRow> = [
    ...failureCountsByReason.entries(),
  ]
    .map(([reason, counts]) => ({
      reason,
      last7Days: suppressCount(counts.last7Days),
      allTime: suppressCount(counts.allTime),
    }))
    .sort(compareFailureReasonRows);

  const failureWeeklySeries: Array<StatsFailureWeeklySeriesRow> = [
    ...failureWeeklyBuckets.values(),
  ]
    .sort(compareFailureWeeklyBuckets)
    .map((bucket) => ({
      weekStartUtcDay: bucket.weekStartUtcDay,
      packageName: bucket.packageName,
      versionCode: bucket.versionCode,
      versionName: bucket.versionName,
      variantSha256: bucket.variantSha256,
      intent: bucket.intent,
      reason: bucket.reason,
      androidRelease: bucket.androidRelease,
      sdkInt: bucket.sdkInt,
      buildInfo: bucket.buildInfo,
      count: suppressCount(bucket.count),
    }));

  return {
    generatedAt,
    window7d: {
      startUtcDay: formatUtcDayFromIndex(windowStartIndex),
      endUtcDay: formatUtcDayFromIndex(windowEndIndex),
    },
    suppressionThreshold: STATS_SUPPRESSION_THRESHOLD,
    categories,
    weeks,
    totals: {
      last7Days: totalLast7Days,
      allTime: totalAllTime,
      failuresLast7Days: totalFailuresLast7Days,
      failuresAllTime: totalFailuresAllTime,
      apps: rows.length,
    },
    rows,
    notCounted,
    weeklySeries,
    failuresByReason,
    failureWeeklySeries,
  };
}

export function renderStatsHtml(doc: StatsDocument, catalog: Catalog): string {
  const entryByPackage = new Map<string, Entry>();
  for (const entry of catalog.entries) {
    entryByPackage.set(entry.packageName, entry);
  }
  const categoryNameById = new Map<CategoryId, string>();
  for (const category of catalog.categories) {
    categoryNameById.set(category.id, category.name.en);
  }

  let peakInstalls = 0;
  for (const row of doc.rows) {
    const shown = shownNumericValue(row.installs7d);
    if (shown > peakInstalls) {
      peakInstalls = shown;
    }
  }

  const updatedChip = `Updated daily · ${formatHumanUtcDate(doc.generatedAt)} UTC`;

  const tableRowsHtml =
    doc.rows.length === 0
      ? `<tr><td colspan="7" class="muted">No rehosted apps published yet.</td></tr>`
      : doc.rows
          .map((row) => {
            const entry = entryByPackage.get(row.packageName);
            const categoryLabel =
              categoryNameById.get(row.category) ?? row.category;
            const shownInstalls = shownNumericValue(row.installs7d);
            const barWidthPct =
              peakInstalls > 0 ? (shownInstalls / peakInstalls) * 100 : 0;
            const tileHtml = entry ? renderMiniTile(entry.tile) : "";
            return `<tr>
  <td class="rank">${row.rank}</td>
  <td><span class="ts-web__app">${tileHtml}${escapeHtml(row.name)}</span></td>
  <td class="muted">${escapeHtml(categoryLabel)}</td>
  <td class="num"><span class="ts-web__bar"><span style="width:${barWidthPct.toFixed(2)}%"></span></span>${formatStatCountHtml(row.installs7d)}</td>
  <td class="num muted">${formatStatCountHtml(row.updates7d)}</td>
  <td class="num muted">${formatStatCountHtml(row.failures7d)}</td>
  <td class="num">${formatStatCountHtml(row.allTime)}</td>
</tr>`;
          })
          .join("\n");

  const failureReasonsCardHtml =
    doc.failuresByReason.length === 0
      ? ""
      : `<section class="ts-card ts-web__table">
          <h3>Install failures by reason</h3>
          <table>
            <thead>
              <tr>
                <th>Reason</th>
                <th class="num">7 days</th>
                <th class="num">All time</th>
              </tr>
            </thead>
            <tbody>
${doc.failuresByReason
  .map(
    (item) => `<tr>
  <td>${escapeHtml(formatFailureReasonLabel(item.reason))}</td>
  <td class="num muted">${formatStatCountHtml(item.last7Days)}</td>
  <td class="num">${formatStatCountHtml(item.allTime)}</td>
</tr>`,
  )
  .join("\n")}
            </tbody>
          </table>
        </section>`;

  const notCountedListHtml =
    doc.notCounted.length === 0
      ? ""
      : `<ul class="ts-not-counted-list">${doc.notCounted
          .map((app) => `<li>${escapeHtml(app.name)}</li>`)
          .join("")}</ul>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>tShop download counts</title>
  <style>
${STATS_PAGE_CSS}
  </style>
</head>
<body>
  <main class="ts-root ts-web">
    <header class="ts-web__head">
      <span class="ts-logo ts-logo--big" aria-hidden="true">t</span>
      <div>
        <h1 class="ts-web__title">tShop download counts</h1>
        <p class="ts-row__desc">Completed APK downloads and anonymized install failure counts from tShop. This page is the whole dataset.</p>
      </div>
      <span class="ts-topbar__spacer"></span>
      <span class="ts-chip">${escapeHtml(updatedChip)}</span>
    </header>

    <div class="ts-web__totals">
      <div class="ts-card ts-web__total">
        <h3>Last 7 days</h3>
        <p>${formatNumber(doc.totals.last7Days)}</p>
      </div>
      <div class="ts-card ts-web__total">
        <h3>All time</h3>
        <p>${formatNumber(doc.totals.allTime)}</p>
      </div>
      <div class="ts-card ts-web__total">
        <h3>Failed installs · 7d</h3>
        <p>${formatNumber(doc.totals.failuresLast7Days)}</p>
      </div>
      <div class="ts-card ts-web__total">
        <h3>Apps</h3>
        <p>${formatNumber(doc.totals.apps)}</p>
      </div>
    </div>

    <div class="ts-web__body">
      <section class="ts-card ts-web__table">
        <h3>Popularity order, as shipped in the catalog</h3>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>App</th>
              <th>Category</th>
              <th class="num">Installs · 7 days</th>
              <th class="num">Updates · 7 days</th>
              <th class="num">Failed · 7d</th>
              <th class="num">All time</th>
            </tr>
          </thead>
          <tbody>
${tableRowsHtml}
          </tbody>
        </table>
      </section>

      <aside class="ts-web__side">
        ${failureReasonsCardHtml}

        <section class="ts-card ts-policy">
          <h3>What tShop knows about you</h3>
          <p class="ts-card__lead">tShop counts completed APK downloads and anonymized install failures. No account, no device identifier, no crash reporter, no third-party SDK phoning home.</p>
          <div class="ts-policy__cols">
            <div>
              <p class="ts-policy__head">Kept, per day</p>
              <ul>
                <li>App, version and APK variant fetched</li>
                <li>Whether it was an install or an update</li>
                <li>On failed installs: failure reason, Android OS version, and coarse build info</li>
                <li>UTC day and a count</li>
              </ul>
            </div>
            <div>
              <p class="ts-policy__head">Never kept</p>
              <ul>
                <li>IP address or user-agent</li>
                <li>Device or advertising IDs</li>
                <li>Your other apps, searches, browsing</li>
                <li>Successful install confirmations</li>
              </ul>
            </div>
          </div>
          <p>Everyone sees the same public page. Privacy Mode fetches from the publisher and sends no analytics at all.</p>
          <p class="muted">“Completed” means piped to Cloudflare’s edge. Counts are approximate and cover ${escapeHtml(doc.window7d.startUtcDay)} through ${escapeHtml(doc.window7d.endUtcDay)} UTC for the 7-day window. <a href="/stats/stats.json">Download raw stats.json</a>.</p>
        </section>

        <section class="ts-card">
          <h3>How the order works</h3>
          <p>Installs count fully and updates count a quarter, smoothed over about a week, so frequent releases don’t push an app up. New apps start at a position the curators pick until they have two weeks of downloads. Counts from 1 to 4 show as “&lt;5” and are left out of the totals.</p>
        </section>

        <section class="ts-card">
          <h3>Not counted</h3>
          <p>Publisher-only apps (tShop never serves them) and Privacy Mode downloads (they go straight to the publisher with failure reporting disabled).</p>
          ${notCountedListHtml}
        </section>
      </aside>
    </div>
  </main>
</body>
</html>
`;
}

export function suppressCount(value: number): StatCount {
  if (value >= 1 && value < STATS_SUPPRESSION_THRESHOLD) {
    return STATS_SUPPRESSED_LABEL;
  }
  return value;
}

function shownNumericValue(value: StatCount): number {
  return typeof value === "number" ? value : 0;
}

function formatStatCountHtml(value: StatCount): string {
  if (value === STATS_SUPPRESSED_LABEL) {
    return "&lt;5";
  }
  return formatNumber(value);
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

function renderMiniTile(tile: Tile): string {
  const backdrop =
    tile.backdropColors.length === 2
      ? `linear-gradient(${tile.backdropAngle}deg, ${tile.backdropColors[0]} 0%, ${tile.backdropColors[1]} 100%)`
      : tile.backdropColors[0];
  const style = `--ts-tile-bg:${escapeHtml(backdrop)};--ts-tile-scale:${tile.iconScale}`;
  return `<span class="ts-tile ts-web__tile" style="${style}"><span class="ts-tile__clip"><img class="ts-tile__art" src="${escapeHtml(tile.iconUrl)}" alt="" loading="lazy" /></span></span>`;
}

function formatHumanUtcDate(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp.slice(0, 10);
  }
  const day = parsed.getUTCDate();
  const month = MONTH_ABBREVIATIONS[parsed.getUTCMonth()];
  const year = parsed.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

function parseUtcDayIndex(dateOrIso: string): number {
  const datePart = dateOrIso.slice(0, 10);
  const ms = Date.parse(`${datePart}T00:00:00Z`);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid UTC date or timestamp: "${dateOrIso}".`);
  }
  return Math.floor(ms / MS_PER_DAY);
}

function formatUtcDayFromIndex(dayIndex: number): string {
  return new Date(dayIndex * MS_PER_DAY).toISOString().slice(0, 10);
}

function mondayOfUtcDayIndex(dayIndex: number): string {
  // 1970-01-01 was a Thursday (dayOfWeek = 3 when Monday = 0).
  const dayOfWeekMondayZero = (((dayIndex + 3) % 7) + 7) % 7;
  return formatUtcDayFromIndex(dayIndex - dayOfWeekMondayZero);
}

function compareWeeklyBuckets(a: RawWeeklyBucket, b: RawWeeklyBucket): number {
  if (a.weekStartUtcDay !== b.weekStartUtcDay) {
    return b.weekStartUtcDay.localeCompare(a.weekStartUtcDay);
  }
  if (a.packageName !== b.packageName) {
    return a.packageName < b.packageName ? -1 : 1;
  }
  const vcA = a.versionCode ?? -1;
  const vcB = b.versionCode ?? -1;
  if (vcA !== vcB) {
    return vcB - vcA;
  }
  if (a.variantSha256 !== b.variantSha256) {
    return a.variantSha256 < b.variantSha256 ? -1 : 1;
  }
  return 0;
}

function compareFailureReasonRows(
  a: StatsFailureReasonRow,
  b: StatsFailureReasonRow,
): number {
  const diff7d =
    shownNumericValue(b.last7Days) - shownNumericValue(a.last7Days);
  if (diff7d !== 0) {
    return diff7d;
  }
  const diffAll = shownNumericValue(b.allTime) - shownNumericValue(a.allTime);
  if (diffAll !== 0) {
    return diffAll;
  }
  return a.reason.localeCompare(b.reason);
}

function compareFailureWeeklyBuckets(
  a: RawFailureWeeklyBucket,
  b: RawFailureWeeklyBucket,
): number {
  if (a.weekStartUtcDay !== b.weekStartUtcDay) {
    return b.weekStartUtcDay.localeCompare(a.weekStartUtcDay);
  }
  if (a.packageName !== b.packageName) {
    return a.packageName < b.packageName ? -1 : 1;
  }
  if (a.reason !== b.reason) {
    return a.reason < b.reason ? -1 : 1;
  }
  if (a.sdkInt !== b.sdkInt) {
    return b.sdkInt - a.sdkInt;
  }
  if (a.buildInfo !== b.buildInfo) {
    return a.buildInfo < b.buildInfo ? -1 : 1;
  }
  if (a.variantSha256 !== b.variantSha256) {
    return a.variantSha256 < b.variantSha256 ? -1 : 1;
  }
  return a.intent.localeCompare(b.intent);
}

export function numericStatCount(value: StatCount): number {
  return shownNumericValue(value);
}

export function formatFailureReasonLabel(reason: InstallFailureReason): string {
  switch (reason) {
    case "other_source":
      return "Installed from another source";
    case "conflict":
      return "App conflict";
    case "version_downgrade":
      return "Newer version installed";
    case "user_cancelled":
      return "Cancelled by user";
    case "permission_required":
      return "Install permission needed";
    case "incompatible":
      return "Incompatible device/OS";
    case "storage":
      return "Insufficient storage";
    case "invalid_apk":
      return "Invalid APK";
    case "blocked":
      return "Blocked by Android";
    case "timeout":
      return "Installer timed out";
    case "verification_failed":
      return "APK verification failed";
    case "download_failed":
      return "Download failed";
    case "installer_error":
      return "Installer error";
    case "unknown":
      return "Unknown";
    default:
      return assertNever(reason);
  }
}

export function formatFailureReasonDescription(
  reason: InstallFailureReason,
): string {
  switch (reason) {
    case "other_source":
      return "Existing copy was signed with a different key (Play Store, Obtainium, or sideloaded).";
    case "conflict":
      return "Package or permission conflict with another app on the device.";
    case "version_downgrade":
      return "A newer version code is already installed.";
    case "user_cancelled":
      return "User dismissed the Android install confirmation prompt.";
    case "permission_required":
      return "Install unknown apps permission was not granted for tShop.";
    case "incompatible":
      return "APK ABI or minSdk does not match the device or Android build.";
    case "storage":
      return "Not enough free storage space to unpack and install the APK.";
    case "invalid_apk":
      return "Android PackageInstaller rejected the APK archive as malformed.";
    case "blocked":
      return "Blocked by Android policy, Play Protect, or device restrictions.";
    case "timeout":
      return "PackageInstaller session did not respond in time.";
    case "verification_failed":
      return "Downloaded APK SHA-256 did not match the signed catalog.";
    case "download_failed":
      return "HTTP download did not complete before install could begin.";
    case "installer_error":
      return "Generic PackageInstaller error reported by Android.";
    case "unknown":
      return "Unclassified install failure.";
    default:
      return assertNever(reason);
  }
}

export function classifyFailureReasonFamily(
  reason: InstallFailureReason,
): FailureReasonFamily {
  switch (reason) {
    case "other_source":
    case "conflict":
    case "version_downgrade":
      return "source";
    case "user_cancelled":
    case "permission_required":
      return "user";
    case "incompatible":
    case "storage":
    case "blocked":
      return "compat";
    case "invalid_apk":
    case "timeout":
    case "verification_failed":
    case "download_failed":
    case "installer_error":
    case "unknown":
      return "installer";
    default:
      return assertNever(reason);
  }
}

function buildRecentUtcWeeks(
  todayIndex: number,
  weekCount: number,
): Array<string> {
  const currentMonday = mondayOfUtcDayIndex(todayIndex);
  const currentMondayIndex = parseUtcDayIndex(currentMonday);
  const weeks: Array<string> = [];
  for (let offset = weekCount - 1; offset >= 0; offset -= 1) {
    weeks.push(formatUtcDayFromIndex(currentMondayIndex - offset * 7));
  }
  return weeks;
}

function parseVariantAbis(raw: string): Array<string> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((item): item is string => typeof item === "string")
    ) {
      return parsed;
    }
    return [];
  } catch {
    return [];
  }
}

function parseVariantLabel(raw: string | null): string | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "en" in parsed &&
      typeof parsed.en === "string"
    ) {
      const label = parsed.en.trim();
      return label.length > 0 ? label : null;
    }
    return null;
  } catch {
    return null;
  }
}

function compareVariantMeta(a: VariantMeta, b: VariantMeta): number {
  if (a.current !== b.current) {
    return a.current ? -1 : 1;
  }
  if (a.releasedAt !== b.releasedAt) {
    return b.releasedAt.localeCompare(a.releasedAt);
  }
  const vcA = a.versionCode ?? -1;
  const vcB = b.versionCode ?? -1;
  if (vcA !== vcB) {
    return vcB - vcA;
  }
  return a.sha256.localeCompare(b.sha256);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
