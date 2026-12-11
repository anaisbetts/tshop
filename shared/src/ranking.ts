import type { PublishCompletionRow } from "./admin-api";
import type { CategoryFrame, CategoryId, Localized, RehostMode } from "./types";

export const EWMA_HALF_LIFE_DAYS = 7;
export const EWMA_ALPHA = 1 - Math.pow(0.5, 1 / EWMA_HALF_LIFE_DAYS);
export const UPDATE_WEIGHT = 0.25;
export const WARM_MIN_DAYS_PUBLISHED = 14;
export const WARM_MIN_CUMULATIVE_INSTALLS = 25;
export const GITHUB_STAR_WEIGHT = 1.0;
export const GITHUB_STAR_FADE_MIN_INSTALLS = 100;
export const GITHUB_STAR_FADE_TOP_APP_SHARE = 0.1;
export const GITHUB_STAR_FADE_WINDOW_DAYS = 30;
export const ANOMALY_MIN_FLOOR = 50;
export const ANOMALY_MEDIAN_MULTIPLIER = 5;
export const ANOMALY_TRAILING_DAYS = 14;

const MS_PER_DAY = 86_400_000;

export type RankingSource = "downloads" | "blended" | "stars" | "seeded";

export interface RankableApp {
  packageName: string;
  rehostMode: RehostMode;
  category: CategoryId;
  seedRank: number;
  editorialPin: number | null;
  publishedAt: string;
  /** Cached GitHub star count, or null if the project does not have a tracked GitHub repo. */
  githubStars?: number | null;
}

export interface RankableCategory {
  id: CategoryId;
  name: Localized;
  sortOrder: number;
}

export interface RankAppsInput {
  apps: ReadonlyArray<RankableApp>;
  categories: ReadonlyArray<RankableCategory>;
  completions: ReadonlyArray<PublishCompletionRow>;
  sha256ToPackage: ReadonlyMap<string, string>;
  /** UTC day boundary (ISO timestamp or YYYY-MM-DD); days after this are excluded. */
  asOfDate: string;
}

export interface AnomalyWarning {
  packageName: string;
  utcDay: string;
  rawDemand: number;
  clampedDemand: number;
  ceiling: number;
  trailingMedian: number;
  rawInstalls: number;
  rawUpdates: number;
}

export interface RankedApp {
  packageName: string;
  rank: number;
  ewmaScore: number;
  starBonus: number;
  popularityScore: number;
  githubStars: number | null;
  cumulativeInstalls: number;
  isWarm: boolean;
  rankingSource: RankingSource;
  category: CategoryId;
  seedRank: number;
  editorialPin: number | null;
}

export interface RankingResult {
  rankedApps: Array<RankedApp>;
  categoryFrames: Array<CategoryFrame>;
  anomalies: Array<AnomalyWarning>;
  /** Effective cumulative-install threshold at which the GitHub star bonus reaches 0. */
  starFadeThreshold: number;
}

interface DailyPackageCounts {
  installs: number;
  updates: number;
  unknown: number;
}

interface AppDemandMetrics {
  ewmaScore: number;
  cumulativeInstalls: number;
  anomalies: Array<AnomalyWarning>;
}

interface ScoredCandidate {
  app: RankableApp;
  metrics: AppDemandMetrics;
  githubStars: number | null;
  effectiveEwma: number;
  starBonus: number;
  popularityScore: number;
  isWarm: boolean;
  rankingSource: RankingSource;
}

