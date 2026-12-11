import { isValidCategoryId, resolveAppGitHubRepo } from "@tshop/shared";
import type {
  AdminApp,
  AppStatus,
  BulkGitHubStarsItem,
  BulkUpdateGitHubStarsResponse,
  CategoryId,
} from "@tshop/shared";
import {
  CliUsageError,
  parseCommandArgs,
  parseIntegerValue,
  requirePositional,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatTable, printResult } from "../output";

const GITHUB_API_BASE_URL = "https://api.github.com";
const GITHUB_USER_AGENT = "tshop-cli/0.1.0";
const DEFAULT_SYNC_CONCURRENCY = 6;

type RepoFetchOutcome =
  | { ok: true; repo: string; stars: number }
  | { ok: false; repo: string; error: string };

interface SyncSkippedApp {
  packageName: string;
  slug: string;
  reason: "no_github_repo";
}

interface SyncFailedApp {
  packageName: string;
  slug: string;
  repo: string;
  error: string;
}

interface SyncStarsReport {
  dryRun: boolean;
  scannedCount: number;
  resolvedRepoCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedCount: number;
  failedCount: number;
  results: BulkUpdateGitHubStarsResponse["results"];
  skipped: Array<SyncSkippedApp>;
  failed: Array<SyncFailedApp>;
}

