import { isValidCategoryId } from "@tshop/shared";
import type {
  AdminClient,
  AlertSeverity,
  AlertStatus,
  UpdateCapabilityTagRequest,
  UpdateCategoryRequest,
} from "@tshop/shared";
import {
  CliUsageError,
  parseCommandArgs,
  parseIntegerValue,
  parseLocalizedArrayInput,
  parseLocalizedInput,
  parsePositiveIntegerValue,
  requirePositional,
  requireStringFlag,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatBytes, formatTable, printResult } from "../output";
import { handleCrashes } from "./crashes";
import { handleStoreDump, handleStoreRestore } from "./dump";

export interface PreparedClientApk {
  versionCode: number;
  versionName: string;
  sha256: string;
  sizeBytes: number;
  minSdk: number;
}

export type ClientApkPreparer = (
  ctx: CliContext,
  client: AdminClient,
  apkPath: string,
) => Promise<PreparedClientApk>;

export async function handleStore(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
  prepareClientApk?: ClientApkPreparer,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store"));
    return;
  }

  switch (subcommand) {
    case "status":
      await handleStoreStatus(ctx, rest);
      return;
    case "categories":
      await handleCategories(ctx, rest);
      return;
    case "tags":
      await handleCapabilityTags(ctx, rest);
      return;
    case "client":
      await handleClientReleases(ctx, rest, prepareClientApk);
      return;
    case "degrade":
      await handleDegrade(ctx, rest);
      return;
    case "gc":
      await handleGc(ctx, rest);
      return;
    case "audit":
      await handleAudit(ctx, rest);
      return;
    case "alerts":
      await handleAlerts(ctx, rest);
      return;
    case "crashes":
      await handleCrashes(ctx, rest);
      return;
    case "tokens":
      await handleTokens(ctx, rest);
      return;
    case "dump":
      await handleStoreDump(ctx, rest);
      return;
    case "restore":
      await handleStoreRestore(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown store subcommand "${subcommand}". Run "tshop store --help" for usage.`,
      );
  }
}

export async function handleStoreStatus(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  parseCommandArgs(argv, {});
  const client = await ctx.getClient();
  const response = await client.getOverview();
  printResult(ctx.output, response, (res) => {
    const lines = [
      `Apps:          ${res.apps.total} total (${res.apps.published} published, ${res.apps.draft} draft, ${res.apps.delisted} delisted)`,
      `Quarantined:   ${res.quarantinedReleasesCount} release(s)`,
      `Open alerts:   ${res.openAlerts.total} (${res.openAlerts.critical} critical, ${res.openAlerts.warning} warning, ${res.openAlerts.info} info)`,
      ...(res.crashReportsCount !== undefined
        ? [`Crash reports: ${res.crashReportsCount}`]
        : []),
      `Pending pub:   ${res.hasUnpublishedChanges ? `YES (latest mutation ${res.latestMutationAt ?? "unknown"})` : "no"}`,
    ];
    if (res.latestPublish) {
      lines.push(
        `Last publish:  #${res.latestPublish.id} at ${res.latestPublish.generatedAt} (${res.latestPublish.entryCount} entries, key ${res.latestPublish.keyId})`,
      );
    } else {
      lines.push("Last publish:  none");
    }
    return lines;
  });
}

