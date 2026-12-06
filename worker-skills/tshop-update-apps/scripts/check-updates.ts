#!/usr/bin/env bun
/**
 * Check every rehosted listing in a tShop store against upstream GitHub releases.
 *
 * Landing-page entries (`rehostMode === "landing"`) are excluded.
 *
 * Uses the tShop Admin API (with the same `--url` / credentials resolution as
 * `./tshop`) to list rehosted apps and their approved releases, queries each
 * GitHub repository via `gh api`, and reports:
 *
 *   1. GitHub-backed listings that appear out-of-date
 *   2. Listings that are not backed by GitHub (for manual/non-GH checks)
 *   3. Any GitHub lookup errors or repos without releases
 *
 * Usage:
 *   bun worker-skills/tshop-update-apps/scripts/check-updates.ts --url https://staging.tshop.dev
 *   bun worker-skills/tshop-update-apps/scripts/check-updates.ts --url https://staging.tshop.dev --json
 *   bun worker-skills/tshop-update-apps/scripts/check-updates.ts --url https://staging.tshop.dev --all
 */

import {
  AdminApiError,
  AdminClient,
  type AdminApp,
  type AdminReleaseVariant,
  type AdminReleaseWithVariants,
  type AppStatus,
  type JsonObject,
  type SourceType,
} from "../../../shared/src/index";
import {
  resolveConfigDir,
  resolveConnection,
  type GlobalCliOptions,
} from "../../../cli/src/config";

const DEFAULT_CONCURRENCY = 8;
const RELEASES_PER_PAGE = 15;
const TIMESTAMP_DRIFT_MS = 60 * 60 * 1000; // 1 hour

const GITHUB_RESERVED_OWNERS = new Set([
  "about",
  "account",
  "collections",
  "enterprise",
  "events",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "security",
  "settings",
  "signup",
  "sponsors",
  "topics",
  "trending",
]);

type StatusFilter = AppStatus | "all";

interface CliOptions {
  url?: string;
  token?: string;
  jobToken?: string;
  status: StatusFilter;
  json: boolean;
  showAll: boolean;
  concurrency: number;
  help: boolean;
}

interface GithubAsset {
  name: string;
  size: number;
  digest?: string | null;
  updated_at: string;
  browser_download_url: string;
}

interface GithubRelease {
  tag_name: string;
  name: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  created_at: string;
  html_url: string;
  assets: Array<GithubAsset>;
}

type GithubRepoResult =
  | { ok: true; repo: string; releases: Array<GithubRelease> }
  | { ok: false; repo: string; error: string };

interface ResolvedGithubSource {
  repo: string;
  origin: "sourceConfig" | "variantUpstreamUrl" | "homepageUrl";
  includePrereleases: boolean;
  assetRegex: string | null;
}

interface InstalledGithubAsset {
  repo: string;
  tag: string;
  assetName: string;
  sha256: string;
  sizeBytes: number;
  upstreamUrl: string;
}

interface StoreReleaseSummary {
  id: number;
  versionName: string;
  versionCode: number | null;
  releasedAt: string;
  createdAt: string;
  installedTag: string | null;
  installedAssets: Array<InstalledGithubAsset>;
}

interface UpstreamReleaseSummary {
  tagName: string;
  name: string | null;
  publishedAt: string | null;
  prerelease: boolean;
  htmlUrl: string;
  matchingAssets: Array<string>;
  allAssets: Array<string>;
}

type OutOfDateReason =
  | "no_approved_release"
  | "newer_tag"
  | "newer_release"
  | "rolling_asset_updated";

type UpToDateReason = "tag_match" | "version_match" | "store_ahead_of_stable" | "timestamp_current";

interface BaseAppReport {
  packageName: string;
  slug: string;
  name: string;
  status: AppStatus;
  sourceType: SourceType;
  homepageUrl: string;
  currentRelease: StoreReleaseSummary | null;
}

interface OutOfDateReport extends BaseAppReport {
  repo: string;
  repoOrigin: ResolvedGithubSource["origin"];
  reason: OutOfDateReason;
  latestRelease: UpstreamReleaseSummary;
  notes: Array<string>;
}