export async function handleStars(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("apps stars"));
    return;
  }

  switch (subcommand) {
    case "list":
      await handleStarsList(ctx, rest);
      return;
    case "set":
      await handleStarsSet(ctx, rest);
      return;
    case "sync":
      await handleStarsSync(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown apps stars subcommand "${subcommand}". Run "tshop apps stars --help" for usage.`,
      );
  }
}

async function handleStarsList(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    status: { type: "string" },
    category: { type: "string" },
    missing: { type: "boolean" },
  });

  const status = parsed.strings.status
    ? parseAppStatus(parsed.strings.status)
    : undefined;
  const category = parsed.strings.category
    ? parseCategoryId(parsed.strings.category)
    : undefined;
  const missingOnly = Boolean(parsed.booleans.missing);

  const client = await ctx.getClient();
  const response = await client.listApps({ status, category });
  const apps = missingOnly
    ? response.apps.filter((app) => app.githubStars === null)
    : response.apps;

  const payload = {
    apps: apps.map((app) => {
      const resolved = resolveAppGitHubRepo(app);
      return {
        packageName: app.packageName,
        slug: app.slug,
        name: app.name.en,
        rehostMode: app.rehostMode,
        primaryCategory: app.primaryCategory,
        status: app.status,
        githubRepo: resolved?.repo ?? null,
        githubRepoOrigin: resolved?.origin ?? null,
        githubStars: app.githubStars,
        githubStarsUpdatedAt: app.githubStarsUpdatedAt,
      };
    }),
  };

  printResult(ctx.output, payload, (res) => {
    if (res.apps.length === 0) {
      return missingOnly
        ? "All matching apps already have GitHub stars recorded."
        : "No apps found.";
    }
    return formatTable(
      ["PACKAGE", "MODE", "CATEGORY", "GITHUB REPO", "STARS", "UPDATED"],
      res.apps.map((app) => [
        app.packageName,
        app.rehostMode,
        app.primaryCategory,
        app.githubRepo ?? "-",
        app.githubStars === null
          ? "-"
          : app.githubStars.toLocaleString("en-US"),
        app.githubStarsUpdatedAt ? app.githubStarsUpdatedAt.slice(0, 10) : "-",
      ]),
    );
  });
}

async function handleStarsSet(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });

  const packageName = requirePositional(parsed, 0, "package");
  const rawStars = requirePositional(parsed, 1, "stars");
  const githubStars = parseStarsArg(rawStars);

  const client = await ctx.getClient();
  const response = await client.updateApp(packageName, {
    githubStars,
    reason: parsed.strings.reason,
  });

  printResult(ctx.output, response, (res) =>
    res.app.githubStars === null
      ? `Cleared GitHub stars for ${res.app.packageName}.`
      : `Set GitHub stars for ${res.app.packageName} to ${res.app.githubStars.toLocaleString("en-US")}.`,
  );
}

async function handleStarsSync(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    status: { type: "string" },
    category: { type: "string" },
    app: { type: "string" },
    "dry-run": { type: "boolean" },
    reason: { type: "string" },
    "github-token": { type: "string" },
  });

  const status = parsed.strings.status
    ? parseAppStatus(parsed.strings.status)
    : undefined;
  const category = parsed.strings.category
    ? parseCategoryId(parsed.strings.category)
    : undefined;
  const singleApp = parsed.strings.app?.trim() || undefined;
  const dryRun = Boolean(parsed.booleans["dry-run"]);
  const githubToken =
    parsed.strings["github-token"]?.trim() ||
    ctx.env.GITHUB_TOKEN?.trim() ||
    ctx.env.GH_TOKEN?.trim() ||
    undefined;

  const client = await ctx.getClient();
  let targetApps: Array<AdminApp>;
  if (singleApp) {
    const res = await client.getApp(singleApp);
    targetApps = [res.app];
  } else {
    const res = await client.listApps({ status, category });
    targetApps = res.apps;
  }

  const skipped: Array<SyncSkippedApp> = [];
  const resolvedPairs: Array<{ app: AdminApp; repo: string }> = [];
  const uniqueRepos = new Set<string>();

  for (const app of targetApps) {
    const resolved = resolveAppGitHubRepo(app);
    if (resolved === null) {
      skipped.push({
        packageName: app.packageName,
        slug: app.slug,
        reason: "no_github_repo",
      });
      continue;
    }
    resolvedPairs.push({ app, repo: resolved.repo });
    uniqueRepos.add(resolved.repo);
  }

  const repoOutcomes = await fetchGitHubReposStars(
    [...uniqueRepos],
    ctx.fetchFn,
    githubToken,
  );

  const items: Array<BulkGitHubStarsItem> = [];
  const failed: Array<SyncFailedApp> = [];

  for (const pair of resolvedPairs) {
    const outcome = repoOutcomes.get(pair.repo);
    if (!outcome || !outcome.ok) {
      failed.push({
        packageName: pair.app.packageName,
        slug: pair.app.slug,
        repo: pair.repo,
        error: outcome && !outcome.ok ? outcome.error : "Missing fetch result",
      });
      continue;
    }
    items.push({
      app: pair.app.packageName,
      githubStars: outcome.stars,
    });
  }

  let bulkResponse: BulkUpdateGitHubStarsResponse = {
    dryRun,
    updatedCount: 0,
    unchangedCount: 0,
    notFoundCount: 0,
    results: [],
  };
  if (items.length > 0) {
    bulkResponse = await client.bulkUpdateGitHubStars({
      dryRun,
      reason:
        parsed.strings.reason ?? "Sync GitHub star counts from GitHub API",
      items,
    });
  }

  const report: SyncStarsReport = {
    dryRun,
    scannedCount: targetApps.length,
    resolvedRepoCount: resolvedPairs.length,
    updatedCount: bulkResponse.updatedCount,
    unchangedCount: bulkResponse.unchangedCount,
    skippedCount: skipped.length,
    failedCount: failed.length,
    results: bulkResponse.results,
    skipped,
    failed,
  };

  printResult(ctx.output, report, (res) => {
    const lines: Array<string> = [
      `${res.dryRun ? "[dry-run] " : ""}Scanned ${res.scannedCount} app(s): ${res.updatedCount} updated, ${res.unchangedCount} unchanged, ${res.skippedCount} skipped (no GitHub repo), ${res.failedCount} failed.`,
    ];

    if (res.results.length > 0) {
      lines.push(
        ...formatTable(
          ["APP", "STATUS", "BEFORE", "AFTER"],
          res.results.map((row) => [
            row.packageName ?? row.input,
            row.status,
            row.before === null ? "-" : row.before.toLocaleString("en-US"),
            row.after === null ? "-" : row.after.toLocaleString("en-US"),
          ]),
        ),
      );
    }

    if (res.failed.length > 0) {
      lines.push(
        "Failed GitHub lookups:\n" +
          res.failed
            .map(
              (item) => `  - ${item.packageName} (${item.repo}): ${item.error}`,
            )
            .join("\n"),
      );
    }

    return lines;
  });
}

async function fetchGitHubReposStars(
  repos: ReadonlyArray<string>,
  fetchFn: typeof fetch,
  githubToken?: string,
): Promise<Map<string, RepoFetchOutcome>> {
  const outcomes = new Map<string, RepoFetchOutcome>();
  if (repos.length === 0) {
    return outcomes;
  }

  let cursor = 0;
  const workerCount = Math.min(DEFAULT_SYNC_CONCURRENCY, repos.length);

  async function worker(): Promise<void> {
    while (cursor < repos.length) {
      const idx = cursor;
      cursor += 1;
      const repo = repos[idx];
      if (!repo) {
        continue;
      }
      const outcome = await fetchSingleGitHubRepoStars(
        repo,
        fetchFn,
        githubToken,
      );
      outcomes.set(repo, outcome);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return outcomes;
}

async function fetchSingleGitHubRepoStars(
  repo: string,
  fetchFn: typeof fetch,
  githubToken?: string,
): Promise<RepoFetchOutcome> {
  const [owner, name] = repo.split("/");
  const url = `${GITHUB_API_BASE_URL}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const headers = new Headers({
    Accept: "application/vnd.github+json",
    "User-Agent": GITHUB_USER_AGENT,
    "X-GitHub-Api-Version": "2022-11-28",
  });
  if (githubToken) {
    headers.set("Authorization", `Bearer ${githubToken}`);
  }

  let response: Response;
  try {
    response = await fetchFn(url, { method: "GET", headers });
  } catch (error) {
    return {
      ok: false,
      repo,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const rateHint =
      response.status === 403 && remaining === "0"
        ? " (GitHub API rate limit exceeded; pass --github-token or set GITHUB_TOKEN)"
        : "";
    return {
      ok: false,
      repo,
      error: `HTTP ${response.status}${rateHint}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return { ok: false, repo, error: "Invalid JSON response from GitHub API" };
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("stargazers_count" in parsed) ||
    typeof parsed.stargazers_count !== "number" ||
    !Number.isInteger(parsed.stargazers_count) ||
    parsed.stargazers_count < 0
  ) {
    return {
      ok: false,
      repo,
      error: 'GitHub API response missing integer "stargazers_count"',
    };
  }

  return { ok: true, repo, stars: parsed.stargazers_count };
}

function parseStarsArg(raw: string): number | null {
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === "none" ||
    normalized === "null" ||
    normalized === "clear" ||
    normalized === "-"
  ) {
    return null;
  }
  const value = parseIntegerValue(raw, "stars");
  if (value < 0) {
    throw new CliUsageError(
      `Invalid stars count "${raw}". Expected an integer >= 0 or "none".`,
    );
  }
  return value;
}

function parseAppStatus(raw: string): AppStatus {
  switch (raw) {
    case "draft":
    case "published":
    case "delisted":
      return raw;
    default:
      throw new CliUsageError(
        `Invalid status "${raw}". Expected draft, published, or delisted.`,
      );
  }
}

function parseCategoryId(raw: string): CategoryId {
  const trimmed = raw.trim();
  if (!isValidCategoryId(trimmed)) {
    throw new CliUsageError(
      `Invalid category "${raw}". Expected a lowercase slug (e.g. emulators, utilities).`,
    );
  }
  return trimmed;
}