export async function handleCategories(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store categories"));
    return;
  }

  switch (subcommand) {
    case "list": {
      parseCommandArgs(rest, {});
      const client = await ctx.getClient();
      const response = await client.listCategories();
      printResult(ctx.output, response, (res) => {
        if (res.categories.length === 0) {
          return "No categories configured.";
        }
        return formatTable(
          ["ID", "NAME", "ORDER", "DESCRIPTION"],
          res.categories.map((item) => [
            item.id,
            item.name.en,
            String(item.sortOrder),
            item.description?.en ?? "",
          ]),
        );
      });
      return;
    }
    case "get": {
      const parsed = parseCommandArgs(rest, {});
      const id = requirePositional(parsed, 0, "id");
      const client = await ctx.getClient();
      const response = await client.getCategory(id);
      printResult(ctx.output, response, (res) => [
        `${res.category.name.en} (${res.category.id})`,
        `Order:       ${res.category.sortOrder}`,
        `Description: ${res.category.description?.en ?? "(none)"}`,
        `Updated:     ${res.category.updatedAt}`,
      ]);
      return;
    }
    case "add": {
      const parsed = parseCommandArgs(rest, {
        name: { type: "string" },
        description: { type: "string" },
        order: { type: "string" },
      });
      const id = requirePositional(parsed, 0, "id").trim();
      if (!isValidCategoryId(id)) {
        throw new CliUsageError(
          `Invalid category id "${id}". Expected a lowercase slug (e.g. "emulators", "pc-emulation").`,
        );
      }
      const name = parseLocalizedInput(
        requireStringFlag(parsed, "name"),
        "--name",
      );
      const description =
        parsed.strings.description !== undefined
          ? parseLocalizedInput(parsed.strings.description, "--description")
          : null;
      const sortOrder =
        parsed.strings.order !== undefined
          ? parseIntegerValue(parsed.strings.order, "--order")
          : undefined;
      const client = await ctx.getClient();
      const response = await client.createCategory({
        id,
        name,
        description,
        sortOrder,
      });
      printResult(
        ctx.output,
        response,
        (res) =>
          `Added category "${res.category.id}" (${res.category.name.en}, order ${res.category.sortOrder}).`,
      );
      return;
    }
    case "set": {
      const parsed = parseCommandArgs(rest, {
        name: { type: "string" },
        description: { type: "string" },
        "clear-description": { type: "boolean" },
        order: { type: "string" },
        reason: { type: "string" },
      });
      const id = requirePositional(parsed, 0, "id").trim();
      const patch: UpdateCategoryRequest = {};
      let fieldCount = 0;

      if (parsed.strings.name !== undefined) {
        patch.name = parseLocalizedInput(parsed.strings.name, "--name");
        fieldCount++;
      }
      if (parsed.booleans["clear-description"]) {
        patch.description = null;
        fieldCount++;
      } else if (parsed.strings.description !== undefined) {
        patch.description = parseLocalizedInput(
          parsed.strings.description,
          "--description",
        );
        fieldCount++;
      }
      if (parsed.strings.order !== undefined) {
        patch.sortOrder = parseIntegerValue(parsed.strings.order, "--order");
        fieldCount++;
      }
      if (fieldCount === 0) {
        throw new CliUsageError(
          "Specify at least one field to update (--name, --description, --clear-description, --order).",
        );
      }
      if (parsed.strings.reason !== undefined) {
        patch.reason = parsed.strings.reason;
      }

      const client = await ctx.getClient();
      const response = await client.updateCategory(id, patch);
      printResult(
        ctx.output,
        response,
        (res) =>
          `Updated category "${res.category.id}" (${res.category.name.en}, order ${res.category.sortOrder}).`,
      );
      return;
    }
    case "remove": {
      const parsed = parseCommandArgs(rest, {});
      const id = requirePositional(parsed, 0, "id").trim();
      const client = await ctx.getClient();
      const response = await client.deleteCategory(id);
      printResult(
        ctx.output,
        response,
        (res) => `Removed category "${res.id}".`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        `Unknown store categories subcommand "${subcommand}". Run "tshop store categories --help" for usage.`,
      );
  }
}