interface UpToDateReport extends BaseAppReport {
  repo: string;
  repoOrigin: ResolvedGithubSource["origin"];
  reason: UpToDateReason;
  latestRelease: UpstreamReleaseSummary;
  notes: Array<string>;
}

interface NonGithubReport extends BaseAppReport {
  sourceConfig: JsonObject;
  reason: string;
}

interface CheckErrorReport extends BaseAppReport {
  repo: string;
  repoOrigin: ResolvedGithubSource["origin"];
  error: string;
}

interface CheckReport {
  storeUrl: string;
  statusFilter: StatusFilter;
  checkedAt: string;
  totals: {
    apps: number;
    githubBacked: number;
    outOfDate: number;
    upToDate: number;
    nonGithub: number;
    errors: number;
  };
  outOfDate: Array<OutOfDateReport>;
  nonGithub: Array<NonGithubReport>;
  errors: Array<CheckErrorReport>;
  upToDate: Array<UpToDateReport>;
}

function assertNever(value: never): never {
  throw new Error(`Unhandled variant: ${String(value)}`);
}

function printHelp(): void {
  console.log(`Check tShop store listings against upstream GitHub releases.

Usage:
  bun worker-skills/tshop-update-apps/scripts/check-updates.ts [options]

Options:
  --url <URL>          tShop admin origin (same as ./tshop --url)
  --token <TOKEN>      Admin bearer token (same as ./tshop --token)
  --job-token <TOKEN>  Job bearer token (same as ./tshop --job-token)
  --status <STATUS>    Filter apps: published (default), draft, delisted, all
  --concurrency <N>    Max parallel requests (default: ${DEFAULT_CONCURRENCY})
  --all                Include up-to-date listings in text output
  --json               Emit machine-readable JSON
  -h, --help           Show this help text`);
}

function parseCliArgs(argv: ReadonlyArray<string>): CliOptions {
  const opts: CliOptions = {
    status: "published",
    json: false,
    showAll: false,
    concurrency: DEFAULT_CONCURRENCY,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--all") {
      opts.showAll = true;
      continue;
    }
    if (arg === "--url" || arg.startsWith("--url=")) {
      opts.url = readFlagValue(argv, i, arg);
      if (!arg.includes("=")) i++;
      continue;
    }
    if (arg === "--token" || arg.startsWith("--token=")) {
      opts.token = readFlagValue(argv, i, arg);
      if (!arg.includes("=")) i++;
      continue;
    }
    if (arg === "--job-token" || arg.startsWith("--job-token=")) {
      opts.jobToken = readFlagValue(argv, i, arg);
      if (!arg.includes("=")) i++;
      continue;
    }
    if (arg === "--status" || arg.startsWith("--status=")) {
      const value = readFlagValue(argv, i, arg);
      if (!arg.includes("=")) i++;
      if (value !== "published" && value !== "draft" && value !== "delisted" && value !== "all") {
        throw new Error(
          `Invalid --status "${value}". Expected one of: published, draft, delisted, all.`,
        );
      }
      opts.status = value;
      continue;
    }
    if (arg === "--concurrency" || arg.startsWith("--concurrency=")) {
      const raw = readFlagValue(argv, i, arg);
      if (!arg.includes("=")) i++;
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 32) {
        throw new Error(`Invalid --concurrency "${raw}". Expected an integer between 1 and 32.`);
      }
      opts.concurrency = parsed;
      continue;
    }
    throw new Error(`Unknown argument "${arg}". Run with --help for usage.`);
  }

  return opts;
}

function readFlagValue(argv: ReadonlyArray<string>, index: number, arg: string): string {
  const eqIndex = arg.indexOf("=");
  if (eqIndex !== -1) {
    return arg.slice(eqIndex + 1);
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new Error(`Missing value for ${arg}.`);
  }
  return next;
}

