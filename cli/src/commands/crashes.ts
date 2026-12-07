import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  AdminClient,
  CrashKind,
  CrashReportRecord,
  CrashReportSummary,
  ListCrashReportsQuery,
} from "@tshop/shared";
import {
  CliUsageError,
  parseCommandArgs,
  parsePositiveIntegerValue,
  requirePositional,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatBytes, formatTable, printResult } from "../output";

const DEFAULT_DUMP_CONCURRENCY = 4;
const MAX_DUMP_CONCURRENCY = 16;
const LIST_PAGE_LIMIT = 200;
const MANIFEST_FILENAME = "manifest.json";
const BUNDLE_FILENAME = "crash-reports.json";
const REPORTS_DIRNAME = "reports";
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RELATIVE_DURATION_PATTERN = /^(\d+)([smhdw])$/i;

type DumpFormat = "dir" | "json" | "jsonl";

interface ParsedTimeRange {
  since: string | null;
  until: string | null;
}

interface CrashDumpFilters {
  crashKind: CrashKind | null;
  channel: string | null;
  appVersionCode: number | null;
  search: string | null;
}

interface CrashDumpPayload {
  dumpedAt: string;
  sourceUrl: string;
  since: string | null;
  until: string | null;
  filters: CrashDumpFilters;
  count: number;
  crashReports: Array<CrashReportRecord>;
}

interface CrashDumpManifestEntry {
  id: number;
  crashKind: CrashKind;
  errorSummary: string;
  logcatSource: string;
  appVersionName: string | null;
  appVersionCode: number | null;
  channel: string | null;
  deviceModel: string | null;
  occurredAt: string;
  createdAt: string;
  jsonFile: string;
  logcatFile: string | null;
  stackTraceFile: string | null;
}

interface CrashDumpManifest {
  dumpedAt: string;
  sourceUrl: string;
  since: string | null;
  until: string | null;
  filters: CrashDumpFilters;
  count: number;
  reports: Array<CrashDumpManifestEntry>;
}

interface CrashDumpFileSummary {
  format: DumpFormat;
  outputPath: string;
  sourceUrl: string;
  dumpedAt: string;
  since: string | null;
  until: string | null;
  filters: CrashDumpFilters;
  count: number;
  logcatFilesWritten: number;
  stackTraceFilesWritten: number;
}

