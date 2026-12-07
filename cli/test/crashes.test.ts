import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CrashReportRecord } from "@tshop/shared";
import { parseTimeBoundValue } from "../src/commands/crashes";
import { createMockAdminHarness, runCliCapture } from "./mock-admin-server";

const ADMIN_URL = "http://127.0.0.1:8787";
const TEST_TOKEN = "tshop_cli_crashes_test";

function makeCrashReport(
  overrides: Partial<CrashReportRecord> & { id: number; createdAt: string },
): CrashReportRecord {
  const logcat = overrides.logcat ?? "12-07 20:00:00.000 E/tShop: boom";
  const stackTrace =
    overrides.stackTrace ?? "#0 main (package:tshop/main.dart:10)";
  return {
    crashKind: "flutter",
    errorSummary: `Crash #${overrides.id}`,
    errorMessage: `Crash #${overrides.id} full message`,
    hasStackTrace: stackTrace !== null && stackTrace.length > 0,
    hasLogcat: logcat !== null && logcat.length > 0,
    logcatBytes: logcat ? new TextEncoder().encode(logcat).byteLength : 0,
    logcatSource: "pservice_root",
    appVersionName: "1.2.0",
    appVersionCode: 120,
    appPackageName: "dev.anais.tshop",
    channel: "release",
    platform: "android",
    androidSdkInt: 34,
    deviceManufacturer: "AYN",
    deviceModel: "AYN Thor",
    deviceBoard: "thor",
    supportedAbis: ["arm64-v8a"],
    hasPServiceBridge: true,
    occurredAt: overrides.createdAt,
    ...overrides,
    stackTrace,
    logcat,
  };
}