export async function handleCapabilityTags(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store tags"));
    return;
  }

  switch (subcommand) {
    case "list": {
      parseCommandArgs(rest, {});
      const client = await ctx.getClient();
      const response = await client.listCapabilityTags();
      printResult(ctx.output, response, (res) => {
        if (res.capabilityTags.length === 0) {
          return "No capability tags configured.";
        }
        return formatTable(
          ["TAG", "LABEL", "MIN CLIENT"],
          res.capabilityTags.map((item) => [
            item.tag,
            item.label.en,
            String(item.minClientVersionCode),
          ]),
        );
      });
      return;
    }
    case "add": {
      const parsed = parseCommandArgs(rest, {
        label: { type: "string" },
        "min-client": { type: "string" },
      });
      const tag = requirePositional(parsed, 0, "tag");
      const label = parseLocalizedInput(
        requireStringFlag(parsed, "label"),
        "--label",
      );
      const minClientVersionCode = parsePositiveIntegerValue(
        requireStringFlag(parsed, "min-client"),
        "--min-client",
      );
      const client = await ctx.getClient();
      const response = await client.createCapabilityTag({
        tag,
        label,
        minClientVersionCode,
      });
      printResult(
        ctx.output,
        response,
        (res) =>
          `Added capability tag "${res.capabilityTag.tag}" (min client ${res.capabilityTag.minClientVersionCode}).`,
      );
      return;
    }
    case "set": {
      const parsed = parseCommandArgs(rest, {
        label: { type: "string" },
        "min-client": { type: "string" },
        reason: { type: "string" },
      });
      const tag = requirePositional(parsed, 0, "tag");
      const patch: UpdateCapabilityTagRequest = {};
      let fieldCount = 0;

      if (parsed.strings.label !== undefined) {
        patch.label = parseLocalizedInput(parsed.strings.label, "--label");
        fieldCount++;
      }
      if (parsed.strings["min-client"] !== undefined) {
        patch.minClientVersionCode = parsePositiveIntegerValue(
          parsed.strings["min-client"],
          "--min-client",
        );
        fieldCount++;
      }
      if (fieldCount === 0) {
        throw new CliUsageError(
          "Specify at least one field to update (--label or --min-client).",
        );
      }
      if (parsed.strings.reason !== undefined) {
        patch.reason = parsed.strings.reason;
      }

      const client = await ctx.getClient();
      const response = await client.updateCapabilityTag(tag, patch);
      printResult(
        ctx.output,
        response,
        (res) =>
          `Updated capability tag "${res.capabilityTag.tag}" (${res.capabilityTag.label.en}, min client ${res.capabilityTag.minClientVersionCode}).`,
      );
      return;
    }
    case "remove": {
      const parsed = parseCommandArgs(rest, {});
      const tag = requirePositional(parsed, 0, "tag");
      const client = await ctx.getClient();
      const response = await client.deleteCapabilityTag(tag);
      printResult(
        ctx.output,
        response,
        (res) => `Removed capability tag "${res.tag}".`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        `Unknown store tags subcommand "${subcommand}". Run "tshop store tags --help" for usage.`,
      );
  }
}

export async function handleClientReleases(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
  prepareClientApk?: ClientApkPreparer,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store client"));
    return;
  }

  switch (subcommand) {
    case "list": {
      parseCommandArgs(rest, {});
      const client = await ctx.getClient();
      const response = await client.listClientReleases();
      printResult(ctx.output, response, (res) => {
        if (res.clientReleases.length === 0) {
          return "No client releases registered.";
        }
        return formatTable(
          [
            "CURRENT",
            "VERSION CODE",
            "VERSION NAME",
            "MIN SUPPORTED",
            "SIZE",
            "RELEASED",
          ],
          res.clientReleases.map((item) => [
            item.isCurrent ? "*" : "",
            String(item.versionCode),
            item.versionName,
            String(item.minSupportedVersionCode),
            formatBytes(item.sizeBytes),
            item.releasedAt,
          ]),
        );
      });
      return;
    }
    case "add": {
      const parsed = parseCommandArgs(rest, {
        "upstream-url": { type: "string" },
        "min-supported": { type: "string" },
        notes: { type: "string[]" },
        "released-at": { type: "string" },
        "set-current": { type: "boolean" },
      });
      const apkPath = requirePositional(parsed, 0, "file.apk");
      const upstreamUrl = requireStringFlag(parsed, "upstream-url");
      const minSupportedVersionCode = parsePositiveIntegerValue(
        requireStringFlag(parsed, "min-supported"),
        "--min-supported",
      );
      const changelog =
        parsed.multi.notes.length > 0
          ? parseLocalizedArrayInput(parsed.multi.notes, "--notes")
          : { en: ["Client update."] };
      const releasedAt =
        parsed.strings["released-at"]?.trim() || ctx.now().toISOString();

      if (!prepareClientApk) {
        throw new Error(
          "APK tooling handler is not configured for client-releases add.",
        );
      }

      const client = await ctx.getClient();
      const prepared = await prepareClientApk(ctx, client, apkPath);
      const response = await client.createClientRelease({
        versionCode: prepared.versionCode,
        versionName: prepared.versionName,
        releasedAt,
        changelog,
        sha256: prepared.sha256,
        sizeBytes: prepared.sizeBytes,
        minSdk: prepared.minSdk,
        upstreamUrl,
        minSupportedVersionCode,
        setCurrent: parsed.booleans["set-current"],
      });

      printResult(
        ctx.output,
        response,
        (res) =>
          `Added client release v${res.clientRelease.versionName} (${res.clientRelease.versionCode})${res.clientRelease.isCurrent ? " [current]" : ""}.`,
      );
      return;
    }
    case "set-current": {
      const parsed = parseCommandArgs(rest, {});
      const versionCode = parsePositiveIntegerValue(
        requirePositional(parsed, 0, "versionCode"),
        "versionCode",
      );
      const client = await ctx.getClient();
      const response = await client.setCurrentClientRelease(versionCode);
      printResult(
        ctx.output,
        response,
        (res) =>
          `Set current client release to ${res.clientRelease.versionCode} (${res.clientRelease.versionName}).`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        `Unknown store client subcommand "${subcommand}". Run "tshop store client --help" for usage.`,
      );
  }
}

