import { isValidCategoryId, normalizeSearchTags } from "@tshop/shared";
import type {
  AppStatus,
  BulkSearchTagsItem,
  BulkUpdateSearchTagsResponse,
  CategoryId,
  JsonObject,
  JsonValue,
  SearchTagUpdateMode,
} from "@tshop/shared";
import {
  CliUsageError,
  isJsonObject,
  parseCommandArgs,
  parseStringList,
  readJsonFileOrStdin,
  requirePositional,
  requireStringFlag,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatTable, printResult } from "../output";

const VALID_APP_STATUSES: ReadonlySet<string> = new Set<AppStatus>([
  "draft",
  "published",
  "delisted",
]);

interface ParsedBackfillPayload {
  items: Array<BulkSearchTagsItem>;
  mode?: SearchTagUpdateMode;
  reason?: string;
}

export async function handleKeywords(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("apps keywords"));
    return;
  }

  switch (subcommand) {
    case "list":
      await handleKeywordsList(ctx, rest);
      return;
    case "export":
      await handleKeywordsExport(ctx, rest);
      return;
    case "add":
      await handleKeywordsAdd(ctx, rest);
      return;
    case "remove":
      await handleKeywordsRemove(ctx, rest);
      return;
    case "set":
      await handleKeywordsSet(ctx, rest);
      return;
    case "backfill":
      await handleKeywordsBackfill(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown apps keywords subcommand "${subcommand}". Run "tshop apps keywords --help" for usage.`,
      );
  }
}

async function handleKeywordsList(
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
    ? response.apps.filter((app) => app.searchTags.length === 0)
    : response.apps;

  const payload = {
    apps: apps.map((app) => ({
      packageName: app.packageName,
      slug: app.slug,
      name: app.name.en,
      primaryCategory: app.primaryCategory,
      status: app.status,
      searchTags: app.searchTags,
    })),
  };

  printResult(ctx.output, payload, (res) => {
    if (res.apps.length === 0) {
      return missingOnly
        ? "All matching apps already have alias keywords."
        : "No apps found.";
    }
    return formatTable(
      ["PACKAGE", "SLUG", "NAME", "CATEGORY", "KEYWORDS"],
      res.apps.map((app) => [
        app.packageName,
        app.slug,
        app.name,
        app.primaryCategory,
        app.searchTags.length > 0 ? app.searchTags.join(", ") : "(none)",
      ]),
    );
  });
}

async function handleKeywordsExport(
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
    ? response.apps.filter((app) => app.searchTags.length === 0)
    : response.apps;

  const exported: Record<string, Array<string>> = {};
  for (const app of apps) {
    exported[app.packageName] = [...app.searchTags];
  }

  ctx.output.stdout(JSON.stringify(exported, null, 2));
}

async function handleKeywordsAdd(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const keywords = normalizeSearchTags(
    parseStringList(parsed.positionals.slice(1)),
  );
  if (keywords.length === 0) {
    throw new CliUsageError(
      'Provide at least one keyword to add (e.g. "tshop apps keywords add org.dolphinemu.dolphinemu gamecube wii").',
    );
  }

  const client = await ctx.getClient();
  const response = await client.updateApp(packageName, {
    addSearchTags: keywords,
    reason: parsed.strings.reason,
  });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Updated keywords for ${res.app.packageName}: ${formatKeywordList(res.app.searchTags)}`,
  );
}

