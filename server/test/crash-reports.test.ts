import {
  ADMIN_PATHS,
  CRASH_REPORT_MAX_BODY_BYTES,
  CRASH_REPORT_PATH,
  sha256Hex,
} from "@tshop/shared";
import type {
  AdminOverviewResponse,
  DeleteCrashReportResponse,
  GetCrashReportResponse,
  ListCrashReportsResponse,
  RunGcResponse,
  SubmitCrashReportResponse,
} from "@tshop/shared";
import { describe, expect, it } from "vite-plus/test";
import { createTestHarness } from "./mocks";
import type { TestHarness } from "./mocks";
import worker from "./void-worker";

const BASE_URL = "https://tshop.example";
const CLI_TOKEN = "tshop_cli_crash_reports_test_token";

describe("voluntary crash reporting API (/api/crash-reports & /api/admin/crash-reports)", () => {
  it("accepts unauthenticated POST /api/crash-reports and stores crash + AYN Thor root logcat", async () => {
    const harness = createTestHarness();

    const submitRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          crashKind: "flutter",
          errorSummary: "StateError: Bad state: No element",
          errorMessage: "StateError: Bad state: No element\nin BrowsePage",
          stackTrace: "#0 List.first (dart:core)\n#1 BrowsePage.build",
          logcat:
            "=== app logcat (uid=10234) ===\n12-07 22:30:01.123 1234 1234 E flutter : Bad state",
          logcatSource: "pservice_root",
          appVersionName: "0.3.0",
          appVersionCode: 142,
          appPackageName: "dev.anais.tshop",
          channel: "release",
          platform: "android",
          androidSdkInt: 33,
          deviceManufacturer: "AYN",
          deviceModel: "AYN Thor",
          deviceBoard: "kalama",
          supportedAbis: ["arm64-v8a", "armeabi-v7a"],
          hasPServiceBridge: true,
          occurredAt: "2026-12-07T22:30:02.000Z",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(submitRes.status).toBe(201);
    expect(submitRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(submitRes.headers.get("Cache-Control")).toContain("no-store");

    const submitted = await submitRes.json<SubmitCrashReportResponse>();
    expect(submitted.id).toBeGreaterThan(0);
    expect(Date.parse(submitted.createdAt)).not.toBeNaN();

    // Admin endpoints require authentication.
    const unauthListRes = await worker.fetch(
      new Request(`${BASE_URL}${ADMIN_PATHS.CRASH_REPORTS}`),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(unauthListRes.status).toBe(401);

    // Seed CLI token and fetch via Admin API.
    seedCliToken(harness, CLI_TOKEN);
    const listRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.CRASH_REPORTS,
    );
    expect(listRes.status).toBe(200);
    const list = await listRes.json<ListCrashReportsResponse>();
    expect(list.totalCount).toBe(1);
    expect(list.crashReports).toHaveLength(1);
    expect(list.crashReports[0]).toMatchObject({
      id: submitted.id,
      crashKind: "flutter",
      errorSummary: "StateError: Bad state: No element",
      hasStackTrace: true,
      hasLogcat: true,
      logcatSource: "pservice_root",
      appVersionName: "0.3.0",
      appVersionCode: 142,
      appPackageName: "dev.anais.tshop",
      channel: "release",
      platform: "android",
      androidSdkInt: 33,
      deviceManufacturer: "AYN",
      deviceModel: "AYN Thor",
      deviceBoard: "kalama",
      supportedAbis: ["arm64-v8a", "armeabi-v7a"],
      hasPServiceBridge: true,
    });
    expect(list.crashReports[0].logcatBytes).toBeGreaterThan(0);
    expect("logcat" in list.crashReports[0]).toBe(false);

    // Full detail endpoint returns stackTrace and logcat.
    const detailRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.crashReport(submitted.id),
    );
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json<GetCrashReportResponse>();
    expect(detail.crashReport.stackTrace).toContain("BrowsePage.build");
    expect(detail.crashReport.logcat).toContain("app logcat (uid=10234)");
  });

  it("supports CORS preflight, rejects non-POST methods, validates payloads, and enforces body size limit", async () => {
    const harness = createTestHarness();

    const optionsRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, { method: "OPTIONS" }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(optionsRes.status).toBe(204);
    expect(optionsRes.headers.get("Access-Control-Allow-Methods")).toContain(
      "POST",
    );

    const getRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, { method: "GET" }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("Allow")).toBe("POST");

    const missingMsgRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crashKind: "dart" }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(missingMsgRes.status).toBe(400);

    const badKindRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          crashKind: "bogus",
          errorMessage: "Something failed",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(badKindRes.status).toBe(400);

    const oversizedPayload = JSON.stringify({
      errorMessage: "Oversized crash",
      logcat: "x".repeat(CRASH_REPORT_MAX_BODY_BYTES + 1024),
    });
    const tooLargeRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: oversizedPayload,
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(tooLargeRes.status).toBe(413);
  });

  it("supports filtering, search, cursor pagination, overview count, and deletion with audit log", async () => {
    const harness = createTestHarness();
    seedCliToken(harness, CLI_TOKEN);

    const samples = [
      {
        crashKind: "android",
        errorMessage: "NullPointerException: Attempt to invoke virtual method",
        channel: "staging",
        appVersionCode: 100,
        deviceModel: "AYN Thor",
        logcat: "android crash log 1",
        logcatSource: "pservice_root",
      },
      {
        crashKind: "dart",
        errorMessage: "FormatException: Unexpected character in JSON",
        channel: "release",
        appVersionCode: 101,
        deviceModel: "Pixel 8",
        logcat: "dart crash log 2",
        logcatSource: "app_logcat",
      },
      {
        crashKind: "flutter",
        errorMessage: "RenderFlex overflowed by 42 pixels",
        channel: "release",
        appVersionCode: 101,
        deviceModel: "AYN Thor",
        logcat: "flutter crash log 3",
        logcatSource: "pservice_root",
      },
    ];

    const ids: Array<number> = [];
    for (const sample of samples) {
      const res = await worker.fetch(
        new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(sample),
        }),
        harness.env,
        harness.ctx.asExecutionContext(),
      );
      expect(res.status).toBe(201);
      const created = await res.json<SubmitCrashReportResponse>();
      ids.push(created.id);
    }

    // Overview reflects total crash count.
    const overviewRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.OVERVIEW,
    );
    expect(overviewRes.status).toBe(200);
    const overview = await overviewRes.json<AdminOverviewResponse>();
    expect(overview.crashReportsCount).toBe(3);

    // Filter by crashKind & channel.
    const filteredRes = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?crashKind=flutter&channel=release`,
    );
    const filtered = await filteredRes.json<ListCrashReportsResponse>();
    expect(filtered.totalCount).toBe(1);
    expect(filtered.crashReports[0].id).toBe(ids[2]);

    // Filter by search substring.
    const searchRes = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?search=NullPointer`,
    );
    const searched = await searchRes.json<ListCrashReportsResponse>();
    expect(searched.totalCount).toBe(1);
    expect(searched.crashReports[0].id).toBe(ids[0]);

    // Cursor pagination with limit=2.
    const page1Res = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?limit=2`,
    );
    const page1 = await page1Res.json<ListCrashReportsResponse>();
    expect(page1.totalCount).toBe(3);
    expect(page1.crashReports).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?limit=2&cursor=${page1.nextCursor}`,
    );
    const page2 = await page2Res.json<ListCrashReportsResponse>();
    expect(page2.crashReports).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    // Delete one crash report.
    const deleteRes = await authedRequest(
      harness,
      "DELETE",
      ADMIN_PATHS.crashReport(ids[1]),
    );
    expect(deleteRes.status).toBe(200);
    const deleted = await deleteRes.json<DeleteCrashReportResponse>();
    expect(deleted).toEqual({ deleted: true, id: ids[1] });

    // Confirm 404 after deletion.
    const missingRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.crashReport(ids[1]),
    );
    expect(missingRes.status).toBe(404);

    // Overview count updated and hasUnpublishedChanges stays false.
    const overviewAfterRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.OVERVIEW,
    );
    const overviewAfter = await overviewAfterRes.json<AdminOverviewResponse>();
    expect(overviewAfter.crashReportsCount).toBe(2);
    expect(overviewAfter.hasUnpublishedChanges).toBe(false);
  });

  it("filters crash reports by since/until time range and validates time bounds", async () => {
    const harness = createTestHarness();
    seedCliToken(harness, CLI_TOKEN);

    harness.catalogDb.exec(`
      INSERT INTO crash_reports (crash_kind, error_summary, error_message, logcat_source, platform, occurred_at, created_at)
      VALUES
        ('flutter', 'Nov crash', 'Nov crash', 'pservice_root', 'android', '2026-11-15T10:00:00.000Z', '2026-11-15T10:00:00.000Z'),
        ('dart', 'Dec 2 crash', 'Dec 2 crash', 'app_logcat', 'android', '2026-12-02T12:00:00.000Z', '2026-12-02T12:00:00.000Z'),
        ('android', 'Dec 5 crash', 'Dec 5 crash', 'pservice_root', 'android', '2026-12-05T18:30:00.000Z', '2026-12-05T18:30:00.000Z'),
        ('flutter', 'Dec 7 crash', 'Dec 7 crash', 'talker', 'web', '2026-12-07T08:00:00.000Z', '2026-12-07T08:00:00.000Z');
    `);

    // Bare date range (inclusive of full end day).
    const rangeRes = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?since=2026-12-01&until=2026-12-05`,
    );
    expect(rangeRes.status).toBe(200);
    const rangeBody = await rangeRes.json<ListCrashReportsResponse>();
    expect(rangeBody.totalCount).toBe(2);
    expect(rangeBody.crashReports.map((r) => r.errorSummary)).toEqual([
      "Dec 5 crash",
      "Dec 2 crash",
    ]);

    // ISO lower bound only.
    const sinceRes = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?since=2026-12-05T00:00:00.000Z`,
    );
    expect(sinceRes.status).toBe(200);
    const sinceBody = await sinceRes.json<ListCrashReportsResponse>();
    expect(sinceBody.totalCount).toBe(2);
    expect(sinceBody.crashReports.map((r) => r.errorSummary)).toEqual([
      "Dec 7 crash",
      "Dec 5 crash",
    ]);

    // Invalid date returns 400.
    const badRes = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?since=not-a-date`,
    );
    expect(badRes.status).toBe(400);

    // Inverted range returns 400.
    const invertedRes = await authedRequest(
      harness,
      "GET",
      `${ADMIN_PATHS.CRASH_REPORTS}?since=2026-12-07&until=2026-12-01`,
    );
    expect(invertedRes.status).toBe(400);
  });

  it("deletes crash reports older than 30 days during POST /api/admin/gc", async () => {
    const harness = createTestHarness();
    seedCliToken(harness, CLI_TOKEN);

    const nowMs = Date.now();
    const daysAgo = (days: number): string =>
      new Date(nowMs - days * 86_400_000).toISOString();

    harness.catalogDb.exec(`
      INSERT INTO crash_reports (crash_kind, error_summary, error_message, logcat_source, platform, occurred_at, created_at)
      VALUES
        ('android', '45d old crash', '45d old crash', 'pservice_root', 'android', '${daysAgo(45)}', '${daysAgo(45)}'),
        ('flutter', '31d old crash', '31d old crash', 'pservice_root', 'android', '${daysAgo(31)}', '${daysAgo(31)}'),
        ('dart', '29d recent crash', '29d recent crash', 'app_logcat', 'android', '${daysAgo(29)}', '${daysAgo(29)}'),
        ('flutter', '1d recent crash', '1d recent crash', 'pservice_root', 'android', '${daysAgo(1)}', '${daysAgo(1)}');
    `);

    // Dry run reports the 2 expired reports without deleting anything.
    const dryRes = await worker.fetch(
      new Request(`${BASE_URL}${ADMIN_PATHS.GC}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${CLI_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ dryRun: true }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(dryRes.status).toBe(200);
    const dryBody = await dryRes.json<RunGcResponse>();
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.prunedCrashReportsCount).toBe(2);
    expect(dryBody.prunedCrashReports?.map((r) => r.errorSummary)).toEqual([
      "45d old crash",
      "31d old crash",
    ]);

    const countAfterDry = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.CRASH_REPORTS,
    );
    expect(
      (await countAfterDry.json<ListCrashReportsResponse>()).totalCount,
    ).toBe(4);

    // Real GC run deletes the 2 reports older than 30 days and preserves the 2 recent ones.
    const gcRes = await worker.fetch(
      new Request(`${BASE_URL}${ADMIN_PATHS.GC}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${CLI_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ dryRun: false }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(gcRes.status).toBe(200);
    const gcBody = await gcRes.json<RunGcResponse>();
    expect(gcBody.dryRun).toBe(false);
    expect(gcBody.prunedCrashReportsCount).toBe(2);
    expect(gcBody.prunedCrashReports).toHaveLength(2);

    const remainingRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.CRASH_REPORTS,
    );
    const remaining = await remainingRes.json<ListCrashReportsResponse>();
    expect(remaining.totalCount).toBe(2);
    expect(remaining.crashReports.map((r) => r.errorSummary)).toEqual([
      "1d recent crash",
      "29d recent crash",
    ]);
  });

  it("scrubs secrets and PII from summary, message, stackTrace, and logcat before persisting while preserving Android diagnostics", async () => {
    const harness = createTestHarness();
    seedCliToken(harness, CLI_TOKEN);

    const jwt = [
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
      "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    ].join(".");
    const ghToken = ["ghp_", "1234567890abcdef1234567890abcdef1234"].join("");
    const tshopCli = ["tshop_", "cli_0123456789abcdef0123456789abcdef"].join(
      "",
    );
    const tshopCode = ["tshop_", "code_fedcba9876543210fedcba9876543210"].join(
      "",
    );
    const sha256Digest =
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    const submitRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          crashKind: "android",
          errorSummary: `Auth failed for alice@example.com with ${tshopCli}`,
          errorMessage: `Request failed with Authorization: Bearer ${jwt} and ${tshopCode}`,
          stackTrace: [
            "java.lang.IllegalStateException: token=superSecretTokenValue999",
            "    at dev.anais.tshop.PServiceBridge.captureLogcat(PServiceBridge.kt:200)",
            "    at #0 List.first (dart:core-patch/growable_array.dart:332:5)",
          ].join("\n"),
          logcat: [
            "=== app logcat (uid=10234) ===",
            `12-07 22:30:01.123 1234 5678 I tshop : Downloaded APK sha256=${sha256Digest} file=/data/user/0/dev.anais.tshop/cache/tshop_logcat_123.log`,
            `12-07 22:30:01.456 1234 5678 D Http : Authorization: Bearer ${jwt}`,
            "12-07 22:30:01.457 1234 5678 D Http : Cookie: session=supersecretvalue12345; cf_clearance=xyz987654321",
            "12-07 22:30:01.458 1234 5678 D Http : GET https://tshop.anais.dev/api/catalog?channel=release&access_token=mysecretquerytoken123",
            `12-07 22:30:01.459 1234 5678 D Auth : gh=${ghToken} cli=${tshopCli}`,
            "12-07 22:30:01.460 1234 5678 D Db   : https://admin:MySecretPass123@db.internal:5432/prod",
            "=== crash buffer (uid=10234) ===",
            "F/DEBUG   ( 9999):   #00 pc 0000000000089abc  /system/lib64/libc.so (abort+164)",
          ].join("\n"),
          logcatSource: "pservice_root",
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );

    expect(submitRes.status).toBe(201);
    const submitted = await submitRes.json<SubmitCrashReportResponse>();

    const detailRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.crashReport(submitted.id),
    );
    expect(detailRes.status).toBe(200);
    const { crashReport } = await detailRes.json<GetCrashReportResponse>();

    // Secrets & PII are scrubbed from every persisted text field.
    expect(crashReport.errorSummary).not.toContain("alice@example.com");
    expect(crashReport.errorSummary).not.toContain(tshopCli);
    expect(crashReport.errorSummary).toContain("tshop_***");

    expect(crashReport.errorMessage).not.toContain(jwt);
    expect(crashReport.errorMessage).not.toContain(tshopCode);
    expect(crashReport.errorMessage).toContain("tshop_***");

    expect(crashReport.stackTrace).not.toContain("superSecretTokenValue999");
    expect(crashReport.stackTrace).toContain(
      "at dev.anais.tshop.PServiceBridge.captureLogcat(PServiceBridge.kt:200)",
    );
    expect(crashReport.stackTrace).toContain(
      "#0 List.first (dart:core-patch/growable_array.dart:332:5)",
    );

    expect(crashReport.logcat).not.toContain(jwt);
    expect(crashReport.logcat).not.toContain("supersecretvalue12345");
    expect(crashReport.logcat).not.toContain("mysecretquerytoken123");
    expect(crashReport.logcat).not.toContain(ghToken);
    expect(crashReport.logcat).not.toContain(tshopCli);
    expect(crashReport.logcat).not.toContain("MySecretPass123");

    // Legitimate Android/Flutter debugging details remain intact.
    expect(crashReport.logcat).toContain("=== app logcat (uid=10234) ===");
    expect(crashReport.logcat).toContain("=== crash buffer (uid=10234) ===");
    expect(crashReport.logcat).toContain(`sha256=${sha256Digest}`);
    expect(crashReport.logcat).toContain("tshop_logcat_123.log");
    expect(crashReport.logcat).toContain(
      "#00 pc 0000000000089abc  /system/lib64/libc.so (abort+164)",
    );

    // Derived errorSummary (when omitted) also uses the redacted errorMessage.
    const derivedRes = await worker.fetch(
      new Request(`${BASE_URL}${CRASH_REPORT_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          errorMessage: `Crash with ${tshopCli}\nsecond line`,
        }),
      }),
      harness.env,
      harness.ctx.asExecutionContext(),
    );
    expect(derivedRes.status).toBe(201);
    const derived = await derivedRes.json<SubmitCrashReportResponse>();
    const derivedDetailRes = await authedRequest(
      harness,
      "GET",
      ADMIN_PATHS.crashReport(derived.id),
    );
    const derivedDetail = await derivedDetailRes.json<GetCrashReportResponse>();
    expect(derivedDetail.crashReport.errorSummary).toBe("Crash with tshop_***");
    expect(derivedDetail.crashReport.errorSummary).not.toContain(tshopCli);
  });
});

function seedCliToken(harness: TestHarness, token: string): void {
  const tokenHash = sha256Hex(new TextEncoder().encode(token));
  harness.catalogDb.exec(
    `INSERT INTO cli_tokens (id, token_hash, actor, label, created_at, expires_at)
     VALUES ('tok-crash-test', '${tokenHash}', 'dev@tshop.example', 'test', '2026-01-01T00:00:00Z', '2099-01-01T00:00:00Z')`,
  );
}

function authedRequest(
  harness: TestHarness,
  method: string,
  path: string,
): Promise<Response> {
  return worker.fetch(
    new Request(`${BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${CLI_TOKEN}`,
      },
    }),
    harness.env,
    harness.ctx.asExecutionContext(),
  );
}