async function mapConcurrent<T, R>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<Array<R>> {
  const results: Array<R> = Array.from({ length: items.length });
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const index = cursor++;
      if (index >= items.length) {
        return;
      }
      results[index] = await worker(items[index] as T, index);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function parseGithubRepoFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    return null;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 2) {
    return null;
  }
  const owner = segments[0] ?? "";
  const repo = (segments[1] ?? "").replace(/\.git$/i, "");
  if (!owner || !repo || GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) {
    return null;
  }
  return `${owner}/${repo}`;
}

function parseGithubRepoValue(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return parseGithubRepoFromUrl(trimmed);
  }
  const parts = trimmed.replace(/^\/+|\/+$/g, "").split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  return `${parts[0]}/${parts[1].replace(/\.git$/i, "")}`;
}

function parseGithubDownloadAsset(variant: AdminReleaseVariant): InstalledGithubAsset | null {
  let parsed: URL;
  try {
    parsed = new URL(variant.upstreamUrl.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    return null;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  // /<owner>/<repo>/releases/download/<tag>/<asset>
  if (segments.length < 6 || segments[2] !== "releases" || segments[3] !== "download") {
    return null;
  }
  const owner = segments[0] ?? "";
  const repo = (segments[1] ?? "").replace(/\.git$/i, "");
  const rawTag = segments[4] ?? "";
  const rawAsset = segments.slice(5).join("/");
  if (!owner || !repo || !rawTag || !rawAsset) {
    return null;
  }
  let tag: string;
  let assetName: string;
  try {
    tag = decodeURIComponent(rawTag);
    assetName = decodeURIComponent(rawAsset);
  } catch {
    tag = rawTag;
    assetName = rawAsset;
  }
  return {
    repo: `${owner}/${repo}`,
    tag,
    assetName,
    sha256: variant.sha256,
    sizeBytes: variant.sizeBytes,
    upstreamUrl: variant.upstreamUrl,
  };
}

function summarizeApprovedRelease(
  app: AdminApp,
  releases: ReadonlyArray<AdminReleaseWithVariants>,
): StoreReleaseSummary | null {
  let approved: AdminReleaseWithVariants | undefined;
  if (app.approvedReleaseId !== null) {
    approved = releases.find((r) => r.id === app.approvedReleaseId);
  }
  if (!approved) {
    approved = releases.find((r) => r.state === "approved");
  }
  if (!approved) {
    return null;
  }

  const installedAssets: Array<InstalledGithubAsset> = [];
  for (const variant of approved.variants) {
    const parsed = parseGithubDownloadAsset(variant);
    if (parsed) {
      installedAssets.push(parsed);
    }
  }

  const tags = new Set(installedAssets.map((a) => a.tag));
  const installedTag = tags.size === 1 ? (installedAssets[0]?.tag ?? null) : null;

  return {
    id: approved.id,
    versionName: approved.versionName,
    versionCode: approved.versionCode,
    releasedAt: approved.releasedAt,
    createdAt: approved.createdAt,
    installedTag,
    installedAssets,
  };
}

function readIncludePrereleases(sourceConfig: JsonObject): boolean {
  const value = sourceConfig.includePrereleases;
  return value === true;
}

function readAssetRegex(sourceConfig: JsonObject): string | null {
  const value = sourceConfig.assetRegex;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function resolveGithubSource(
  app: AdminApp,
  currentRelease: StoreReleaseSummary | null,
): { github: ResolvedGithubSource | null; nonGithubReason?: string } {
  const includePrereleases = readIncludePrereleases(app.sourceConfig);
  const assetRegex = readAssetRegex(app.sourceConfig);
  const variantRepo = currentRelease?.installedAssets[0]?.repo ?? null;

  switch (app.sourceType) {
    case "github_release": {
      const fromConfig = parseGithubRepoValue(app.sourceConfig.repo);
      if (fromConfig) {
        return {
          github: {
            repo: fromConfig,
            origin: "sourceConfig",
            includePrereleases,
            assetRegex,
          },
        };
      }
      if (variantRepo) {
        return {
          github: {
            repo: variantRepo,
            origin: "variantUpstreamUrl",
            includePrereleases,
            assetRegex,
          },
        };
      }
      const fromHome = parseGithubRepoFromUrl(app.homepageUrl);
      if (fromHome) {
        return {
          github: {
            repo: fromHome,
            origin: "homepageUrl",
            includePrereleases,
            assetRegex,
          },
        };
      }
      return {
        github: null,
        nonGithubReason: "sourceType=github_release but no valid GitHub repo found",
      };
    }

    case "json_feed":
    case "html_links":
    case "direct_url":
    case "custom":
      return {
        github: null,
        nonGithubReason: `sourceType=${app.sourceType}`,
      };

    case "none": {
      if (variantRepo) {
        return {
          github: {
            repo: variantRepo,
            origin: "variantUpstreamUrl",
            includePrereleases,
            assetRegex,
          },
        };
      }
      const fromHome = parseGithubRepoFromUrl(app.homepageUrl);
      if (fromHome) {
        return {
          github: {
            repo: fromHome,
            origin: "homepageUrl",
            includePrereleases,
            assetRegex,
          },
        };
      }
      return {
        github: null,
        nonGithubReason: "sourceType=none and no GitHub URL",
      };
    }

    default:
      return assertNever(app.sourceType);
  }
}

async function fetchGithubReleases(repo: string): Promise<GithubRepoResult> {
  const proc = Bun.spawn(["gh", "api", `repos/${repo}/releases?per_page=${RELEASES_PER_PAGE}`], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    const detail = stderr.trim() || stdout.trim() || `gh exited with code ${exitCode}`;
    return { ok: false, repo, error: detail };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, repo, error: `Invalid JSON from gh api: ${message}` };
  }

  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      repo,
      error: "Unexpected non-array response from GitHub releases API",
    };
  }

  return {
    ok: true,
    repo,
    releases: parsed as Array<GithubRelease>,
  };
}