async function handleKeywordsRemove(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const keywords = normalizeSearchTags(
    parseStringList(parsed.positionals.slice(1)),
  );
  if (keywords.length === 0) {
    throw new CliUsageError(
      'Provide at least one keyword to remove (e.g. "tshop apps keywords remove org.dolphinemu.dolphinemu old-tag").',
    );
  }

  const client = await ctx.getClient();
  const response = await client.updateApp(packageName, {
    removeSearchTags: keywords,
    reason: parsed.strings.reason,
  });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Updated keywords for ${res.app.packageName}: ${formatKeywordList(res.app.searchTags)}`,
  );
}

async function handleKeywordsSet(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    clear: { type: "boolean" },
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const clear = Boolean(parsed.booleans.clear);
  const rawKeywords = parsed.positionals.slice(1);

  if (clear && rawKeywords.length > 0) {
    throw new CliUsageError("Cannot combine --clear with keyword arguments.");
  }

  const keywords = clear
    ? []
    : normalizeSearchTags(parseStringList(rawKeywords));
  if (!clear && keywords.length === 0) {
    throw new CliUsageError(
      'Provide at least one keyword or pass --clear to remove all keywords (e.g. "tshop apps keywords set org.dolphinemu.dolphinemu gamecube wii").',
    );
  }

  const client = await ctx.getClient();
  const response = await client.updateApp(packageName, {
    searchTags: keywords,
    reason: parsed.strings.reason,
  });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Set keywords for ${res.app.packageName}: ${formatKeywordList(res.app.searchTags)}`,
  );
}

async function handleKeywordsBackfill(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    file: { type: "string", alias: "f" },
    replace: { type: "boolean" },
    "dry-run": { type: "boolean" },
    reason: { type: "string" },
  });

  const filePath = requireStringFlag(parsed, "file", "-f / --file");
  const raw = await readJsonFileOrStdin(filePath, ctx.readStdin);
  const payload = parseBackfillPayload(raw, filePath);

  const mode: SearchTagUpdateMode = parsed.booleans.replace
    ? "replace"
    : (payload.mode ?? "merge");
  const dryRun = Boolean(parsed.booleans["dry-run"]);
  const reason = parsed.strings.reason ?? payload.reason;

  const client = await ctx.getClient();
  const response = await client.bulkUpdateSearchTags({
    mode,
    dryRun,
    reason,
    items: payload.items,
  });

  printResult(ctx.output, response, (res) => formatBackfillSummary(res));
}

function parseBackfillPayload(
  raw: JsonValue,
  label: string,
): ParsedBackfillPayload {
  if (Array.isArray(raw)) {
    return { items: parseBackfillItemArray(raw, label) };
  }

  if (!isJsonObject(raw)) {
    throw new CliUsageError(
      `${label} must contain a JSON object map ({"packageOrSlug": ["keyword", ...]}), an {"items": [...]} envelope, or an array of backfill items.`,
    );
  }

  if ("items" in raw) {
    if (!Array.isArray(raw.items)) {
      throw new CliUsageError(`${label}: "items" must be an array.`);
    }
    let mode: SearchTagUpdateMode | undefined;
    if (raw.mode !== undefined) {
      if (raw.mode === "merge" || raw.mode === "replace") {
        mode = raw.mode;
      } else {
        throw new CliUsageError(
          `${label}: "mode" must be "merge" or "replace".`,
        );
      }
    }
    const reason =
      typeof raw.reason === "string" && raw.reason.trim().length > 0
        ? raw.reason.trim()
        : undefined;
    return {
      items: parseBackfillItemArray(raw.items, label),
      mode,
      reason,
    };
  }

  const entries = Object.entries(raw);
  if (entries.length === 0) {
    throw new CliUsageError(
      `${label} must contain at least one app keyword entry.`,
    );
  }

  const items: Array<BulkSearchTagsItem> = [];
  for (const [appKey, value] of entries) {
    const trimmedKey = appKey.trim();
    if (trimmedKey.length === 0) {
      throw new CliUsageError(`${label} contains an empty app key.`);
    }
    if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
      items.push({ app: trimmedKey, searchTags: value });
      continue;
    }
    if (isJsonObject(value)) {
      const searchTags = readOptionalKeywordArray(
        value.searchTags ?? value.keywords,
        `${label}["${trimmedKey}"].searchTags`,
      );
      const removeSearchTags = readOptionalKeywordArray(
        value.removeSearchTags ?? value.removeKeywords,
        `${label}["${trimmedKey}"].removeSearchTags`,
      );
      if (searchTags === undefined && removeSearchTags === undefined) {
        throw new CliUsageError(
          `${label}["${trimmedKey}"] must define "searchTags" (or "keywords") and/or "removeSearchTags".`,
        );
      }
      items.push({
        app: trimmedKey,
        searchTags,
        removeSearchTags,
      });
      continue;
    }
    throw new CliUsageError(
      `${label}["${trimmedKey}"] must be a string array of keywords or an object with "searchTags"/"removeSearchTags".`,
    );
  }

  return { items };
}

