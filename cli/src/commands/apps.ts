import { randomBytes } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AdminApiError, isValidCategoryId } from "@tshop/shared";
import type {
  AdminApp,
  AppStatus,
  CategoryId,
  CreateAppRequest,
  JsonObject,
  JsonValue,
  Localized,
  RehostMode,
  SourceType,
  UpdateAppRequest,
} from "@tshop/shared";
import {
  CliUsageError,
  coerceLocalizedArrayValue,
  coerceLocalizedValue,
  isJsonObject,
  parseCommandArgs,
  parseIntegerValue,
  parseJsonObjectText,
  parseLocalizedArrayInput,
  parseLocalizedInput,
  parseNumberValue,
  parsePositiveIntegerValue,
  parseStringList,
  readJsonFileOrStdin,
  requirePositional,
  requireStringFlag,
} from "../args";
import type { CliContext, ParsedArgs } from "../args";
import { getHelpText } from "../help";
import { formatTable, printResult } from "../output";
import { handleCerts } from "./certs";
import { handleKeywords } from "./keywords";
import { handleStars } from "./stars";

const DEFAULT_BACKDROP_COLORS: [string, string] = ["#2b3142", "#181c26"];
const DEFAULT_BACKDROP_ANGLE = 160;
const DEFAULT_ICON_SCALE = 1;
const DEFAULT_SEED_RANK = 100;

const VALID_APP_STATUSES: ReadonlySet<string> = new Set<AppStatus>([
  "draft",
  "published",
  "delisted",
]);
const VALID_REHOST_MODES: ReadonlySet<string> = new Set<RehostMode>([
  "rehost",
  "landing",
]);
const VALID_SOURCE_TYPES: ReadonlySet<string> = new Set<SourceType>([
  "github_release",
  "json_feed",
  "html_links",
  "direct_url",
  "custom",
  "none",
]);

interface EditableAppDocument {
  slug: string;
  rehostMode: RehostMode;
  landingReason: Localized | null;
  landingUrl: string | null;
  name: Localized;
  summary: Localized;
  description: Localized<Array<string>>;
  compatNotes: Localized<Array<string>> | null;
  publisher: string;
  homepageUrl: string;
  primaryCategory: CategoryId;
  searchTags: Array<string>;
  capabilities: Array<string>;
  backdropColors: [string] | [string, string];
  backdropAngle: number;
  iconScale: number;
  seedRank: number;
  editorialPin: number | null;
  githubStars: number | null;
  sourceType: SourceType;
  sourceConfig: JsonObject;
  licenseSpdx: string;
  licenseNotes: string | null;
}

export type AppNestedHandler = (
  ctx: CliContext,
  argv: ReadonlyArray<string>,
) => Promise<void>;

export interface AppSubhandlers {
  assets?: AppNestedHandler;
  releases?: AppNestedHandler;
}