export async function handleDegrade(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store degrade"));
    return;
  }

  const client = await ctx.getClient();
  switch (subcommand) {
    case "status": {
      parseCommandArgs(rest, {});
      const response = await client.getDegradeSettings();
      printResult(ctx.output, response, (res) => [
        `Mode:             ${res.settings.mode}`,
        `Active APK base:  ${res.activeApkBaseUrl}`,
        `Normal APK base:  ${res.settings.normalApkBaseUrl}`,
        `Degrade APK base: ${res.settings.degradeApkBaseUrl}`,
        `Stats URL:        ${res.settings.statsUrl}`,
      ]);
      return;
    }
    case "on": {
      const parsed = parseCommandArgs(rest, {
        reason: { type: "string" },
        url: { type: "string" },
      });
      const reason = requireStringFlag(parsed, "reason");
      const response = await client.updateDegradeSettings({
        mode: "degrade",
        degradeApkBaseUrl: parsed.strings.url,
        reason,
      });
      printResult(
        ctx.output,
        response,
        (res) =>
          `Degrade mode ENABLED. Active APK base URL: ${res.activeApkBaseUrl}`,
      );
      return;
    }
    case "off": {
      const parsed = parseCommandArgs(rest, {
        reason: { type: "string" },
        url: { type: "string" },
      });
      const reason = requireStringFlag(parsed, "reason");
      const response = await client.updateDegradeSettings({
        mode: "normal",
        normalApkBaseUrl: parsed.strings.url,
        reason,
      });
      printResult(
        ctx.output,
        response,
        (res) =>
          `Degrade mode DISABLED. Active APK base URL: ${res.activeApkBaseUrl}`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        `Unknown degrade subcommand "${subcommand}". Run "tshop store degrade --help" for usage.`,
      );
  }
}