function normalizeVersion(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:release[-_]?|android[-_]?|version[-_]?|v(?=\d))/i, "")
    .trim();
}

function versionsMatch(
  storeVersionName: string,
  ghTagName: string,
  ghReleaseName: string | null,
): boolean {
  const normStore = normalizeVersion(storeVersionName);
  if (!normStore) {
    return false;
  }

  const candidates = [ghTagName, ghReleaseName ?? ""].filter(Boolean);
  for (const candidate of candidates) {
    const normCandidate = normalizeVersion(candidate);
    if (normCandidate === normStore) {
      return true;
    }
    // Check if the store version appears as a bounded token inside the tag or
    // release title (e.g. versionName "20260405" in tag "Citra_MMJ_20260405" or
    // versionName "1.2.3" in title "App Name v1.2.3").
    if (normStore.length >= 2) {
      const escaped = normStore.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tokenPattern = new RegExp(`(?:^|[^a-z0-9.])v?${escaped}(?:$|[^a-z0-9.])`, "i");
      if (tokenPattern.test(candidate)) {
        return true;
      }
    }
  }

  return false;
}

function parseEpochMs(iso: string | null | undefined): number | null {
  if (!iso) {
    return null;
  }
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function selectCandidateRelease(
  releases: ReadonlyArray<GithubRelease>,
  source: ResolvedGithubSource,
): {
  candidate: GithubRelease | null;
  matchingAssets: Array<string>;
  nonDrafts: Array<GithubRelease>;
  notes: Array<string>;
} {
  const notes: Array<string> = [];
  // GitHub returns releases ordered by creation time rather than published_at,
  // so sort by published_at (falling back to created_at) newest-first.
  const nonDrafts = releases
    .filter((r) => !r.draft)
    .sort((a, b) => {
      const aMs = parseEpochMs(a.published_at ?? a.created_at) ?? 0;
      const bMs = parseEpochMs(b.published_at ?? b.created_at) ?? 0;
      return bMs - aMs;
    });
  if (nonDrafts.length === 0) {
    return { candidate: null, matchingAssets: [], nonDrafts, notes };
  }

  let pool = source.includePrereleases ? nonDrafts : nonDrafts.filter((r) => !r.prerelease);

  if (pool.length === 0) {
    pool = nonDrafts;
    notes.push("Repo only has prereleases; comparing against latest prerelease");
  }

  let regex: RegExp | null = null;
  if (source.assetRegex) {
    try {
      regex = new RegExp(source.assetRegex);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      notes.push(`Invalid sourceConfig.assetRegex (${msg}); ignoring regex`);
    }
  }

  if (!regex) {
    const candidate = pool[0] ?? null;
    const matchingAssets = candidate
      ? candidate.assets
          .map((a) => a.name)
          .filter((name) => /\.(apk|zip|7z|tar\.gz|tgz)$/i.test(name))
      : [];
    return { candidate, matchingAssets, nonDrafts, notes };
  }

  const newest = pool[0] as GithubRelease;
  const newestMatches = newest.assets.map((a) => a.name).filter((name) => regex.test(name));

  if (newestMatches.length > 0) {
    return { candidate: newest, matchingAssets: newestMatches, nonDrafts, notes };
  }

  // Newest release has no asset matching assetRegex. If it still contains an
  // APK, upstream may have renamed the file, so surface it instead of skipping.
  const newestApks = newest.assets
    .map((a) => a.name)
    .filter((name) => name.toLowerCase().endsWith(".apk"));
  if (newestApks.length > 0) {
    notes.push(
      `Latest release ${newest.tag_name} has APK asset(s) that do not match assetRegex "${source.assetRegex}"`,
    );
    return { candidate: newest, matchingAssets: [], nonDrafts, notes };
  }

  // Otherwise check whether an earlier release matches assetRegex (e.g. latest
  // release was PC-only / non-Android).
  for (let i = 1; i < pool.length; i++) {
    const rel = pool[i] as GithubRelease;
    const matches = rel.assets.map((a) => a.name).filter((name) => regex.test(name));
    if (matches.length > 0) {
      notes.push(
        `Skipped newer release ${newest.tag_name} (no asset matching assetRegex and no .apk)`,
      );
      return { candidate: rel, matchingAssets: matches, nonDrafts, notes };
    }
  }

  notes.push(
    `No recent release matched assetRegex "${source.assetRegex}"; showing latest release ${newest.tag_name}`,
  );
  return { candidate: newest, matchingAssets: [], nonDrafts, notes };
}

function summarizeUpstreamRelease(
  release: GithubRelease,
  matchingAssets: Array<string>,
): UpstreamReleaseSummary {
  return {
    tagName: release.tag_name,
    name: release.name,
    publishedAt: release.published_at ?? release.created_at,
    prerelease: release.prerelease,
    htmlUrl: release.html_url,
    matchingAssets,
    allAssets: release.assets.map((a) => a.name),
  };
}

function evaluateGithubApp(
  base: BaseAppReport,
  source: ResolvedGithubSource,
  repoResult: GithubRepoResult,
):
  | { kind: "outOfDate"; report: OutOfDateReport }
  | { kind: "upToDate"; report: UpToDateReport }
  | { kind: "error"; report: CheckErrorReport } {
  if (!repoResult.ok) {
    return {
      kind: "error",
      report: {
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        error: repoResult.error,
      },
    };
  }

  const { candidate, matchingAssets, nonDrafts, notes } = selectCandidateRelease(
    repoResult.releases,
    source,
  );
  if (!candidate) {
    return {
      kind: "error",
      report: {
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        error: "GitHub repository has no published (non-draft) releases",
      },
    };
  }

  const latestSummary = summarizeUpstreamRelease(candidate, matchingAssets);
  const current = base.currentRelease;

  if (!current) {
    return {
      kind: "outOfDate",
      report: {
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        reason: "no_approved_release",
        latestRelease: latestSummary,
        notes,
      },
    };
  }

  const candidatePublishedMs = parseEpochMs(candidate.published_at ?? candidate.created_at);
  const storeReleasedMs = parseEpochMs(current.releasedAt);
  const storeCreatedMs = parseEpochMs(current.createdAt);

  // Path 1: We know the exact GitHub release tag that was ingested.
  if (current.installedTag !== null) {
    if (current.installedTag === candidate.tag_name) {
      // Check if a rolling release tag had its asset replaced in-place after
      // tShop ingested it.
      const rollingChanges: Array<string> = [];
      for (const installed of current.installedAssets) {
        const asset = candidate.assets.find((a) => a.name === installed.assetName);
        if (!asset) {
          continue;
        }
        const assetUpdatedMs = parseEpochMs(asset.updated_at);
        const isApk = asset.name.toLowerCase().endsWith(".apk");

        if (isApk) {
          const digest = asset.digest?.trim();
          if (digest && digest.toLowerCase().startsWith("sha256:")) {
            const upstreamSha = digest.slice("sha256:".length).toLowerCase();
            if (upstreamSha !== installed.sha256.toLowerCase()) {
              rollingChanges.push(
                `${asset.name} sha256 changed (${installed.sha256.slice(0, 12)} -> ${upstreamSha.slice(0, 12)})`,
              );
            }
            continue;
          }
          if (asset.size !== installed.sizeBytes) {
            rollingChanges.push(
              `${asset.name} size changed (${installed.sizeBytes} -> ${asset.size} bytes)`,
            );
            continue;
          }
        }

        // For non-APK containers (e.g. .zip) or APKs without a GitHub digest,
        // compare asset.updated_at against when tShop ingested the release.
        if (assetUpdatedMs !== null && storeCreatedMs !== null && assetUpdatedMs > storeCreatedMs) {
          rollingChanges.push(
            `${asset.name} updated at ${asset.updated_at} (ingested at ${current.createdAt})`,
          );
        }
      }

      if (rollingChanges.length > 0) {
        return {
          kind: "outOfDate",
          report: {
            ...base,
            repo: source.repo,
            repoOrigin: source.origin,
            reason: "rolling_asset_updated",
            latestRelease: latestSummary,
            notes: [...notes, ...rollingChanges],
          },
        };
      }

      return {
        kind: "upToDate",
        report: {
          ...base,
          repo: source.repo,
          repoOrigin: source.origin,
          reason: "tag_match",
          latestRelease: latestSummary,
          notes,
        },
      };
    }

    // Installed tag differs from candidate tag. Make sure the store isn't
    // actually ahead (e.g. tracking a prerelease newer than the latest stable).
    const installedIdx = nonDrafts.findIndex((r) => r.tag_name === current.installedTag);
    const candidateIdx = nonDrafts.findIndex((r) => r.tag_name === candidate.tag_name);
    if (installedIdx !== -1 && candidateIdx !== -1 && installedIdx < candidateIdx) {
      return {
        kind: "upToDate",
        report: {
          ...base,
          repo: source.repo,
          repoOrigin: source.origin,
          reason: "store_ahead_of_stable",
          latestRelease: latestSummary,
          notes: [
            ...notes,
            `Store has ${current.installedTag}, which is newer than candidate ${candidate.tag_name}`,
          ],
        },
      };
    }

    return {
      kind: "outOfDate",
      report: {
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        reason: "newer_tag",
        latestRelease: latestSummary,
        notes,
      },
    };
  }

  // Path 2: No installed tag (e.g. non-standard upstreamUrl).
  if (versionsMatch(current.versionName, candidate.tag_name, candidate.name)) {
    return {
      kind: "upToDate",
      report: {
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        reason: "version_match",
        latestRelease: latestSummary,
        notes,
      },
    };
  }

  if (
    candidatePublishedMs !== null &&
    storeReleasedMs !== null &&
    candidatePublishedMs - storeReleasedMs <= TIMESTAMP_DRIFT_MS
  ) {
    return {
      kind: "upToDate",
      report: {
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        reason: "timestamp_current",
        latestRelease: latestSummary,
        notes: [
          ...notes,
          `Version string "${current.versionName}" differs from tag "${candidate.tag_name}", but release date is current`,
        ],
      },
    };
  }

  return {
    kind: "outOfDate",
    report: {
      ...base,
      repo: source.repo,
      repoOrigin: source.origin,
      reason: "newer_release",
      latestRelease: latestSummary,
      notes,
    },
  };
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) {
    return "-";
  }
  return iso.slice(0, 10);
}