export async function handleApps(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
  subhandlers: AppSubhandlers = {},
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("apps"));
    return;
  }

  switch (subcommand) {
    case "list":
      await handleAppsList(ctx, rest);
      return;
    case "get":
      await handleAppsGet(ctx, rest);
      return;
    case "add":
      await handleAppsAdd(ctx, rest);
      return;
    case "apply":
      await handleAppsApply(ctx, rest);
      return;
    case "edit":
      await handleAppsEdit(ctx, rest);
      return;
    case "set":
      await handleAppsSet(ctx, rest);
      return;
    case "publish":
      await handleAppsPublish(ctx, rest);
      return;
    case "delist":
      await handleAppsDelist(ctx, rest);
      return;
    case "delete":
      await handleAppsDelete(ctx, rest);
      return;
    case "certs":
      await handleCerts(ctx, rest);
      return;
    case "keywords":
      await handleKeywords(ctx, rest);
      return;
    case "stars":
      await handleStars(ctx, rest);
      return;
    case "assets":
      if (!subhandlers.assets) {
        throw new Error("Assets handler is not configured.");
      }
      await subhandlers.assets(ctx, rest);
      return;
    case "releases":
      if (!subhandlers.releases) {
        throw new Error("Releases handler is not configured.");
      }
      await subhandlers.releases(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown apps subcommand "${subcommand}". Run "tshop apps --help" for usage.`,
      );
  }
}

async function handleAppsList(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    status: { type: "string" },
    category: { type: "string" },
  });

  const status = parsed.strings.status
    ? parseAppStatus(parsed.strings.status)
    : undefined;
  const category = parsed.strings.category
    ? parseCategoryId(parsed.strings.category)
    : undefined;

  const client = await ctx.getClient();
  const response = await client.listApps({ status, category });

  printResult(ctx.output, response, (res) => {
    if (res.apps.length === 0) {
      return "No apps found.";
    }
    return formatTable(
      ["PACKAGE", "SLUG", "STATUS", "MODE", "CATEGORY", "STARS", "SEED", "PIN"],
      res.apps.map((app) => [
        app.packageName,
        app.slug,
        app.status,
        app.rehostMode,
        app.primaryCategory,
        app.githubStars === null
          ? "-"
          : app.githubStars.toLocaleString("en-US"),
        String(app.seedRank),
        app.editorialPin === null ? "-" : String(app.editorialPin),
      ]),
    );
  });
}

async function handleAppsGet(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const packageName = requirePositional(parsed, 0, "package");
  const client = await ctx.getClient();
  const response = await client.getApp(packageName);

  printResult(ctx.output, response, (res) => {
    const app = res.app;
    return [
      `${app.name.en} (${app.packageName})`,
      `Slug:        ${app.slug}`,
      `Status:      ${app.status} (${app.rehostMode})`,
      `Category:    ${app.primaryCategory}`,
      `Publisher:   ${app.publisher}`,
      `Homepage:    ${app.homepageUrl}`,
      `License:     ${app.licenseSpdx}`,
      `Seed rank:   ${app.seedRank}${app.editorialPin !== null ? ` (pin #${app.editorialPin})` : ""}`,
      `GH stars:    ${app.githubStars === null ? "(none)" : app.githubStars.toLocaleString("en-US")}${app.githubStarsUpdatedAt ? ` (updated ${app.githubStarsUpdatedAt.slice(0, 10)})` : ""}`,
      `Search tags: ${app.searchTags.length > 0 ? app.searchTags.join(", ") : "(none)"}`,
      `Certs:       ${res.certs.filter((c) => c.active).length} active / ${res.certs.length} total`,
      `Releases:    ${res.releases.length} (approved: ${app.approvedReleaseId ?? "none"})`,
      `Assets:      ${res.assets.length}`,
    ];
  });
}

async function handleAppsAdd(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    file: { type: "string", alias: "f" },
    package: { type: "string" },
    slug: { type: "string" },
    "rehost-mode": { type: "string" },
    "landing-url": { type: "string" },
    "landing-reason": { type: "string" },
    name: { type: "string" },
    summary: { type: "string" },
    description: { type: "string[]" },
    "compat-notes": { type: "string[]" },
    publisher: { type: "string" },
    homepage: { type: "string" },
    category: { type: "string" },
    "search-tags": { type: "string[]" },
    tags: { type: "string[]" },
    keywords: { type: "string[]" },
    capabilities: { type: "string[]" },
    backdrop: { type: "string" },
    "backdrop-colors": { type: "string" },
    "backdrop-angle": { type: "string" },
    "icon-scale": { type: "string" },
    "seed-rank": { type: "string" },
    pin: { type: "string" },
    "editorial-pin": { type: "string" },
    "github-stars": { type: "string" },
    "source-type": { type: "string" },
    "source-config": { type: "string" },
    license: { type: "string" },
    "license-spdx": { type: "string" },
    "license-notes": { type: "string" },
  });

  const baseRecord = parsed.strings.file
    ? unwrapAppInputRecord(
        await readJsonFileOrStdin(parsed.strings.file, ctx.readStdin),
        parsed.strings.file,
      )
    : {};

  const request = buildCreateAppRequest(baseRecord, parsed);
  const client = await ctx.getClient();
  const response = await client.createApp(request);

  printResult(
    ctx.output,
    response,
    (res) =>
      `Created app ${res.app.packageName} (${res.app.slug}) [${res.app.status}].`,
  );
}

async function handleAppsApply(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    file: { type: "string", alias: "f" },
    reason: { type: "string" },
  });

  const filePath = requireStringFlag(parsed, "file", "-f / --file");
  const raw = await readJsonFileOrStdin(filePath, ctx.readStdin);
  const record = unwrapAppInputRecord(raw, filePath);
  const createPayload = buildCreateAppRequest(record, emptyParsedArgs());

  const client = await ctx.getClient();
  let exists: boolean;
  try {
    await client.getApp(createPayload.packageName);
    exists = true;
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) {
      exists = false;
    } else {
      throw error;
    }
  }

  if (!exists) {
    const created = await client.createApp(createPayload);
    printResult(
      ctx.output,
      { action: "created" as const, app: created.app },
      (res) => `Created app ${res.app.packageName} (${res.app.slug}).`,
    );
    return;
  }

  const { packageName, ...updateFields } = createPayload;
  const updateBody: UpdateAppRequest = {
    ...updateFields,
    reason: parsed.strings.reason,
  };
  const updated = await client.updateApp(packageName, updateBody);
  printResult(
    ctx.output,
    { action: "updated" as const, app: updated.app },
    (res) => `Updated app ${res.app.packageName} (${res.app.slug}).`,
  );
}

async function handleAppsEdit(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const client = await ctx.getClient();
  const existing = await client.getApp(packageName);

  const initialDoc = toEditableAppDocument(existing.app);
  const initialJson = `${JSON.stringify(initialDoc, null, 2)}\n`;
  const safeName = packageName.replaceAll(/[^A-Za-z0-9._-]/g, "_");
  const tempPath = join(
    tmpdir(),
    `tshop-edit-${safeName}-${randomBytes(4).toString("hex")}.json`,
  );

  await writeFile(tempPath, initialJson, "utf8");
  try {
    const editorCommand = resolveEditorCommand(ctx.env);
    const editorResult = await ctx.runCommand([...editorCommand, tempPath], {
      cwd: ctx.cwd,
      env: ctx.env,
      inheritStdio: true,
    });
    if (editorResult.exitCode !== 0) {
      throw new Error(
        `Editor "${editorCommand.join(" ")}" exited with code ${editorResult.exitCode}.`,
      );
    }

    const editedRaw = await readFile(tempPath, "utf8");
    if (editedRaw === initialJson) {
      printResult(
        ctx.output,
        { updated: false, app: existing.app },
        () => `No changes made to ${packageName}.`,
      );
      return;
    }

    const editedRecord = parseJsonObjectText(editedRaw, tempPath);
    const updateBody = buildUpdateFromEditedDocument(
      editedRecord,
      parsed.strings.reason,
    );
    const response = await client.updateApp(packageName, updateBody);
    printResult(
      ctx.output,
      { updated: true, app: response.app },
      (res) => `Updated app ${res.app.packageName}.`,
    );
  } finally {
    await rm(tempPath, { force: true });
  }
}

async function handleAppsSet(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    slug: { type: "string" },
    "rehost-mode": { type: "string" },
    "landing-url": { type: "string" },
    "landing-reason": { type: "string" },
    name: { type: "string" },
    summary: { type: "string" },
    description: { type: "string[]" },
    "compat-notes": { type: "string[]" },
    publisher: { type: "string" },
    homepage: { type: "string" },
    category: { type: "string" },
    "search-tags": { type: "string[]" },
    tags: { type: "string[]" },
    keywords: { type: "string[]" },
    "add-search-tags": { type: "string[]" },
    "add-keywords": { type: "string[]" },
    "remove-search-tags": { type: "string[]" },
    "remove-keywords": { type: "string[]" },
    "clear-search-tags": { type: "boolean" },
    "clear-keywords": { type: "boolean" },
    capabilities: { type: "string[]" },
    backdrop: { type: "string" },
    "backdrop-colors": { type: "string" },
    "backdrop-angle": { type: "string" },
    "icon-scale": { type: "string" },
    "seed-rank": { type: "string" },
    pin: { type: "string" },
    "editorial-pin": { type: "string" },
    "clear-pin": { type: "boolean" },
    "github-stars": { type: "string" },
    "clear-github-stars": { type: "boolean" },
    "source-type": { type: "string" },
    "source-config": { type: "string" },
    license: { type: "string" },
    "license-spdx": { type: "string" },
    "license-notes": { type: "string" },
    reason: { type: "string" },
  });

  const packageName = requirePositional(parsed, 0, "package");
  const patch: UpdateAppRequest = {};
  let fieldCount = 0;

  if (parsed.strings.slug !== undefined) {
    patch.slug = parsed.strings.slug;
    fieldCount++;
  }
  if (parsed.strings["rehost-mode"] !== undefined) {
    patch.rehostMode = parseRehostMode(parsed.strings["rehost-mode"]);
    fieldCount++;
  }
  if (parsed.strings["landing-url"] !== undefined) {
    patch.landingUrl = parsed.strings["landing-url"] || null;
    fieldCount++;
  }
  if (parsed.strings["landing-reason"] !== undefined) {
    patch.landingReason = parsed.strings["landing-reason"]
      ? parseLocalizedInput(
          parsed.strings["landing-reason"],
          "--landing-reason",
        )
      : null;
    fieldCount++;
  }
  if (parsed.strings.name !== undefined) {
    patch.name = parseLocalizedInput(parsed.strings.name, "--name");
    fieldCount++;
  }
  if (parsed.strings.summary !== undefined) {
    patch.summary = parseLocalizedInput(parsed.strings.summary, "--summary");
    fieldCount++;
  }
  if (parsed.multi.description.length > 0) {
    patch.description = parseLocalizedArrayInput(
      parsed.multi.description,
      "--description",
    );
    fieldCount++;
  }
  if (parsed.multi["compat-notes"].length > 0) {
    patch.compatNotes = parseLocalizedArrayInput(
      parsed.multi["compat-notes"],
      "--compat-notes",
    );
    fieldCount++;
  }
  if (parsed.strings.publisher !== undefined) {
    patch.publisher = parsed.strings.publisher;
    fieldCount++;
  }
  if (parsed.strings.homepage !== undefined) {
    patch.homepageUrl = parsed.strings.homepage;
    fieldCount++;
  }
  if (parsed.strings.category !== undefined) {
    patch.primaryCategory = parseCategoryId(parsed.strings.category);
    fieldCount++;
  }
  const tagFlags = [
    ...parsed.multi["search-tags"],
    ...parsed.multi.tags,
    ...parsed.multi.keywords,
  ];
  const addTagFlags = [
    ...parsed.multi["add-search-tags"],
    ...parsed.multi["add-keywords"],
  ];
  const removeTagFlags = [
    ...parsed.multi["remove-search-tags"],
    ...parsed.multi["remove-keywords"],
  ];
  const clearTags = Boolean(
    parsed.booleans["clear-search-tags"] || parsed.booleans["clear-keywords"],
  );

  if (
    (clearTags || tagFlags.length > 0) &&
    (addTagFlags.length > 0 || removeTagFlags.length > 0)
  ) {
    throw new CliUsageError(
      "Cannot combine --search-tags/--keywords/--clear-keywords with --add-keywords or --remove-keywords.",
    );
  }
  if (clearTags && tagFlags.length > 0) {
    throw new CliUsageError(
      "Cannot combine --clear-keywords/--clear-search-tags with --search-tags/--keywords.",
    );
  }

  if (clearTags) {
    patch.searchTags = [];
    fieldCount++;
  } else if (tagFlags.length > 0) {
    patch.searchTags = parseStringList(tagFlags);
    fieldCount++;
  } else {
    if (addTagFlags.length > 0) {
      patch.addSearchTags = parseStringList(addTagFlags);
      fieldCount++;
    }
    if (removeTagFlags.length > 0) {
      patch.removeSearchTags = parseStringList(removeTagFlags);
      fieldCount++;
    }
  }
  if (parsed.multi.capabilities.length > 0) {
    patch.capabilities = parseStringList(parsed.multi.capabilities);
    fieldCount++;
  }
  const backdropFlag =
    parsed.strings["backdrop-colors"] ?? parsed.strings.backdrop;
  if (backdropFlag !== undefined) {
    patch.backdropColors = parseBackdropFlag(backdropFlag);
    fieldCount++;
  }
  if (parsed.strings["backdrop-angle"] !== undefined) {
    patch.backdropAngle = parseNumberValue(
      parsed.strings["backdrop-angle"],
      "--backdrop-angle",
    );
    fieldCount++;
  }
  if (parsed.strings["icon-scale"] !== undefined) {
    patch.iconScale = parseNumberValue(
      parsed.strings["icon-scale"],
      "--icon-scale",
    );
    fieldCount++;
  }
  if (parsed.strings["seed-rank"] !== undefined) {
    patch.seedRank = parsePositiveIntegerValue(
      parsed.strings["seed-rank"],
      "--seed-rank",
    );
    fieldCount++;
  }
  const pinFlag = parsed.strings["editorial-pin"] ?? parsed.strings.pin;
  if (parsed.booleans["clear-pin"]) {
    patch.editorialPin = null;
    fieldCount++;
  } else if (pinFlag !== undefined) {
    patch.editorialPin = parsePositiveIntegerValue(pinFlag, "--pin");
    fieldCount++;
  }
  if (parsed.booleans["clear-github-stars"]) {
    patch.githubStars = null;
    fieldCount++;
  } else if (parsed.strings["github-stars"] !== undefined) {
    patch.githubStars = parseNonNegativeIntegerValue(
      parsed.strings["github-stars"],
      "--github-stars",
    );
    fieldCount++;
  }
  if (parsed.strings["source-type"] !== undefined) {
    patch.sourceType = parseSourceType(parsed.strings["source-type"]);
    fieldCount++;
  }
  if (parsed.strings["source-config"] !== undefined) {
    patch.sourceConfig = parseJsonObjectText(
      parsed.strings["source-config"],
      "--source-config",
    );
    fieldCount++;
  }
  const licenseFlag = parsed.strings["license-spdx"] ?? parsed.strings.license;
  if (licenseFlag !== undefined) {
    patch.licenseSpdx = licenseFlag;
    fieldCount++;
  }
  if (parsed.strings["license-notes"] !== undefined) {
    patch.licenseNotes = parsed.strings["license-notes"] || null;
    fieldCount++;
  }

  if (fieldCount === 0) {
    throw new CliUsageError(
      "Specify at least one field to update (e.g. --seed-rank, --pin, --clear-pin, --rehost-mode).",
    );
  }
  if (parsed.strings.reason !== undefined) {
    patch.reason = parsed.strings.reason;
  }

  const client = await ctx.getClient();
  const response = await client.updateApp(packageName, patch);
  printResult(
    ctx.output,
    response,
    (res) => `Updated ${res.app.packageName} (${res.app.status}).`,
  );
}

async function handleAppsPublish(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const client = await ctx.getClient();
  const response = await client.updateAppStatus(packageName, {
    status: "published",
    reason: parsed.strings.reason,
  });
  printResult(
    ctx.output,
    response,
    (res) => `Published app ${res.app.packageName}.`,
  );
}

async function handleAppsDelist(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
    "immediate-gc": { type: "boolean" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const reason = requireStringFlag(parsed, "reason");

  const client = await ctx.getClient();
  const response = await client.updateAppStatus(packageName, {
    status: "delisted",
    reason,
    immediateGc: parsed.booleans["immediate-gc"],
  });
  printResult(
    ctx.output,
    response,
    (res) =>
      `Delisted app ${res.app.packageName}${parsed.booleans["immediate-gc"] ? " (immediate GC scheduled)" : ""}.`,
  );
}

async function handleAppsDelete(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const reason = requireStringFlag(parsed, "reason");

  const client = await ctx.getClient();
  const response = await client.deleteApp(packageName, { reason });
  printResult(ctx.output, response, (res) => `Deleted app ${res.packageName}.`);
}

function buildCreateAppRequest(
  base: JsonObject,
  parsed: ParsedArgs,
): CreateAppRequest {
  const packageName =
    parsed.strings.package?.trim() ||
    readRequiredStringField(base, "packageName");
  const slug =
    parsed.strings.slug?.trim() || readRequiredStringField(base, "slug");

  const rawRehostMode =
    parsed.strings["rehost-mode"] ??
    (typeof base.rehostMode === "string" ? base.rehostMode : "rehost");
  const rehostMode = parseRehostMode(rawRehostMode);

  const name =
    parsed.strings.name !== undefined
      ? parseLocalizedInput(parsed.strings.name, "--name")
      : base.name !== undefined
        ? coerceLocalizedValue(base.name, "name")
        : missingField("name");

  const summary =
    parsed.strings.summary !== undefined
      ? parseLocalizedInput(parsed.strings.summary, "--summary")
      : base.summary !== undefined
        ? coerceLocalizedValue(base.summary, "summary")
        : missingField("summary");

  const description =
    parsed.multi.description.length > 0
      ? parseLocalizedArrayInput(parsed.multi.description, "--description")
      : base.description !== undefined
        ? coerceLocalizedArrayValue(base.description, "description")
        : missingField("description");

  const compatNotes =
    parsed.multi["compat-notes"].length > 0
      ? parseLocalizedArrayInput(parsed.multi["compat-notes"], "--compat-notes")
      : base.compatNotes !== undefined && base.compatNotes !== null
        ? coerceLocalizedArrayValue(base.compatNotes, "compatNotes")
        : null;

  const publisher =
    parsed.strings.publisher?.trim() ||
    readRequiredStringField(base, "publisher");
  const homepageUrl =
    parsed.strings.homepage?.trim() ||
    readRequiredStringField(base, "homepageUrl");

  const rawCategory =
    parsed.strings.category ??
    (typeof base.primaryCategory === "string"
      ? base.primaryCategory
      : undefined);
  if (!rawCategory) {
    missingField("primaryCategory (--category)");
  }
  const primaryCategory = parseCategoryId(rawCategory);

  const flagTags = [
    ...parsed.multi["search-tags"],
    ...parsed.multi.tags,
    ...parsed.multi.keywords,
  ];
  const searchTags =
    flagTags.length > 0
      ? parseStringList(flagTags)
      : (coerceOptionalStringArray(base.searchTags, "searchTags") ?? []);

  const capabilities =
    parsed.multi.capabilities.length > 0
      ? parseStringList(parsed.multi.capabilities)
      : (coerceOptionalStringArray(base.capabilities, "capabilities") ?? []);

  const backdropFlag =
    parsed.strings["backdrop-colors"] ?? parsed.strings.backdrop;
  const backdropColors =
    backdropFlag !== undefined
      ? parseBackdropFlag(backdropFlag)
      : base.backdropColors !== undefined
        ? coerceBackdropColors(base.backdropColors)
        : DEFAULT_BACKDROP_COLORS;

  const backdropAngle =
    parsed.strings["backdrop-angle"] !== undefined
      ? parseNumberValue(parsed.strings["backdrop-angle"], "--backdrop-angle")
      : typeof base.backdropAngle === "number"
        ? base.backdropAngle
        : DEFAULT_BACKDROP_ANGLE;

  const iconScale =
    parsed.strings["icon-scale"] !== undefined
      ? parseNumberValue(parsed.strings["icon-scale"], "--icon-scale")
      : typeof base.iconScale === "number"
        ? base.iconScale
        : DEFAULT_ICON_SCALE;

  const seedRank =
    parsed.strings["seed-rank"] !== undefined
      ? parsePositiveIntegerValue(parsed.strings["seed-rank"], "--seed-rank")
      : typeof base.seedRank === "number"
        ? base.seedRank
        : DEFAULT_SEED_RANK;

  const pinFlag = parsed.strings["editorial-pin"] ?? parsed.strings.pin;
  const editorialPin =
    pinFlag !== undefined
      ? parsePositiveIntegerValue(pinFlag, "--pin")
      : typeof base.editorialPin === "number"
        ? base.editorialPin
        : null;

  const githubStars =
    parsed.strings["github-stars"] !== undefined
      ? parseNonNegativeIntegerValue(
          parsed.strings["github-stars"],
          "--github-stars",
        )
      : typeof base.githubStars === "number"
        ? parseNonNegativeIntegerValue(String(base.githubStars), "githubStars")
        : null;

  const rawSourceType =
    parsed.strings["source-type"] ??
    (typeof base.sourceType === "string" ? base.sourceType : "none");
  const sourceType = parseSourceType(rawSourceType);

  const sourceConfig =
    parsed.strings["source-config"] !== undefined
      ? parseJsonObjectText(parsed.strings["source-config"], "--source-config")
      : isJsonObject(base.sourceConfig)
        ? base.sourceConfig
        : {};

  const licenseSpdx =
    parsed.strings["license-spdx"]?.trim() ||
    parsed.strings.license?.trim() ||
    readRequiredStringField(base, "licenseSpdx");

  const licenseNotes =
    parsed.strings["license-notes"] ??
    (typeof base.licenseNotes === "string" ? base.licenseNotes : null);

  const landingUrl =
    parsed.strings["landing-url"] ??
    (typeof base.landingUrl === "string" ? base.landingUrl : null);

  const landingReason =
    parsed.strings["landing-reason"] !== undefined
      ? parseLocalizedInput(
          parsed.strings["landing-reason"],
          "--landing-reason",
        )
      : base.landingReason !== undefined && base.landingReason !== null
        ? coerceLocalizedValue(base.landingReason, "landingReason")
        : null;

  return {
    packageName,
    slug,
    rehostMode,
    landingReason,
    landingUrl,
    name,
    summary,
    description,
    compatNotes,
    publisher,
    homepageUrl,
    primaryCategory,
    searchTags,
    capabilities,
    backdropColors,
    backdropAngle,
    iconScale,
    seedRank,
    editorialPin,
    githubStars,
    sourceType,
    sourceConfig,
    licenseSpdx,
    licenseNotes,
  };
}

function buildUpdateFromEditedDocument(
  record: JsonObject,
  reason?: string,
): UpdateAppRequest {
  const patch: UpdateAppRequest = {
    slug: readRequiredStringField(record, "slug"),
    rehostMode: parseRehostMode(readRequiredStringField(record, "rehostMode")),
    landingReason:
      record.landingReason === null || record.landingReason === undefined
        ? null
        : coerceLocalizedValue(record.landingReason, "landingReason"),
    landingUrl:
      typeof record.landingUrl === "string" ? record.landingUrl : null,
    name: coerceLocalizedValue(record.name, "name"),
    summary: coerceLocalizedValue(record.summary, "summary"),
    description: coerceLocalizedArrayValue(record.description, "description"),
    compatNotes:
      record.compatNotes === null || record.compatNotes === undefined
        ? null
        : coerceLocalizedArrayValue(record.compatNotes, "compatNotes"),
    publisher: readRequiredStringField(record, "publisher"),
    homepageUrl: readRequiredStringField(record, "homepageUrl"),
    primaryCategory: parseCategoryId(
      readRequiredStringField(record, "primaryCategory"),
    ),
    searchTags:
      coerceOptionalStringArray(record.searchTags, "searchTags") ?? [],
    capabilities:
      coerceOptionalStringArray(record.capabilities, "capabilities") ?? [],
    backdropColors: coerceBackdropColors(record.backdropColors),
    backdropAngle:
      typeof record.backdropAngle === "number"
        ? record.backdropAngle
        : DEFAULT_BACKDROP_ANGLE,
    iconScale:
      typeof record.iconScale === "number"
        ? record.iconScale
        : DEFAULT_ICON_SCALE,
    seedRank:
      typeof record.seedRank === "number"
        ? parseIntegerValue(String(record.seedRank), "seedRank")
        : DEFAULT_SEED_RANK,
    editorialPin:
      typeof record.editorialPin === "number" ? record.editorialPin : null,
    githubStars:
      typeof record.githubStars === "number"
        ? parseNonNegativeIntegerValue(
            String(record.githubStars),
            "githubStars",
          )
        : null,
    sourceType: parseSourceType(
      typeof record.sourceType === "string" ? record.sourceType : "none",
    ),
    sourceConfig: isJsonObject(record.sourceConfig) ? record.sourceConfig : {},
    licenseSpdx: readRequiredStringField(record, "licenseSpdx"),
    licenseNotes:
      typeof record.licenseNotes === "string" ? record.licenseNotes : null,
  };

  if (reason !== undefined) {
    patch.reason = reason;
  }
  return patch;
}

function toEditableAppDocument(app: AdminApp): EditableAppDocument {
  return {
    slug: app.slug,
    rehostMode: app.rehostMode,
    landingReason: app.landingReason,
    landingUrl: app.landingUrl,
    name: app.name,
    summary: app.summary,
    description: app.description,
    compatNotes: app.compatNotes,
    publisher: app.publisher,
    homepageUrl: app.homepageUrl,
    primaryCategory: app.primaryCategory,
    searchTags: app.searchTags,
    capabilities: app.capabilities,
    backdropColors: app.backdropColors,
    backdropAngle: app.backdropAngle,
    iconScale: app.iconScale,
    seedRank: app.seedRank,
    editorialPin: app.editorialPin,
    githubStars: app.githubStars,
    sourceType: app.sourceType,
    sourceConfig: app.sourceConfig,
    licenseSpdx: app.licenseSpdx,
    licenseNotes: app.licenseNotes,
  };
}

function unwrapAppInputRecord(raw: JsonValue, label: string): JsonObject {
  if (!isJsonObject(raw)) {
    throw new CliUsageError(`${label} must contain a JSON object.`);
  }
  if (isJsonObject(raw.app)) {
    return raw.app;
  }
  return raw;
}

function resolveEditorCommand(
  env: Record<string, string | undefined>,
): Array<string> {
  const editorText = env.VISUAL?.trim() || env.EDITOR?.trim() || "vi";
  return editorText.split(/\s+/).filter((part) => part.length > 0);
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
      `Invalid category "${value}". Expected a lowercase slug ID (e.g. "emulators", "pc-emulation"). Run "tshop store categories list" to view configured categories.`,
    );
  }
  return trimmed;
}

function parseRehostMode(value: string): RehostMode {
  if (!VALID_REHOST_MODES.has(value)) {
    throw new CliUsageError(
      `Invalid rehostMode "${value}". Expected rehost or landing.`,
    );
  }
  switch (value) {
    case "rehost":
    case "landing":
      return value;
    default:
      throw new CliUsageError(`Invalid rehostMode "${value}".`);
  }
}

function parseSourceType(value: string): SourceType {
  if (!VALID_SOURCE_TYPES.has(value)) {
    throw new CliUsageError(
      `Invalid sourceType "${value}". Expected github_release, json_feed, html_links, direct_url, custom, or none.`,
    );
  }
  switch (value) {
    case "github_release":
    case "json_feed":
    case "html_links":
    case "direct_url":
    case "custom":
    case "none":
      return value;
    default:
      throw new CliUsageError(`Invalid sourceType "${value}".`);
  }
}

function parseBackdropFlag(raw: string): [string] | [string, string] {
  const colors = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (colors.length === 1) {
    return [colors[0]];
  }
  if (colors.length === 2) {
    return [colors[0], colors[1]];
  }
  throw new CliUsageError(
    `--backdrop expects 1 or 2 comma-separated hex colors, got "${raw}".`,
  );
}

function coerceBackdropColors(raw: unknown): [string] | [string, string] {
  if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
    if (raw.length === 1) {
      return [raw[0]];
    }
    if (raw.length === 2) {
      return [raw[0], raw[1]];
    }
  }
  throw new CliUsageError(
    "backdropColors must be an array of 1 or 2 color strings.",
  );
}

function coerceOptionalStringArray(
  raw: unknown,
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

function readRequiredStringField(record: JsonObject, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    missingField(key);
  }
  return value.trim();
}

function missingField(name: string): never {
  throw new CliUsageError(`Missing required app field "${name}".`);
}

function parseNonNegativeIntegerValue(raw: string, label: string): number {
  const value = parseIntegerValue(raw, label);
  if (value < 0) {
    throw new CliUsageError(
      `Invalid value "${raw}" for ${label}: expected an integer >= 0.`,
    );
  }
  return value;
}

function emptyParsedArgs(): ParsedArgs {
  return {
    positionals: [],
    strings: {},
    multi: {
      description: [],
      "compat-notes": [],
      "search-tags": [],
      tags: [],
      keywords: [],
      capabilities: [],
    },
    booleans: {},
  };
}