export async function handleGc(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    "dry-run": { type: "boolean" },
  });
  const client = await ctx.getClient();
  const response = await client.runGc({
    dryRun: parsed.booleans["dry-run"],
  });

  printResult(ctx.output, response, (res) => {
    const orphanedApks = res.orphanedApkKeys ?? [];
    const prunedReleases = res.prunedReleases ?? [];
    const prunedClientReleases = res.prunedClientReleases ?? [];
    const prunedCatalogs = res.prunedCatalogKeys ?? [];
    const prunedBackups = res.prunedBackupKeys ?? [];
    const orphanedAssets = res.orphanedAssetKeys ?? [];
    const prunedCrashReports = res.prunedCrashReports ?? [];
    const prunedCrashReportsCount =
      res.prunedCrashReportsCount ?? prunedCrashReports.length;

    const totalItems =
      res.candidates.length +
      orphanedApks.length +
      prunedReleases.length +
      prunedClientReleases.length +
      prunedCatalogs.length +
      prunedBackups.length +
      orphanedAssets.length +
      prunedCrashReportsCount;

    const header = res.dryRun
      ? `GC dry-run: ${totalItems} item(s) eligible for cleanup.`
      : `GC complete: cleaned up ${totalItems} item(s).`;

    const lines: Array<string> = [
      header,
      `  Expired variant APKs:  ${res.candidates.length}`,
      `  Orphaned R2 APKs:      ${orphanedApks.length}`,
      `  Pruned app releases:   ${prunedReleases.length}`,
      `  Pruned client builds:  ${prunedClientReleases.length}`,
      `  Stale catalogs:        ${prunedCatalogs.length}`,
      `  Old backup objects:    ${prunedBackups.length}`,
      `  Orphaned art/raw keys: ${orphanedAssets.length}`,
      `  Expired crash reports: ${prunedCrashReportsCount}`,
    ];

    if (res.candidates.length > 0) {
      lines.push(
        "",
        "Expired release variant APKs:",
        ...formatTable(
          ["PACKAGE", "RELEASE", "R2 KEY", "GC AFTER"],
          res.candidates.map((item) => [
            item.packageName,
            String(item.releaseId),
            item.r2Key,
            item.r2GcAfter,
          ]),
        ),
      );
    }

    if (orphanedApks.length > 0) {
      lines.push(
        "",
        "Orphaned R2 APKs:",
        ...orphanedApks.map((key) => `  - ${key}`),
      );
    }

    if (prunedReleases.length > 0) {
      lines.push(
        "",
        "Pruned app release DB rows:",
        ...formatTable(
          ["PACKAGE", "RELEASE", "VERSION", "STATE"],
          prunedReleases.map((item) => [
            item.packageName,
            String(item.releaseId),
            `${item.versionName}${item.versionCode === null ? "" : ` (${item.versionCode})`}`,
            item.state,
          ]),
        ),
      );
    }

    if (prunedClientReleases.length > 0) {
      lines.push(
        "",
        "Pruned client releases:",
        ...formatTable(
          ["VERSION CODE", "VERSION NAME", "R2 KEY", "RELEASED"],
          prunedClientReleases.map((item) => [
            String(item.versionCode),
            item.versionName,
            item.r2Key,
            item.releasedAt,
          ]),
        ),
      );
    }

    if (prunedCatalogs.length > 0) {
      lines.push(
        "",
        "Stale catalog snapshots:",
        ...prunedCatalogs.map((key) => `  - ${key}`),
      );
    }

    if (prunedBackups.length > 0) {
      lines.push(
        "",
        "Old backup objects:",
        ...prunedBackups.map((key) => `  - ${key}`),
      );
    }

    if (orphanedAssets.length > 0) {
      lines.push(
        "",
        "Orphaned art/raw asset objects:",
        ...orphanedAssets.map((key) => `  - ${key}`),
      );
    }

    if (prunedCrashReports.length > 0) {
      lines.push(
        "",
        "Expired crash reports (>30 days old):",
        ...formatTable(
          ["ID", "KIND", "CREATED AT", "SUMMARY"],
          prunedCrashReports.map((item) => [
            String(item.id),
            item.crashKind,
            item.createdAt,
            item.errorSummary,
          ]),
        ),
      );
      if (prunedCrashReportsCount > prunedCrashReports.length) {
        lines.push(
          `  ... and ${prunedCrashReportsCount - prunedCrashReports.length} more expired crash report(s).`,
        );
      }
    }

    return lines;
  });
}

export async function handleHistory(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    limit: { type: "string" },
  });
  const limit = parsed.strings.limit
    ? parsePositiveIntegerValue(parsed.strings.limit, "--limit")
    : undefined;
  const client = await ctx.getClient();
  const response = await client.listPublishHistory({ limit });

  printResult(ctx.output, response, (res) => {
    if (res.history.length === 0) {
      return "No publish history recorded.";
    }
    return formatTable(
      ["ID", "GENERATED AT", "ENTRIES", "TRIGGER", "KEY ID", "CATALOG SHA256"],
      res.history.map((item) => [
        String(item.id),
        item.generatedAt,
        String(item.entryCount),
        item.trigger,
        item.keyId,
        item.catalogSha256.slice(0, 12),
      ]),
    );
  });
}

export async function handleAudit(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    package: { type: "string" },
    limit: { type: "string" },
  });
  const limit = parsed.strings.limit
    ? parsePositiveIntegerValue(parsed.strings.limit, "--limit")
    : undefined;
  const client = await ctx.getClient();
  const response = await client.listAuditLog({
    packageName: parsed.strings.package,
    limit,
  });

  printResult(ctx.output, response, (res) => {
    if (res.entries.length === 0) {
      return "No audit log entries found.";
    }
    return formatTable(
      ["ID", "AT", "ACTOR", "ACTION", "TARGET", "REASON"],
      res.entries.map((item) => [
        String(item.id),
        item.createdAt,
        item.actor,
        item.action,
        `${item.targetType}:${item.targetId}`,
        item.reason ?? "",
      ]),
    );
  });
}