function formatCurrentVersion(rel: StoreReleaseSummary | null): string {
  if (!rel) {
    return "(no approved release)";
  }
  const parts = [rel.versionName];
  if (rel.installedTag && rel.installedTag !== rel.versionName) {
    parts.push(`tag=${rel.installedTag}`);
  }
  parts.push(formatDate(rel.releasedAt));
  return parts.join(" ");
}

function printTextReport(report: CheckReport, showAll: boolean): void {
  const { totals } = report;
  console.log(`Store:   ${report.storeUrl} (status=${report.statusFilter})`);
  console.log(
    `Checked: ${totals.apps} apps (${totals.githubBacked} GitHub-backed, ${totals.nonGithub} non-GitHub)`,
  );
  console.log(
    `Result:  ${totals.outOfDate} out-of-date, ${totals.upToDate} up-to-date, ${totals.errors} error(s)`,
  );

  if (report.outOfDate.length > 0) {
    console.log(`\n=== Out-of-date (${report.outOfDate.length}) ===`);
    for (const item of report.outOfDate) {
      const pre = item.latestRelease.prerelease ? " [prerelease]" : "";
      console.log(`\n- ${item.name} (${item.packageName}, slug=${item.slug})`);
      console.log(`    repo:    ${item.repo} (${item.repoOrigin})`);
      console.log(`    store:   ${formatCurrentVersion(item.currentRelease)}`);
      console.log(
        `    github:  ${item.latestRelease.tagName}${pre} (${formatDate(item.latestRelease.publishedAt)})  [${item.reason}]`,
      );
      console.log(`    url:     ${item.latestRelease.htmlUrl}`);
      if (item.latestRelease.matchingAssets.length > 0) {
        console.log(`    assets:  ${item.latestRelease.matchingAssets.join(", ")}`);
      } else if (item.latestRelease.allAssets.length > 0) {
        console.log(`    assets:  (no regex match) ${item.latestRelease.allAssets.join(", ")}`);
      }
      for (const note of item.notes) {
        console.log(`    note:    ${note}`);
      }
    }
  } else {
    console.log("\nAll GitHub-backed listings are up-to-date.");
  }

  if (report.nonGithub.length > 0) {
    console.log(`\n=== Not backed by GitHub (${report.nonGithub.length}) ===`);
    for (const item of report.nonGithub) {
      console.log(`\n- ${item.name} (${item.packageName}, slug=${item.slug})`);
      console.log(`    source:  ${item.reason}`);
      console.log(`    store:   ${formatCurrentVersion(item.currentRelease)}`);
      console.log(`    home:    ${item.homepageUrl}`);
    }
  }

  if (report.errors.length > 0) {
    console.log(`\n=== GitHub check errors (${report.errors.length}) ===`);
    for (const item of report.errors) {
      console.log(`\n- ${item.name} (${item.packageName}, slug=${item.slug})`);
      console.log(`    repo:    ${item.repo} (${item.repoOrigin})`);
      console.log(`    store:   ${formatCurrentVersion(item.currentRelease)}`);
      console.log(`    error:   ${item.error}`);
    }
  }

  if (showAll && report.upToDate.length > 0) {
    console.log(`\n=== Up-to-date (${report.upToDate.length}) ===`);
    for (const item of report.upToDate) {
      console.log(
        `  - ${item.slug} (${item.packageName}) | ${item.repo} | store=${item.currentRelease?.versionName ?? "-"} | gh=${item.latestRelease.tagName} [${item.reason}]`,
      );
      for (const note of item.notes) {
        console.log(`      note: ${note}`);
      }
    }
  }
}