export async function handleCrashes(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("crashes"));
    return;
  }

  switch (subcommand) {
    case "dump":
      await handleCrashesDump(ctx, rest);
      return;
    case "list":
      await handleCrashesList(ctx, rest);
      return;
    case "get":
      await handleCrashesGet(ctx, rest);
      return;
    case "delete":
      await handleCrashesDelete(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown crashes subcommand "${subcommand}". Run "tshop crashes --help" for usage.`,
      );
  }
}

export async function handleCrashesDump(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    out: { type: "string", alias: "o" },
    format: { type: "string" },
    since: { type: "string" },
    from: { type: "string" },
    until: { type: "string" },
    to: { type: "string" },
    kind: { type: "string" },
    channel: { type: "string" },
    "version-code": { type: "string" },
    search: { type: "string" },
    concurrency: { type: "string" },
  });

  if (parsed.positionals.length > 1) {
    throw new CliUsageError(
      `Unexpected extra positional argument "${parsed.positionals[1]}". Pass at most one output path.`,
    );
  }
  if (parsed.strings.out !== undefined && parsed.positionals.length > 0) {
    throw new CliUsageError(
      "Specify either a positional <out-path> or --out/-o, not both.",
    );
  }

  const rawOutPath = parsed.strings.out ?? parsed.positionals[0];
  const outPath =
    rawOutPath !== undefined && rawOutPath.trim().length > 0
      ? resolve(ctx.cwd, rawOutPath.trim())
      : null;

  const format = resolveDumpFormat(parsed.strings.format, outPath);
  if (format === "dir" && outPath === null) {
    throw new CliUsageError(
      'Format "dir" requires an output directory (pass <dir> or --out <dir>).',
    );
  }

  const now = ctx.now();
  const { since, until } = parseTimeRangeFlags(
    parsed.strings.since,
    parsed.strings.from,
    parsed.strings.until,
    parsed.strings.to,
    now,
  );
  const filters = parseCrashFilterFlags(parsed.strings);
  const concurrency = parseConcurrencyFlag(parsed.strings.concurrency);

  const connection = await ctx.getConnection();
  const client = await ctx.getClient();

  const summaries = await fetchAllCrashSummaries(client, {
    crashKind: filters.crashKind ?? undefined,
    channel: filters.channel ?? undefined,
    appVersionCode: filters.appVersionCode ?? undefined,
    search: filters.search ?? undefined,
    since: since ?? undefined,
    until: until ?? undefined,
  });

  const records = await fetchAllCrashDetails(client, summaries, concurrency);
  const dumpedAt = now.toISOString();

  if (outPath === null) {
    if (format === "jsonl") {
      for (const record of records) {
        ctx.output.stdout(JSON.stringify(record));
      }
      return;
    }

    const payload: CrashDumpPayload = {
      dumpedAt,
      sourceUrl: connection.url,
      since,
      until,
      filters,
      count: records.length,
      crashReports: records,
    };
    ctx.output.stdout(JSON.stringify(payload, null, 2));
    return;
  }

  const summary = await writeCrashDumpToDisk({
    format,
    outPath,
    dumpedAt,
    sourceUrl: connection.url,
    since,
    until,
    filters,
    records,
  });

  printResult(ctx.output, summary, (res) => {
    const rangeLabel = formatTimeRangeLabel(res.since, res.until);
    const lines = [
      `Dumped ${res.count} crash report(s) (${rangeLabel}) to ${res.outputPath} [${res.format}].`,
    ];
    if (res.format === "dir") {
      lines.push(
        `  Manifest:    ${join(res.outputPath, MANIFEST_FILENAME)}`,
        `  Full JSON:   ${join(res.outputPath, BUNDLE_FILENAME)}`,
        `  Logcat logs: ${res.logcatFilesWritten} file(s)`,
        `  Stack files: ${res.stackTraceFilesWritten} file(s)`,
      );
    }
    return lines;
  });
}

export async function handleCrashesList(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    since: { type: "string" },
    from: { type: "string" },
    until: { type: "string" },
    to: { type: "string" },
    kind: { type: "string" },
    channel: { type: "string" },
    "version-code": { type: "string" },
    search: { type: "string" },
    limit: { type: "string" },
  });

  const { since, until } = parseTimeRangeFlags(
    parsed.strings.since,
    parsed.strings.from,
    parsed.strings.until,
    parsed.strings.to,
    ctx.now(),
  );
  const filters = parseCrashFilterFlags(parsed.strings);
  const limit = parsed.strings.limit
    ? parsePositiveIntegerValue(parsed.strings.limit, "--limit")
    : undefined;

  const client = await ctx.getClient();
  const response = await client.listCrashReports({
    crashKind: filters.crashKind ?? undefined,
    channel: filters.channel ?? undefined,
    appVersionCode: filters.appVersionCode ?? undefined,
    search: filters.search ?? undefined,
    since: since ?? undefined,
    until: until ?? undefined,
    limit,
  });

  printResult(ctx.output, response, (res) => {
    if (res.crashReports.length === 0) {
      return "No crash reports found.";
    }
    const header = `Showing ${res.crashReports.length} of ${res.totalCount} crash report(s):`;
    const table = formatTable(
      ["ID", "KIND", "CREATED AT", "DEVICE", "VERSION", "LOGCAT", "SUMMARY"],
      res.crashReports.map((item) => [
        String(item.id),
        item.crashKind,
        item.createdAt,
        item.deviceModel ?? item.platform,
        formatAppVersion(item.appVersionName, item.appVersionCode),
        item.hasLogcat
          ? `${item.logcatSource} (${formatBytes(item.logcatBytes)})`
          : "none",
        truncate(item.errorSummary, 64),
      ]),
    );
    return [header, ...table];
  });
}

export async function handleCrashesGet(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const id = parsePositiveIntegerValue(
    requirePositional(parsed, 0, "id"),
    "id",
  );
  const client = await ctx.getClient();
  const response = await client.getCrashReport(id);

  printResult(ctx.output, response, (res) => {
    const r = res.crashReport;
    const lines = [
      `Crash Report #${r.id} (${r.crashKind})`,
      `Summary:       ${r.errorSummary}`,
      `Created At:    ${r.createdAt}`,
      `Occurred At:   ${r.occurredAt}`,
      `App:           ${r.appPackageName ?? "-"} ${formatAppVersion(r.appVersionName, r.appVersionCode)} (${r.channel ?? "-"})`,
      `Device:        ${[r.deviceManufacturer, r.deviceModel, r.deviceBoard].filter(Boolean).join(" / ") || r.platform}`,
      `Platform:      ${r.platform}${r.androidSdkInt !== null ? ` (API ${r.androidSdkInt})` : ""}`,
      `PService root: ${r.hasPServiceBridge ? "yes" : "no"}`,
      `Logcat:        ${r.logcatSource} (${formatBytes(r.logcatBytes)})`,
      "",
      "--- Error Message ---",
      r.errorMessage,
    ];
    if (r.stackTrace) {
      lines.push("", "--- Stack Trace ---", r.stackTrace);
    }
    if (r.logcat) {
      lines.push("", "--- Logcat ---", r.logcat);
    }
    return lines;
  });
}

