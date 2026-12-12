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
  InstallFailureReason,
  Tile,
} from "./types";

export const STATS_CHART_WEEKS = 12;

const MS_PER_DAY = 86_400_000;
const DAYS_IN_7D_WINDOW = 7;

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
  installs: number;
  updates: number;
  unknown: number;
  total: number;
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
  installs7d: number;
  updates7d: number;
  allTime: number;
  failures7d: number;
  failuresAllTime: number;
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
  install: number;
  update: number;
  unknown: number;
}

export interface StatsFailureReasonRow {
  reason: InstallFailureReason;
  last7Days: number;
  allTime: number;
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
  count: number;
}

export interface StatsDocument {
  generatedAt: string;
  window7d: StatsWindow;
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
  return { document, statsJson };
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
        const installs7d = raw.installs7d;
        const updates7d = raw.updates7d;
        const allTime = raw.allTime;
        const failures7d = raw.failures7d;
        const failuresAllTime = raw.failuresAllTime;

        totalLast7Days += installs7d;
        totalLast7Days += updates7d;
        totalAllTime += allTime;
        totalFailuresLast7Days += failures7d;
        totalFailuresAllTime += failuresAllTime;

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
              installs: vc.install,
              updates: vc.update,
              unknown: vc.unknown,
              total: totalRaw,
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
      install: bucket.install,
      update: bucket.update,
      unknown: bucket.unknown,
    }));

  const failuresByReason: Array<StatsFailureReasonRow> = [
    ...failureCountsByReason.entries(),
  ]
    .map(([reason, counts]) => ({
      reason,
      last7Days: counts.last7Days,
      allTime: counts.allTime,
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
      count: bucket.count,
    }));

  return {
    generatedAt,
    window7d: {
      startUtcDay: formatUtcDayFromIndex(windowStartIndex),
      endUtcDay: formatUtcDayFromIndex(windowEndIndex),
    },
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
  const diff7d = b.last7Days - a.last7Days;
  if (diff7d !== 0) {
    return diff7d;
  }
  const diffAll = b.allTime - a.allTime;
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

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}