async function main(): Promise<number> {
  let opts: CliOptions;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    return 2;
  }

  if (opts.help) {
    printHelp();
    return 0;
  }

  const globalOpts: GlobalCliOptions = {
    url: opts.url,
    token: opts.token,
    jobToken: opts.jobToken,
    json: opts.json,
  };
  const configDir = resolveConfigDir(process.env);
  const connection = await resolveConnection(globalOpts, process.env, configDir);
  const client = new AdminClient({
    baseUrl: connection.url,
    token: connection.token,
  });

  const listResponse = await client.listApps(
    opts.status === "all"
      ? { rehostMode: "rehost" }
      : { status: opts.status, rehostMode: "rehost" },
  );
  const apps = listResponse.apps.filter((app) => app.rehostMode === "rehost");

  // Fetch release details for every app in parallel so we have versionName,
  // releasedAt, and variant upstreamUrls (which carry the exact GitHub tag).
  const releasesByPackage = new Map<string, Array<AdminReleaseWithVariants>>();
  await mapConcurrent(apps, opts.concurrency, async (app) => {
    const response = await client.listReleases(app.packageName);
    releasesByPackage.set(app.packageName, response.releases);
  });

  const outOfDate: Array<OutOfDateReport> = [];
  const upToDate: Array<UpToDateReport> = [];
  const nonGithub: Array<NonGithubReport> = [];
  const errors: Array<CheckErrorReport> = [];

  const githubApps: Array<{
    base: BaseAppReport;
    source: ResolvedGithubSource;
  }> = [];

  for (const app of apps) {
    const releases = releasesByPackage.get(app.packageName) ?? [];
    const currentRelease = summarizeApprovedRelease(app, releases);
    const base: BaseAppReport = {
      packageName: app.packageName,
      slug: app.slug,
      name: app.name.en,
      status: app.status,
      sourceType: app.sourceType,
      homepageUrl: app.homepageUrl,
      currentRelease,
    };

    const resolved = resolveGithubSource(app, currentRelease);
    if (!resolved.github) {
      nonGithub.push({
        ...base,
        sourceConfig: app.sourceConfig,
        reason: resolved.nonGithubReason ?? `sourceType=${app.sourceType}`,
      });
      continue;
    }

    githubApps.push({ base, source: resolved.github });
  }

  // Deduplicate GitHub repos (case-insensitively) before calling `gh api`.
  const uniqueRepos = new Map<string, string>();
  for (const { source } of githubApps) {
    const key = source.repo.toLowerCase();
    if (!uniqueRepos.has(key)) {
      uniqueRepos.set(key, source.repo);
    }
  }

  const repoEntries = Array.from(uniqueRepos.entries());
  const repoResults = new Map<string, GithubRepoResult>();
  await mapConcurrent(repoEntries, opts.concurrency, async ([key, repo]) => {
    const result = await fetchGithubReleases(repo);
    repoResults.set(key, result);
  });

  for (const { base, source } of githubApps) {
    const repoResult = repoResults.get(source.repo.toLowerCase());
    if (!repoResult) {
      errors.push({
        ...base,
        repo: source.repo,
        repoOrigin: source.origin,
        error: "Internal error: missing GitHub lookup result",
      });
      continue;
    }

    const evaluation = evaluateGithubApp(base, source, repoResult);
    switch (evaluation.kind) {
      case "outOfDate":
        outOfDate.push(evaluation.report);
        break;
      case "upToDate":
        upToDate.push(evaluation.report);
        break;
      case "error":
        errors.push(evaluation.report);
        break;
      default:
        assertNever(evaluation);
    }
  }

  const report: CheckReport = {
    storeUrl: connection.url,
    statusFilter: opts.status,
    checkedAt: new Date().toISOString(),
    totals: {
      apps: apps.length,
      githubBacked: githubApps.length,
      outOfDate: outOfDate.length,
      upToDate: upToDate.length,
      nonGithub: nonGithub.length,
      errors: errors.length,
    },
    outOfDate,
    nonGithub,
    errors,
    upToDate,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printTextReport(report, opts.showAll);
  }

  return errors.length > 0 ? 1 : 0;
}

if (import.meta.main) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      if (error instanceof AdminApiError) {
        console.error(`Admin API error (${error.status} ${error.code}): ${error.message}`);
      } else if (error instanceof Error) {
        console.error(`Error: ${error.message}`);
      } else {
        console.error(`Error: ${String(error)}`);
      }
      process.exitCode = 1;
    });
}
