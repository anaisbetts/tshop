import type { FailureReasonFamily, StatsDocument } from "@tshop/shared/stats";
import {
  classifyFailureReasonFamily,
  formatFailureReasonDescription,
  formatFailureReasonLabel,
  numericStatCount,
} from "@tshop/shared/stats";
import { useState } from "react";
import {
  aggregateFailuresByDeviceBuild,
  formatShortWeek,
  formatStatCount,
  getAppFailures,
  isSuppressedCount,
} from "./statsAggregates";

type FailuresTab = "reasons" | "devices";

export interface InstallFailuresCardProps {
  document: StatsDocument;
  defaultTab?: FailuresTab;
}

export interface AppFailuresTableProps {
  document: StatsDocument;
  packageName: string;
  appName: string;
}

export function InstallFailuresCard({
  document: doc,
  defaultTab = "reasons",
}: InstallFailuresCardProps) {
  const [tab, setTab] = useState<FailuresTab>(defaultTab);
  const reasons = doc.failuresByReason;
  const deviceBuilds = aggregateFailuresByDeviceBuild(doc);

  const maxReasonAllTime = Math.max(
    1,
    ...reasons.map((r) => numericStatCount(r.allTime)),
  );
  const maxDeviceTotal = Math.max(1, ...deviceBuilds.map((d) => d.total));
  const hasAnyFailures =
    reasons.length > 0 ||
    doc.totals.failuresAllTime > 0 ||
    doc.failureWeeklySeries.length > 0;

  return (
    <section
      id="stats-failed-installs"
      className="ts-card ts-stats-failures"
      aria-label="Install failures"
    >
      <div className="ts-stats-card-head">
        <div>
          <h3>Failed installs</h3>
          <p className="ts-stats-sub">
            Anonymized install-failure pings from{" "}
            <code>POST /analytics/install-failure</code>, grouped by failure
            reason, Android OS version, and coarse build info.
          </p>
        </div>

        <div
          className="ts-stats-pills"
          role="tablist"
          aria-label="Failure breakdown"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "reasons"}
            className={`ts-stats-pill${tab === "reasons" ? " is-active" : ""}`}
            onClick={() => setTab("reasons")}
          >
            By reason ({reasons.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "devices"}
            className={`ts-stats-pill${tab === "devices" ? " is-active" : ""}`}
            onClick={() => setTab("devices")}
          >
            By Android &amp; build ({deviceBuilds.length})
          </button>
        </div>
      </div>

      {!hasAnyFailures ? (
        <p className="ts-stats-raw__empty">
          No failed installs have been recorded yet.
        </p>
      ) : (
        <>
          <div className="ts-stats-failures__summary">
            <span className="ts-chip ts-chip--warn">
              {doc.totals.failuresLast7Days.toLocaleString("en-US")} shown · 7d
            </span>
            <span className="ts-chip">
              {doc.totals.failuresAllTime.toLocaleString("en-US")} shown · all
              time
            </span>
            <span className="ts-stats-failures__hint">
              Buckets under {doc.suppressionThreshold} display as{" "}
              <code>&lt;{doc.suppressionThreshold}</code> and are excluded from
              headline totals.
            </span>
          </div>

          {tab === "reasons" ? (
            <div className="ts-web__table-scroll">
              <table className="ts-stats-fail-table">
                <thead>
                  <tr>
                    <th scope="col">Failure reason</th>
                    <th scope="col" className="col-family">
                      Category
                    </th>
                    <th scope="col" className="num">
                      7d
                    </th>
                    <th scope="col" className="num">
                      All time
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reasons.map((row) => {
                    const family = classifyFailureReasonFamily(row.reason);
                    const allNumeric = numericStatCount(row.allTime);
                    const pct = isSuppressedCount(row.allTime)
                      ? 0
                      : Math.max(
                          allNumeric > 0 ? 4 : 0,
                          Math.round((allNumeric / maxReasonAllTime) * 100),
                        );

                    return (
                      <tr key={row.reason}>
                        <td>
                          <div className="ts-stats-reason-cell">
                            <div className="ts-stats-reason-title">
                              <span
                                className={`ts-stats-dot ts-stats-dot--fail-${family}`}
                              />
                              <strong>
                                {formatFailureReasonLabel(row.reason)}
                              </strong>
                              <code className="ts-stats-reason-code">
                                {row.reason}
                              </code>
                            </div>
                            <span className="ts-stats-reason-desc">
                              {formatFailureReasonDescription(row.reason)}
                            </span>
                          </div>
                        </td>
                        <td className="col-family">
                          <span className="ts-stats-badge">
                            {formatFamilyLabel(family)}
                          </span>
                        </td>
                        <td
                          className={`num${
                            isSuppressedCount(row.last7Days)
                              ? " is-suppressed"
                              : numericStatCount(row.last7Days) > 0
                                ? " is-warn"
                                : " muted"
                          }`}
                        >
                          {formatStatCount(row.last7Days)}
                        </td>
                        <td
                          className={`num${
                            isSuppressedCount(row.allTime)
                              ? " is-suppressed"
                              : ""
                          }`}
                        >
                          <span
                            className={`ts-web__bar${
                              isSuppressedCount(row.allTime)
                                ? " is-suppressed"
                                : ""
                            }`}
                            aria-hidden="true"
                          >
                            {!isSuppressedCount(row.allTime) && pct > 0 ? (
                              <span
                                className={`ts-web__bar-fill--fail-${family}`}
                                style={{ width: `${pct}%` }}
                              />
                            ) : null}
                          </span>
                          {formatStatCount(row.allTime)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ts-web__table-scroll">
              <table className="ts-stats-fail-table">
                <thead>
                  <tr>
                    <th scope="col">Android OS</th>
                    <th scope="col">Coarse device / build</th>
                    <th scope="col" className="col-family">
                      Top reason
                    </th>
                    <th scope="col" className="num">
                      Shown failures
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {deviceBuilds.map((row) => {
                    const family = classifyFailureReasonFamily(row.topReason);
                    const pct =
                      row.total > 0
                        ? Math.max(
                            4,
                            Math.round((row.total / maxDeviceTotal) * 100),
                          )
                        : 0;
                    const key = `${row.sdkInt}|${row.androidRelease}|${row.buildInfo}`;

                    return (
                      <tr key={key}>
                        <td>
                          <span className="ts-stats-os-pill">
                            Android {row.androidRelease} · API {row.sdkInt}
                          </span>
                        </td>
                        <td>{row.buildInfo || "Unknown build"}</td>
                        <td className="col-family">
                          <span className="ts-stats-reason-inline">
                            <span
                              className={`ts-stats-dot ts-stats-dot--fail-${family}`}
                            />
                            {formatFailureReasonLabel(row.topReason)}
                          </span>
                        </td>
                        <td
                          className={`num${
                            row.total === 0 ? " is-suppressed" : ""
                          }`}
                        >
                          <span
                            className={`ts-web__bar${
                              row.total === 0 ? " is-suppressed" : ""
                            }`}
                            aria-hidden="true"
                          >
                            {pct > 0 ? (
                              <span
                                className={`ts-web__bar-fill--fail-${family}`}
                                style={{ width: `${pct}%` }}
                              />
                            ) : null}
                          </span>
                          {row.total > 0
                            ? row.total.toLocaleString("en-US")
                            : "<5"}
                          {row.suppressedCells > 0 && row.total > 0 ? (
                            <span className="muted">
                              {" "}
                              (+{row.suppressedCells} &lt;5)
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function AppFailuresTable({
  document: doc,
  packageName,
  appName,
}: AppFailuresTableProps) {
  const rows = getAppFailures(doc, packageName);
  if (rows.length === 0) {
    return null;
  }

  return (
    <div className="ts-stats-drawer__failures">
      <p className="ts-stats-drawer__label">
        Install failures for {appName} (grouped by UTC week, reason, Android OS,
        and build)
      </p>
      <div className="ts-stats-drawer__table-wrap">
        <table className="ts-stats-subtable">
          <thead>
            <tr>
              <th scope="col">Week</th>
              <th scope="col">Version</th>
              <th scope="col">Intent</th>
              <th scope="col">Reason</th>
              <th scope="col">Android / build</th>
              <th scope="col" className="num">
                Count
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const family = classifyFailureReasonFamily(row.reason);
              const key = [
                row.weekStartUtcDay,
                row.variantSha256,
                row.intent,
                row.reason,
                row.sdkInt,
                row.buildInfo,
              ].join("|");

              return (
                <tr key={key}>
                  <td className="mono">
                    {formatShortWeek(row.weekStartUtcDay)}
                  </td>
                  <td className="mono">{row.versionName || "—"}</td>
                  <td>{row.intent}</td>
                  <td>
                    <span className="ts-stats-reason-inline">
                      <span
                        className={`ts-stats-dot ts-stats-dot--fail-${family}`}
                      />
                      {formatFailureReasonLabel(row.reason)}
                    </span>
                  </td>
                  <td>
                    <span className="ts-stats-os-pill">
                      Android {row.androidRelease} · API {row.sdkInt}
                    </span>{" "}
                    <span className="muted">{row.buildInfo}</span>
                  </td>
                  <td
                    className={`num${
                      isSuppressedCount(row.count)
                        ? " is-suppressed"
                        : " is-warn"
                    }`}
                  >
                    {formatStatCount(row.count)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatFamilyLabel(family: FailureReasonFamily): string {
  switch (family) {
    case "source":
      return "Source / conflict";
    case "user":
      return "User / permission";
    case "compat":
      return "Compat / storage";
    case "installer":
      return "Installer / network";
    default:
      return assertNever(family);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected family: ${String(value)}`);
}