export function rankPublishedApps(input: RankAppsInput): RankingResult {
  const asOfDayIndex = parseUtcDayIndex(input.asOfDate);
  const dailyByPackage = aggregateDailyCountsByPackage(
    input.completions,
    input.sha256ToPackage,
    asOfDayIndex,
  );

  const anomalies: Array<AnomalyWarning> = [];
  const scored: Array<ScoredCandidate> = [];
  const seeded: Array<ScoredCandidate> = [];

  // Pass 1: compute anomaly-clamped demand metrics for every app and find the
  // top rehosted app's smoothed daily rate so the star fade threshold scales
  // with current store volume without drifting on all-time totals or spikes.
  const evaluatedApps: Array<{ app: RankableApp; metrics: AppDemandMetrics }> =
    [];
  let maxRehostEwma = 0;

  for (const app of input.apps) {
    const dailyMap = dailyByPackage.get(app.packageName);
    const metrics = computeAppDemandMetrics(
      app.packageName,
      dailyMap,
      asOfDayIndex,
    );
    anomalies.push(...metrics.anomalies);
    evaluatedApps.push({ app, metrics });
    if (app.rehostMode === "rehost" && metrics.ewmaScore > maxRehostEwma) {
      maxRehostEwma = metrics.ewmaScore;
    }
  }

  const starFadeThreshold = computeGitHubStarFadeThreshold(maxRehostEwma);

  // Pass 2: compute fading GitHub star bonuses against starFadeThreshold and
  // partition apps into scored vs seeded pools.
  for (const { app, metrics } of evaluatedApps) {
    const publishedDayIndex = parseUtcDayIndex(app.publishedAt);
    const daysPublished = asOfDayIndex - publishedDayIndex;
    const isWarm =
      app.rehostMode === "rehost" &&
      daysPublished >= WARM_MIN_DAYS_PUBLISHED &&
      metrics.cumulativeInstalls >= WARM_MIN_CUMULATIVE_INSTALLS;

    const githubStars = normalizeGitHubStars(app.githubStars);
    const effectiveEwma = app.rehostMode === "rehost" ? metrics.ewmaScore : 0;
    const effectiveInstalls =
      app.rehostMode === "rehost" ? metrics.cumulativeInstalls : 0;
    const starBonus = computeGitHubStarBonus(
      githubStars,
      effectiveInstalls,
      starFadeThreshold,
    );
    const popularityScore = effectiveEwma + starBonus;

    // A brand-new rehosted GitHub app that already surpassed the star fade
    // threshold (>= starFadeThreshold) before day 14 stays scored on its real
    // downloads rather than falling back into the seeded pool.
    const graduatedFromStars =
      app.rehostMode === "rehost" &&
      githubStars !== null &&
      githubStars > 0 &&
      effectiveInstalls >= starFadeThreshold;

    const inScoredPool = isWarm || starBonus > 0 || graduatedFromStars;

    if (inScoredPool) {
      const rankingSource: RankingSource =
        starBonus > 0 && effectiveEwma > 0
          ? "blended"
          : starBonus > 0
            ? "stars"
            : "downloads";
      scored.push({
        app,
        metrics,
        githubStars,
        effectiveEwma,
        starBonus,
        popularityScore,
        isWarm,
        rankingSource,
      });
    } else {
      seeded.push({
        app,
        metrics,
        githubStars,
        effectiveEwma,
        starBonus: 0,
        popularityScore: effectiveEwma,
        isWarm: false,
        rankingSource: "seeded",
      });
    }
  }

  scored.sort((a, b) => {
    if (b.popularityScore !== a.popularityScore) {
      return b.popularityScore - a.popularityScore;
    }
    if (b.effectiveEwma !== a.effectiveEwma) {
      return b.effectiveEwma - a.effectiveEwma;
    }
    if (a.app.seedRank !== b.app.seedRank) {
      return a.app.seedRank - b.app.seedRank;
    }
    return compareAscii(a.app.packageName, b.app.packageName);
  });

  seeded.sort((a, b) => {
    if (a.app.seedRank !== b.app.seedRank) {
      return a.app.seedRank - b.app.seedRank;
    }
    return compareAscii(a.app.packageName, b.app.packageName);
  });

  const combined: Array<ScoredCandidate> = [...scored];

  for (const item of seeded) {
    const insertIndex = clampIndex(item.app.seedRank - 1, combined.length);
    combined.splice(insertIndex, 0, item);
  }

  const rankedApps: Array<RankedApp> = combined.map((item, index) => ({
    packageName: item.app.packageName,
    rank: index + 1,
    ewmaScore: item.metrics.ewmaScore,
    starBonus: item.starBonus,
    popularityScore: item.popularityScore,
    githubStars: item.githubStars,
    cumulativeInstalls: item.metrics.cumulativeInstalls,
    isWarm: item.isWarm,
    rankingSource: item.rankingSource,
    category: item.app.category,
    seedRank: item.app.seedRank,
    editorialPin: item.app.editorialPin,
  }));

  const categoryFrames = buildRankedCategoryFrames(
    rankedApps,
    input.categories,
  );

  return {
    rankedApps,
    categoryFrames,
    anomalies,
    starFadeThreshold,
  };
}

export function computeGitHubStarFadeThreshold(maxRehostEwma: number): number {
  const safeMaxEwma =
    Number.isFinite(maxRehostEwma) && maxRehostEwma > 0 ? maxRehostEwma : 0;
  const topAppMonthlyVolume = safeMaxEwma * GITHUB_STAR_FADE_WINDOW_DAYS;
  return Math.max(
    GITHUB_STAR_FADE_MIN_INSTALLS,
    GITHUB_STAR_FADE_TOP_APP_SHARE * topAppMonthlyVolume,
  );
}

export function computeGitHubStarBonus(
  githubStars: number | null,
  cumulativeInstalls: number,
  fadeThreshold = GITHUB_STAR_FADE_MIN_INSTALLS,
): number {
  if (
    githubStars === null ||
    !Number.isFinite(githubStars) ||
    githubStars <= 0
  ) {
    return 0;
  }
  const threshold =
    Number.isFinite(fadeThreshold) &&
    fadeThreshold > GITHUB_STAR_FADE_MIN_INSTALLS
      ? fadeThreshold
      : GITHUB_STAR_FADE_MIN_INSTALLS;
  const installs = Math.max(0, cumulativeInstalls);
  if (installs >= threshold) {
    return 0;
  }
  const fadeFactor = 1 - installs / threshold;
  return GITHUB_STAR_WEIGHT * Math.log10(githubStars + 1) * fadeFactor;
}

