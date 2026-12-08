import type { StatsDocument } from "@tshop/shared/stats";
import { formatFailureReasonLabel } from "@tshop/shared/stats";
import { useMemo, useState } from "react";
import { formatStatCount, isSuppressedCount } from "./statsAggregates";

const MAX_PREVIEW_ROWS = 40;
const MAX_JSON_PREVIEW_LINES = 80;

type ExplorerTab = "completions" | "failures" | "json";

export interface RawDatasetExplorerProps {
  document: StatsDocument;
  defaultTab?: ExplorerTab;
}

export function RawDatasetExplorer({
  document: doc,
  defaultTab = "completions",
}: RawDatasetExplorerProps) {
  const [tab, setTab] = useState<ExplorerTab>(defaultTab);
  const [copied, setCopied] = useState(false);

  const nameByPackage = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of doc.rows) {
      map.set(row.packageName, row.name);
    }
    return map;
  }, [doc.rows]);

  const jsonString = useMemo(
    () => (tab === "json" ? JSON.stringify(doc, null, 2) : null),
    [doc, tab],
  );

  const jsonPreview = useMemo(() => {
    if (jsonString === null) {
      return "";
    }
    const lines = jsonString.split("\n");
    if (lines.length <= MAX_JSON_PREVIEW_LINES) {
      return jsonString;
    }
    return `${lines.slice(0, MAX_JSON_PREVIEW_LINES).join("\n")}\n  // … ${(
      lines.length - MAX_JSON_PREVIEW_LINES
    ).toLocaleString("en-US")} more lines in /stats/stats.json`;
  }, [jsonString]);

  const handleCopy = () => {
    const fullJson = jsonString ?? JSON.stringify(doc, null, 2);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(fullJson).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      });
    }
  };

  const shownCompletions = doc.weeklySeries.slice(0, MAX_PREVIEW_ROWS);
  const shownFailures = doc.failureWeeklySeries.slice(0, MAX_PREVIEW_ROWS);

  return (
    <section
      className="ts-card ts-stats-raw"
      aria-label="Raw weekly dataset and JSON"
    >
      <div className="ts-stats-card-head">
        <div>
          <h3>Raw weekly dataset &amp; stats.json</h3>
          <p className="ts-stats-sub">
            The same machine-readable JSON published at{" "}
            <code>/stats/stats.json</code> (refreshed every 6 hours).
          </p>
        </div>

        <div className="ts-stats-raw__actions">
          <div
            className="ts-stats-pills"
            role="tablist"
            aria-label="Dataset view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "completions"}
              className={`ts-stats-pill${tab === "completions" ? " is-active" : ""}`}
              onClick={() => setTab("completions")}
            >
              Completions ({doc.weeklySeries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "failures"}
              className={`ts-stats-pill${tab === "failures" ? " is-active" : ""}`}
              onClick={() => setTab("failures")}
            >
              Failed installs ({doc.failureWeeklySeries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "json"}
              className={`ts-stats-pill${tab === "json" ? " is-active" : ""}`}
              onClick={() => setTab("json")}
            >
              stats.json
            </button>
          </div>

          <a
            className="ts-stats-action-btn"
            href="/stats/stats.json"
            download="stats.json"
          >
            Download JSON ↓
          </a>
        </div>
      </div>

      {tab === "completions" ? (
        shownCompletions.length === 0 ? (
          <p className="ts-stats-raw__empty">
            No weekly completion buckets recorded yet.
          </p>
        ) : (
          <>
            <div className="ts-stats-raw__table-wrap">
              <table className="ts-stats-subtable">
                <thead>
                  <tr>
                    <th scope="col">Week (UTC Mon)</th>
                    <th scope="col">App</th>
                    <th scope="col">Version</th>
                    <th scope="col">APK SHA-256</th>
                    <th scope="col" className="num">
                      Install
                    </th>
                    <th scope="col" className="num">
                      Update
                    </th>
                    <th scope="col" className="num">
                      Unknown
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shownCompletions.map((row) => (
                    <tr
                      key={`${row.weekStartUtcDay}|${row.packageName}|${row.variantSha256}`}
                    >
                      <td className="mono">{row.weekStartUtcDay}</td>
                      <td>
                        {nameByPackage.get(row.packageName) ?? row.packageName}
                      </td>
                      <td className="mono">
                        {row.versionName}
                        {row.versionCode !== null ? (
                          <span className="muted"> ({row.versionCode})</span>
                        ) : null}
                      </td>
                      <td className="mono muted" title={row.variantSha256}>
                        {row.variantSha256.slice(0, 12)}…
                      </td>
                      <td
                        className={`num${
                          isSuppressedCount(row.install) ? " is-suppressed" : ""
                        }`}
                      >
                        {formatStatCount(row.install)}
                      </td>
                      <td
                        className={`num${
                          isSuppressedCount(row.update) ? " is-suppressed" : ""
                        }`}
                      >
                        {formatStatCount(row.update)}
                      </td>
                      <td
                        className={`num${
                          isSuppressedCount(row.unknown)
                            ? " is-suppressed"
                            : " muted"
                        }`}
                      >
                        {formatStatCount(row.unknown)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {doc.weeklySeries.length > MAX_PREVIEW_ROWS ? (
              <p className="ts-stats-raw__foot">
                Showing newest {MAX_PREVIEW_ROWS} of{" "}
                {doc.weeklySeries.length.toLocaleString("en-US")} weekly
                buckets. Download <code>stats.json</code> for the complete
                series.
              </p>
            ) : null}
          </>
        )
      ) : tab === "failures" ? (
        shownFailures.length === 0 ? (
          <p className="ts-stats-raw__empty">
            No install-failure buckets recorded yet.
          </p>
        ) : (
          <>
            <div className="ts-stats-raw__table-wrap">
              <table className="ts-stats-subtable">
                <thead>
                  <tr>
                    <th scope="col">Week (UTC Mon)</th>
                    <th scope="col">App</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Intent</th>
                    <th scope="col">Android / build</th>
                    <th scope="col" className="num">
                      Count
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shownFailures.map((row) => (
                    <tr
                      key={[
                        row.weekStartUtcDay,
                        row.packageName,
                        row.variantSha256,
                        row.intent,
                        row.reason,
                        row.sdkInt,
                        row.buildInfo,
                      ].join("|")}
                    >
                      <td className="mono">{row.weekStartUtcDay}</td>
                      <td>
                        {nameByPackage.get(row.packageName) ?? row.packageName}
                      </td>
                      <td>
                        {formatFailureReasonLabel(row.reason)}{" "}
                        <code className="ts-stats-reason-code">
                          {row.reason}
                        </code>
                      </td>
                      <td>{row.intent}</td>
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
                  ))}
                </tbody>
              </table>
            </div>
            {doc.failureWeeklySeries.length > MAX_PREVIEW_ROWS ? (
              <p className="ts-stats-raw__foot">
                Showing newest {MAX_PREVIEW_ROWS} of{" "}
                {doc.failureWeeklySeries.length.toLocaleString("en-US")} failure
                buckets. Download <code>stats.json</code> for the complete
                series.
              </p>
            ) : null}
          </>
        )
      ) : (
        <div className="ts-stats-json">
          <div className="ts-stats-json__bar">
            <span className="mono">/stats/stats.json</span>
            <button
              type="button"
              className="ts-stats-action-btn"
              onClick={handleCopy}
            >
              {copied ? "Copied!" : "Copy JSON"}
            </button>
          </div>
          <pre className="ts-stats-json__pre">
            <code>{jsonPreview}</code>
          </pre>
        </div>
      )}
    </section>
  );
}