describe("tshop crashes CLI & tshop gc 30-day crash retention", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "tshop-crashes-cli-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("parses ISO timestamps, YYYY-MM-DD dates, and relative durations", () => {
    const fixedNow = new Date("2026-12-07T12:00:00.000Z");
    expect(
      parseTimeBoundValue("2026-12-01", "--since", "start", fixedNow),
    ).toBe("2026-12-01T00:00:00.000Z");
    expect(parseTimeBoundValue("2026-12-05", "--until", "end", fixedNow)).toBe(
      "2026-12-05T23:59:59.999Z",
    );
    expect(parseTimeBoundValue("24h", "--since", "start", fixedNow)).toBe(
      "2026-12-06T12:00:00.000Z",
    );
    expect(parseTimeBoundValue("7d", "--since", "start", fixedNow)).toBe(
      "2026-11-30T12:00:00.000Z",
    );
  });

  it("dumps all crash reports to directory with manifest, bundle, logcat, and stack files, and supports time range + json/jsonl/stdout", async () => {
    const harness = createMockAdminHarness({
      cliToken: TEST_TOKEN,
    });
    harness.state.crashReports = [
      makeCrashReport({
        id: 1,
        crashKind: "android",
        errorSummary: "Old Nov crash",
        createdAt: "2026-11-10T10:00:00.000Z",
        logcat: "=== root logcat #1 ===",
      }),
      makeCrashReport({
        id: 2,
        crashKind: "flutter",
        errorSummary: "Dec 2 Flutter crash",
        createdAt: "2026-12-02T14:00:00.000Z",
        channel: "staging",
        logcat: "=== root logcat #2 ===",
        stackTrace: "#0 BrowsePage.build",
      }),
      makeCrashReport({
        id: 3,
        crashKind: "dart",
        errorSummary: "Dec 6 Dart crash",
        createdAt: "2026-12-06T18:00:00.000Z",
        logcat: null,
        hasLogcat: false,
        logcatBytes: 0,
        logcatSource: "none",
      }),
    ];

    const fixedNow = new Date("2026-12-07T12:00:00.000Z");
    const deps = {
      fetch: harness.fetchFn,
      configDir: join(tempDir, "cfg"),
      cwd: tempDir,
      env: { TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
      now: () => fixedNow,
    };

    // 1. Dump entire table to a directory.
    const fullDir = join(tempDir, "all-crashes");
    const fullRes = await runCliCapture(["crashes", "dump", fullDir], deps);
    expect(fullRes.exitCode).toBe(0);
    expect(fullRes.stdout).toContain("Dumped 3 crash report(s) (all time)");

    const manifest = JSON.parse(
      await readFile(join(fullDir, "manifest.json"), "utf8"),
    ) as {
      count: number;
      since: string | null;
      until: string | null;
      reports: Array<{
        id: number;
        jsonFile: string;
        logcatFile: string | null;
        stackTraceFile: string | null;
      }>;
    };
    expect(manifest.count).toBe(3);
    expect(manifest.since).toBeNull();
    expect(manifest.until).toBeNull();
    expect(manifest.reports.map((r) => r.id)).toEqual([3, 2, 1]);

    const report2Entry = manifest.reports.find((r) => r.id === 2)!;
    expect(report2Entry.logcatFile).not.toBeNull();
    expect(report2Entry.stackTraceFile).not.toBeNull();
    expect(
      await readFile(join(fullDir, report2Entry.logcatFile!), "utf8"),
    ).toBe("=== root logcat #2 ===");
    expect(
      await readFile(join(fullDir, report2Entry.stackTraceFile!), "utf8"),
    ).toBe("#0 BrowsePage.build");

    const bundle = JSON.parse(
      await readFile(join(fullDir, "crash-reports.json"), "utf8"),
    ) as Array<CrashReportRecord>;
    expect(bundle).toHaveLength(3);

    // 2. Dump a specific date range to a single .json file via "store crashes dump".
    const rangeJsonPath = join(tempDir, "dec-range.json");
    const rangeRes = await runCliCapture(
      [
        "store",
        "crashes",
        "dump",
        "--since",
        "2026-12-01",
        "--until",
        "2026-12-05",
        "-o",
        rangeJsonPath,
      ],
      deps,
    );
    expect(rangeRes.exitCode).toBe(0);
    const rangeFile = JSON.parse(await readFile(rangeJsonPath, "utf8")) as {
      count: number;
      since: string;
      until: string;
      crashReports: Array<CrashReportRecord>;
    };
    expect(rangeFile.count).toBe(1);
    expect(rangeFile.since).toBe("2026-12-01T00:00:00.000Z");
    expect(rangeFile.until).toBe("2026-12-05T23:59:59.999Z");
    expect(rangeFile.crashReports[0].id).toBe(2);

    // 3. Dump relative duration (--since 7d) to stdout as JSONL.
    const jsonlRes = await runCliCapture(
      ["crashes", "dump", "--since", "7d", "--format", "jsonl"],
      deps,
    );
    expect(jsonlRes.exitCode).toBe(0);
    const lines = jsonlRes.stdout.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(
      lines.map((line) => (JSON.parse(line) as CrashReportRecord).id),
    ).toEqual([3, 2]);

    // 4. Dump to stdout as JSON envelope (default when no output path is given).
    const stdoutJsonRes = await runCliCapture(
      ["crashes", "dump", "--kind", "android"],
      deps,
    );
    expect(stdoutJsonRes.exitCode).toBe(0);
    const stdoutPayload = JSON.parse(stdoutJsonRes.stdout) as {
      count: number;
      crashReports: Array<CrashReportRecord>;
    };
    expect(stdoutPayload.count).toBe(1);
    expect(stdoutPayload.crashReports[0].id).toBe(1);

    // 5. list, get, and delete subcommands.
    const listRes = await runCliCapture(["crashes", "list"], deps);
    expect(listRes.exitCode).toBe(0);
    expect(listRes.stdout).toContain("Dec 2 Flutter crash");

    const getRes = await runCliCapture(["crashes", "get", "2"], deps);
    expect(getRes.exitCode).toBe(0);
    expect(getRes.stdout).toContain("=== root logcat #2 ===");

    const delRes = await runCliCapture(["crashes", "delete", "3"], deps);
    expect(delRes.exitCode).toBe(0);
    expect(delRes.stdout).toContain("Deleted crash report #3");
    expect(harness.state.crashReports.map((r) => r.id)).toEqual([1, 2]);
  });

  it("tshop gc deletes crash reports older than 30 days and supports --dry-run", async () => {
    const harness = createMockAdminHarness({
      cliToken: TEST_TOKEN,
    });
    const nowMs = Date.now();
    const daysAgo = (days: number): string =>
      new Date(nowMs - days * 86_400_000).toISOString();

    harness.state.crashReports = [
      makeCrashReport({
        id: 10,
        errorSummary: "Stale 40-day crash",
        createdAt: daysAgo(40),
      }),
      makeCrashReport({
        id: 11,
        errorSummary: "Fresh 5-day crash",
        createdAt: daysAgo(5),
      }),
    ];

    const deps = {
      fetch: harness.fetchFn,
      configDir: join(tempDir, "cfg"),
      cwd: tempDir,
      env: { TSHOP_URL: ADMIN_URL, TSHOP_TOKEN: TEST_TOKEN },
    };

    const dry = await runCliCapture(["gc", "--dry-run"], deps);
    expect(dry.exitCode).toBe(0);
    expect(dry.stdout).toContain("Expired crash reports: 1");
    expect(dry.stdout).toContain("Stale 40-day crash");
    expect(harness.state.crashReports).toHaveLength(2);

    const run = await runCliCapture(["gc"], deps);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("Expired crash reports: 1");
    expect(harness.state.crashReports.map((r) => r.id)).toEqual([11]);
  });

  it("shows help for tshop crashes and tshop gc", async () => {
    const crashesHelp = await runCliCapture(["crashes", "--help"]);
    expect(crashesHelp.exitCode).toBe(0);
    expect(crashesHelp.stdout).toContain("tshop crashes dump");
    expect(crashesHelp.stdout).toContain("--since");
    expect(crashesHelp.stdout).toContain("--until");

    const gcHelp = await runCliCapture(["gc", "--help"]);
    expect(gcHelp.exitCode).toBe(0);
    expect(gcHelp.stdout).toContain("older than 30 days");
  });
});