export async function handleCrashesDelete(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const id = parsePositiveIntegerValue(
    requirePositional(parsed, 0, "id"),
    "id",
  );
  const client = await ctx.getClient();
  const response = await client.deleteCrashReport(id);
  printResult(
    ctx.output,
    response,
    (res) => `Deleted crash report #${res.id}.`,
  );
}

async function fetchAllCrashSummaries(
  client: AdminClient,
  baseQuery: Omit<ListCrashReportsQuery, "limit" | "cursor">,
): Promise<Array<CrashReportSummary>> {
  const summaries: Array<CrashReportSummary> = [];
  let cursor: number | undefined;

  while (true) {
    const page = await client.listCrashReports({
      ...baseQuery,
      limit: LIST_PAGE_LIMIT,
      cursor,
    });
    summaries.push(...page.crashReports);
    const nextCursor = page.nextCursor ?? null;
    if (nextCursor === null || page.crashReports.length === 0) {
      break;
    }
    cursor = nextCursor;
  }

  return summaries;
}

async function fetchAllCrashDetails(
  client: AdminClient,
  summaries: ReadonlyArray<CrashReportSummary>,
  concurrency: number,
): Promise<Array<CrashReportRecord>> {
  if (summaries.length === 0) {
    return [];
  }

  const results = new Array<CrashReportRecord>(summaries.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (true) {
      const current = nextIndex;
      nextIndex++;
      if (current >= summaries.length) {
        return;
      }
      const summary = summaries[current];
      const detail = await client.getCrashReport(summary.id);
      results[current] = detail.crashReport;
    }
  }

  const workerCount = Math.min(concurrency, summaries.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

async function writeCrashDumpToDisk(params: {
  format: DumpFormat;
  outPath: string;
  dumpedAt: string;
  sourceUrl: string;
  since: string | null;
  until: string | null;
  filters: CrashDumpFilters;
  records: Array<CrashReportRecord>;
}): Promise<CrashDumpFileSummary> {
  const {
    format,
    outPath,
    dumpedAt,
    sourceUrl,
    since,
    until,
    filters,
    records,
  } = params;

  switch (format) {
    case "json": {
      await mkdir(dirname(outPath), { recursive: true });
      const payload: CrashDumpPayload = {
        dumpedAt,
        sourceUrl,
        since,
        until,
        filters,
        count: records.length,
        crashReports: records,
      };
      await writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
      return {
        format,
        outputPath: outPath,
        sourceUrl,
        dumpedAt,
        since,
        until,
        filters,
        count: records.length,
        logcatFilesWritten: 0,
        stackTraceFilesWritten: 0,
      };
    }
    case "jsonl": {
      await mkdir(dirname(outPath), { recursive: true });
      const content =
        records.length === 0
          ? ""
          : `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
      await writeFile(outPath, content, "utf8");
      return {
        format,
        outputPath: outPath,
        sourceUrl,
        dumpedAt,
        since,
        until,
        filters,
        count: records.length,
        logcatFilesWritten: 0,
        stackTraceFilesWritten: 0,
      };
    }
    case "dir": {
      const reportsDir = join(outPath, REPORTS_DIRNAME);
      await mkdir(reportsDir, { recursive: true });

      const manifestEntries: Array<CrashDumpManifestEntry> = [];
      let logcatFilesWritten = 0;
      let stackTraceFilesWritten = 0;

      for (const record of records) {
        const stem = buildReportFileStem(record);
        const jsonRelPath = `${REPORTS_DIRNAME}/${stem}.json`;
        await writeFile(
          join(outPath, jsonRelPath),
          `${JSON.stringify(record, null, 2)}\n`,
          "utf8",
        );

        let logcatRelPath: string | null = null;
        if (record.logcat !== null && record.logcat.length > 0) {
          logcatRelPath = `${REPORTS_DIRNAME}/${stem}.log`;
          await writeFile(join(outPath, logcatRelPath), record.logcat, "utf8");
          logcatFilesWritten++;
        }

        let stackRelPath: string | null = null;
        if (record.stackTrace !== null && record.stackTrace.length > 0) {
          stackRelPath = `${REPORTS_DIRNAME}/${stem}.stack.txt`;
          await writeFile(
            join(outPath, stackRelPath),
            record.stackTrace,
            "utf8",
          );
          stackTraceFilesWritten++;
        }

        manifestEntries.push({
          id: record.id,
          crashKind: record.crashKind,
          errorSummary: record.errorSummary,
          logcatSource: record.logcatSource,
          appVersionName: record.appVersionName,
          appVersionCode: record.appVersionCode,
          channel: record.channel,
          deviceModel: record.deviceModel,
          occurredAt: record.occurredAt,
          createdAt: record.createdAt,
          jsonFile: jsonRelPath,
          logcatFile: logcatRelPath,
          stackTraceFile: stackRelPath,
        });
      }

      const manifest: CrashDumpManifest = {
        dumpedAt,
        sourceUrl,
        since,
        until,
        filters,
        count: records.length,
        reports: manifestEntries,
      };
      await writeFile(
        join(outPath, MANIFEST_FILENAME),
        `${JSON.stringify(manifest, null, 2)}\n`,
        "utf8",
      );
      await writeFile(
        join(outPath, BUNDLE_FILENAME),
        `${JSON.stringify(records, null, 2)}\n`,
        "utf8",
      );

      return {
        format,
        outputPath: outPath,
        sourceUrl,
        dumpedAt,
        since,
        until,
        filters,
        count: records.length,
        logcatFilesWritten,
        stackTraceFilesWritten,
      };
    }
    default: {
      const exhaustive: never = format;
      throw new CliUsageError(`Unsupported dump format: ${String(exhaustive)}`);
    }
  }
}

export function parseTimeBoundValue(
  raw: string,
  flagName: string,
  boundary: "start" | "end",
  now: Date,
): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new CliUsageError(`Flag ${flagName} must not be empty.`);
  }

  const relativeMatch = RELATIVE_DURATION_PATTERN.exec(trimmed);
  if (relativeMatch !== null) {
    const amount = Number.parseInt(relativeMatch[1], 10);
    const unitMs = durationUnitMs(relativeMatch[2].toLowerCase());
    if (!Number.isSafeInteger(amount) || amount <= 0 || unitMs === null) {
      throw new CliUsageError(
        `Invalid relative duration "${raw}" for ${flagName}. Expected e.g. "24h", "7d", or "30m".`,
      );
    }
    return new Date(now.getTime() - amount * unitMs).toISOString();
  }

  const normalized = ISO_DATE_ONLY_PATTERN.test(trimmed)
    ? boundary === "start"
      ? `${trimmed}T00:00:00.000Z`
      : `${trimmed}T23:59:59.999Z`
    : trimmed;
  const parsedMs = Date.parse(normalized);
  if (Number.isNaN(parsedMs)) {
    throw new CliUsageError(
      `Invalid timestamp "${raw}" for ${flagName}. Expected an ISO-8601 timestamp, YYYY-MM-DD date, or relative duration (e.g. 24h, 7d).`,
    );
  }
  return new Date(parsedMs).toISOString();
}

function parseTimeRangeFlags(
  rawSince: string | undefined,
  rawFrom: string | undefined,
  rawUntil: string | undefined,
  rawTo: string | undefined,
  now: Date,
): ParsedTimeRange {
  if (rawSince !== undefined && rawFrom !== undefined) {
    throw new CliUsageError("Use either --since or --from, not both.");
  }
  if (rawUntil !== undefined && rawTo !== undefined) {
    throw new CliUsageError("Use either --until or --to, not both.");
  }

  const sinceInput = rawSince ?? rawFrom;
  const untilInput = rawUntil ?? rawTo;

  const since =
    sinceInput !== undefined
      ? parseTimeBoundValue(
          sinceInput,
          rawSince !== undefined ? "--since" : "--from",
          "start",
          now,
        )
      : null;
  const until =
    untilInput !== undefined
      ? parseTimeBoundValue(
          untilInput,
          rawUntil !== undefined ? "--until" : "--to",
          "end",
          now,
        )
      : null;

  if (since !== null && until !== null && since > until) {
    throw new CliUsageError(
      `Invalid time range: start (${since}) must be <= end (${until}).`,
    );
  }

  return { since, until };
}

function parseCrashFilterFlags(
  strings: Record<string, string | undefined>,
): CrashDumpFilters {
  const crashKind = strings.kind ? parseCrashKindFlag(strings.kind) : null;
  const channel = strings.channel?.trim() || null;
  const appVersionCode =
    strings["version-code"] !== undefined
      ? parsePositiveIntegerValue(strings["version-code"], "--version-code")
      : null;
  const search = strings.search?.trim() || null;
  return { crashKind, channel, appVersionCode, search };
}

function parseCrashKindFlag(value: string): CrashKind {
  switch (value.trim().toLowerCase()) {
    case "flutter":
      return "flutter";
    case "dart":
      return "dart";
    case "android":
      return "android";
    case "unknown":
      return "unknown";
    default:
      throw new CliUsageError(
        `Invalid --kind "${value}". Expected one of: flutter, dart, android, unknown.`,
      );
  }
}

function resolveDumpFormat(
  rawFormat: string | undefined,
  outPath: string | null,
): DumpFormat {
  if (rawFormat !== undefined) {
    switch (rawFormat.trim().toLowerCase()) {
      case "dir":
        return "dir";
      case "json":
        return "json";
      case "jsonl":
      case "ndjson":
        return "jsonl";
      default:
        throw new CliUsageError(
          `Invalid --format "${rawFormat}". Expected one of: dir, json, jsonl.`,
        );
    }
  }

  if (outPath === null) {
    return "json";
  }
  const lower = outPath.toLowerCase();
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) {
    return "jsonl";
  }
  if (lower.endsWith(".json")) {
    return "json";
  }
  return "dir";
}

function parseConcurrencyFlag(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_DUMP_CONCURRENCY;
  }
  const value = parsePositiveIntegerValue(raw, "--concurrency");
  if (value > MAX_DUMP_CONCURRENCY) {
    throw new CliUsageError(
      `Invalid --concurrency "${raw}". Maximum allowed is ${MAX_DUMP_CONCURRENCY}.`,
    );
  }
  return value;
}

function buildReportFileStem(record: CrashReportRecord): string {
  const safeTimestamp = record.createdAt
    .replaceAll(":", "-")
    .replaceAll(".", "-")
    .replaceAll(/[^A-Za-z0-9_-]/g, "");
  return `${String(record.id).padStart(6, "0")}-${record.crashKind}-${safeTimestamp}`;
}

function formatTimeRangeLabel(
  since: string | null,
  until: string | null,
): string {
  if (since === null && until === null) {
    return "all time";
  }
  if (since !== null && until !== null) {
    return `${since} .. ${until}`;
  }
  if (since !== null) {
    return `since ${since}`;
  }
  return `until ${until}`;
}

function formatAppVersion(
  versionName: string | null,
  versionCode: number | null,
): string {
  if (versionName && versionCode !== null) {
    return `${versionName} (${versionCode})`;
  }
  if (versionName) {
    return versionName;
  }
  if (versionCode !== null) {
    return `#${versionCode}`;
  }
  return "-";
}

function durationUnitMs(unit: string): number | null {
  switch (unit) {
    case "s":
      return 1000;
    case "m":
      return 60 * 1000;
    case "h":
      return 60 * 60 * 1000;
    case "d":
      return 24 * 60 * 60 * 1000;
    case "w":
      return 7 * 24 * 60 * 60 * 1000;
    default:
      return null;
  }
}

function truncate(value: string, maxLen: number): string {
  if (value.length <= maxLen) {
    return value;
  }
  return `${value.slice(0, maxLen - 1)}…`;
}