export async function handleAlerts(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store alerts"));
    return;
  }

  const client = await ctx.getClient();
  switch (subcommand) {
    case "list": {
      const parsed = parseCommandArgs(rest, {
        status: { type: "string" },
        severity: { type: "string" },
        limit: { type: "string" },
      });
      const status = parsed.strings.status
        ? parseAlertStatus(parsed.strings.status)
        : undefined;
      const severity = parsed.strings.severity
        ? parseAlertSeverity(parsed.strings.severity)
        : undefined;
      const limit = parsed.strings.limit
        ? parsePositiveIntegerValue(parsed.strings.limit, "--limit")
        : undefined;

      const response = await client.listAlerts({ status, severity, limit });
      printResult(ctx.output, response, (res) => {
        if (res.alerts.length === 0) {
          return "No alerts found.";
        }
        return formatTable(
          ["ID", "STATUS", "SEVERITY", "KIND", "PACKAGE", "SUMMARY"],
          res.alerts.map((alert) => [
            String(alert.id),
            alert.status,
            alert.severity,
            alert.kind,
            alert.packageName ?? "-",
            alert.summary,
          ]),
        );
      });
      return;
    }
    case "ack": {
      const parsed = parseCommandArgs(rest, {});
      const id = parsePositiveIntegerValue(
        requirePositional(parsed, 0, "id"),
        "id",
      );
      const response = await client.updateAlert(id, { status: "acknowledged" });
      printResult(
        ctx.output,
        response,
        (res) => `Alert #${res.alert.id} marked acknowledged.`,
      );
      return;
    }
    case "resolve": {
      const parsed = parseCommandArgs(rest, {});
      const id = parsePositiveIntegerValue(
        requirePositional(parsed, 0, "id"),
        "id",
      );
      const response = await client.updateAlert(id, { status: "resolved" });
      printResult(
        ctx.output,
        response,
        (res) => `Alert #${res.alert.id} marked resolved.`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        `Unknown alerts subcommand "${subcommand}". Run "tshop store alerts --help" for usage.`,
      );
  }
}

export async function handleTokens(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("store tokens"));
    return;
  }

  const client = await ctx.getClient();
  switch (subcommand) {
    case "list": {
      const parsed = parseCommandArgs(rest, {
        "include-revoked": { type: "boolean" },
      });
      const response = await client.listTokens({
        includeRevoked: parsed.booleans["include-revoked"],
      });
      printResult(ctx.output, response, (res) => {
        if (res.tokens.length === 0) {
          return "No CLI tokens found.";
        }
        return formatTable(
          ["TOKEN ID", "ACTOR", "STATUS", "CREATED", "LAST USED", "EXPIRES"],
          res.tokens.map((tok) => [
            tok.id,
            tok.actor,
            tok.revokedAt ? `revoked (${tok.revokedAt})` : tok.status,
            tok.createdAt,
            tok.lastUsedAt ?? "-",
            tok.expiresAt,
          ]),
        );
      });
      return;
    }
    case "revoke": {
      const parsed = parseCommandArgs(rest, {});
      const tokenId = requirePositional(parsed, 0, "token-id");
      const response = await client.revokeToken(tokenId);
      printResult(
        ctx.output,
        response,
        (res) => `Revoked CLI token ${res.tokenId}.`,
      );
      return;
    }
    default:
      throw new CliUsageError(
        `Unknown tokens subcommand "${subcommand}". Run "tshop store tokens --help" for usage.`,
      );
  }
}

function parseAlertStatus(value: string): AlertStatus {
  switch (value) {
    case "open":
    case "acknowledged":
    case "resolved":
      return value;
    default:
      throw new CliUsageError(
        `Invalid alert status "${value}". Expected open, acknowledged, or resolved.`,
      );
  }
}

function parseAlertSeverity(value: string): AlertSeverity {
  switch (value) {
    case "critical":
    case "warning":
    case "info":
      return value;
    default:
      throw new CliUsageError(
        `Invalid alert severity "${value}". Expected critical, warning, or info.`,
      );
  }
}