export function buildRankedCategoryFrames(
  rankedApps: ReadonlyArray<RankedApp>,
  categories: ReadonlyArray<RankableCategory>,
): Array<CategoryFrame> {
  const frames: Array<CategoryFrame> = [];
  const orderedCategories = [...categories].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return compareAscii(a.id, b.id);
  });

  for (const category of orderedCategories) {
    const inCategory = rankedApps.filter((app) => app.category === category.id);
    if (inCategory.length === 0) {
      continue;
    }

    const pinned = inCategory
      .filter((app) => app.editorialPin !== null)
      .sort((a, b) => {
        const pinA = a.editorialPin ?? Number.MAX_SAFE_INTEGER;
        const pinB = b.editorialPin ?? Number.MAX_SAFE_INTEGER;
        if (pinA !== pinB) {
          return pinA - pinB;
        }
        return a.rank - b.rank;
      });

    const ordered: Array<string> = [];
    for (const app of inCategory) {
      if (app.editorialPin === null) {
        ordered.push(app.packageName);
      }
    }

    for (const pinnedApp of pinned) {
      const targetIndex = clampIndex(
        (pinnedApp.editorialPin ?? 1) - 1,
        ordered.length,
      );
      ordered.splice(targetIndex, 0, pinnedApp.packageName);
    }

    frames.push({
      id: category.id,
      name: category.name,
      entries: ordered,
    });
  }

  return frames;
}

export function computeMedian(values: ReadonlyArray<number>): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function aggregateDailyCountsByPackage(
  completions: ReadonlyArray<PublishCompletionRow>,
  sha256ToPackage: ReadonlyMap<string, string>,
  asOfDayIndex: number,
): Map<string, Map<number, DailyPackageCounts>> {
  const result = new Map<string, Map<number, DailyPackageCounts>>();

  for (const row of completions) {
    if (row.n <= 0) {
      continue;
    }
    const packageName = sha256ToPackage.get(row.sha256);
    if (packageName === undefined) {
      continue;
    }
    const dayIndex = parseUtcDayIndex(row.utc_day);
    if (dayIndex > asOfDayIndex) {
      continue;
    }

    let packageDays = result.get(packageName);
    if (!packageDays) {
      packageDays = new Map<number, DailyPackageCounts>();
      result.set(packageName, packageDays);
    }

    let counts = packageDays.get(dayIndex);
    if (!counts) {
      counts = { installs: 0, updates: 0, unknown: 0 };
      packageDays.set(dayIndex, counts);
    }

    switch (row.intent) {
      case "install":
        counts.installs += row.n;
        break;
      case "update":
        counts.updates += row.n;
        break;
      case "unknown":
        counts.unknown += row.n;
        break;
      default:
        assertNever(row.intent);
    }
  }

  return result;
}

function computeAppDemandMetrics(
  packageName: string,
  dailyMap: ReadonlyMap<number, DailyPackageCounts> | undefined,
  asOfDayIndex: number,
): AppDemandMetrics {
  if (!dailyMap || dailyMap.size === 0) {
    return { ewmaScore: 0, cumulativeInstalls: 0, anomalies: [] };
  }

  let firstDayIndex = asOfDayIndex;
  let cumulativeInstalls = 0;
  for (const [dayIndex, counts] of dailyMap.entries()) {
    if (dayIndex < firstDayIndex) {
      firstDayIndex = dayIndex;
    }
    cumulativeInstalls += counts.installs;
  }

  const anomalies: Array<AnomalyWarning> = [];
  const rawDemandByDay = new Map<number, number>();
  let ewma = 0;

  for (let day = firstDayIndex; day <= asOfDayIndex; day++) {
    const counts = dailyMap.get(day);
    const rawInstalls = counts?.installs ?? 0;
    const rawUpdates = counts?.updates ?? 0;
    const rawDemand = rawInstalls + UPDATE_WEIGHT * rawUpdates;

    const trailingValues: Array<number> = [];
    for (let offset = ANOMALY_TRAILING_DAYS; offset >= 1; offset--) {
      trailingValues.push(rawDemandByDay.get(day - offset) ?? 0);
    }
    const trailingMedian = computeMedian(trailingValues);
    const ceiling = Math.max(
      ANOMALY_MIN_FLOOR,
      ANOMALY_MEDIAN_MULTIPLIER * trailingMedian,
    );

    let clampedDemand = rawDemand;
    if (rawDemand > ceiling) {
      clampedDemand = ceiling;
      anomalies.push({
        packageName,
        utcDay: formatUtcDayFromIndex(day),
        rawDemand,
        clampedDemand,
        ceiling,
        trailingMedian,
        rawInstalls,
        rawUpdates,
      });
    }

    rawDemandByDay.set(day, rawDemand);
    ewma = EWMA_ALPHA * clampedDemand + (1 - EWMA_ALPHA) * ewma;
  }

  return {
    ewmaScore: ewma,
    cumulativeInstalls,
    anomalies,
  };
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

function clampIndex(index: number, length: number): number {
  if (index < 0) {
    return 0;
  }
  if (index > length) {
    return length;
  }
  return index;
}

function compareAscii(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function normalizeGitHubStars(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  if (value < 0) {
    return 0;
  }
  return Math.floor(value);
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