function parseBackfillItemArray(
  rawItems: ReadonlyArray<JsonValue>,
  label: string,
): Array<BulkSearchTagsItem> {
  if (rawItems.length === 0) {
    throw new CliUsageError(`${label} must contain at least one item.`);
  }

  const items: Array<BulkSearchTagsItem> = [];
  for (let i = 0; i < rawItems.length; i++) {
    const entry = rawItems[i];
    if (!isJsonObject(entry)) {
      throw new CliUsageError(`${label}[${i}] must be a JSON object.`);
    }
    const app = readTargetAppKey(entry, `${label}[${i}]`);
    const searchTags = readOptionalKeywordArray(
      entry.searchTags ?? entry.keywords,
      `${label}[${i}].searchTags`,
    );
    const removeSearchTags = readOptionalKeywordArray(
      entry.removeSearchTags ?? entry.removeKeywords,
      `${label}[${i}].removeSearchTags`,
    );
    if (searchTags === undefined && removeSearchTags === undefined) {
      throw new CliUsageError(
        `${label}[${i}] must provide "searchTags" (or "keywords") and/or "removeSearchTags".`,
      );
    }
    items.push({ app, searchTags, removeSearchTags });
  }
  return items;
}

function readTargetAppKey(record: JsonObject, label: string): string {
  const candidate = record.app ?? record.packageName ?? record.slug;
  if (typeof candidate !== "string" || candidate.trim().length === 0) {
    throw new CliUsageError(
      `${label} must specify a non-empty "app", "packageName", or "slug" string.`,
    );
  }
  return candidate.trim();
}

function readOptionalKeywordArray(
  raw: JsonValue | undefined,
  label: string,
): Array<string> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
    return raw;
  }
  throw new CliUsageError(`${label} must be an array of strings.`);
}

function formatBackfillSummary(res: BulkUpdateSearchTagsResponse): string {
  const prefix = res.dryRun ? "[DRY RUN] " : "";
  const header = `${prefix}Backfill (${res.mode}): ${res.updatedCount} updated, ${res.unchangedCount} unchanged, ${res.notFoundCount} not found.`;
  const table = formatTable(
    ["INPUT", "PACKAGE", "STATUS", "ADDED", "REMOVED", "TOTAL"],
    res.results.map((item) => [
      item.input,
      item.packageName ?? "-",
      item.status,
      item.added.length > 0 ? `+${item.added.join(", ")}` : "-",
      item.removed.length > 0 ? `-${item.removed.join(", ")}` : "-",
      String(item.after.length),
    ]),
  );
  return `${header}\n\n${table}`;
}

function formatKeywordList(tags: ReadonlyArray<string>): string {
  return tags.length > 0 ? tags.join(", ") : "(none)";
}

function parseAppStatus(value: string): AppStatus {
  if (!VALID_APP_STATUSES.has(value)) {
    throw new CliUsageError(
      `Invalid status "${value}". Expected draft, published, or delisted.`,
    );
  }
  switch (value) {
    case "draft":
    case "published":
    case "delisted":
      return value;
    default:
      throw new CliUsageError(`Invalid status "${value}".`);
  }
}

function parseCategoryId(value: string): CategoryId {
  const trimmed = value.trim();
  if (!isValidCategoryId(trimmed)) {
    throw new CliUsageError(
      `Invalid category "${value}". Expected a lowercase slug ID (e.g. "emulators", "pc-emulation").`,
    );
  }
  return trimmed;
}
