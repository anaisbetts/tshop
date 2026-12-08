import type { StatsAppRow, StatsDocument } from "@tshop/shared/stats";
import { numericStatCount } from "@tshop/shared/stats";
import type { CategoryId } from "@tshop/shared/types";
import { Fragment, useMemo, useState } from "react";
import { RawDatasetExplorer } from "./RawDatasetExplorer";
import {
  computeTotalsBreakdown,
  computeWeightedDemand7d,
  formatBytes,
  formatStatCount,
  formatTileBackground,
  isSuppressedCount,
} from "./statsAggregates";
import {
  AppWeeklySparkChart,
  IntentSplitBar,
  WeeklyActivityChart,
} from "./StatsCharts";
import { AppFailuresTable, InstallFailuresCard } from "./StatsFailures";

type SortKey =
  | "rank"
  | "name"
  | "installs7d"
  | "updates7d"
  | "failures7d"
  | "allTime";
type SortDir = "asc" | "desc";

export interface StatsDashboardProps {
  document: StatsDocument;
}

export function StatsDashboard({ document: doc }: StatsDashboardProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryId | "all">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("rank");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [expandedPackage, setExpandedPackage] = useState<string | null>(null);

  const breakdown = useMemo(() => computeTotalsBreakdown(doc), [doc]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = doc.rows.filter((row) => {
      if (categoryFilter !== "all" && row.category !== categoryFilter) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      return (
        row.name.toLowerCase().includes(query) ||
        row.packageName.toLowerCase().includes(query) ||
        row.categoryName.toLowerCase().includes(query)
      );
    });

    return list.slice().sort((a, b) => {
      const cmp = compareRows(a, b, sortKey);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [doc.rows, categoryFilter, searchQuery, sortKey, sortDir]);

  const maxAllTime = useMemo(
    () => Math.max(1, ...doc.rows.map((row) => numericStatCount(row.allTime))),
    [doc.rows],
  );

  const handleSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(nextKey);
    setSortDir(nextKey === "rank" || nextKey === "name" ? "asc" : "desc");
  };

  return (
    <div className="ts-root ts-web">
      <div className="ts-web__inner">
        <header className="ts-web__head">
          <span className="ts-logo ts-logo--big" aria-hidden="true">
            t
          </span>
          <div className="ts-web__head-copy">
            <h1 className="ts-web__title">tShop public stats</h1>
            <p className="ts-stats-sub">
              Completed APK downloads and anonymized install failures across
              published tShop apps.
            </p>
          </div>
        </header>

        <section className="ts-web__totals" aria-label="Headline totals">
          <article className="ts-card ts-web__total">
            <h3>Last 7 days</h3>
            <p className="ts-web__total-num">
              {doc.totals.last7Days.toLocaleString("en-US")}
            </p>
            <IntentSplitBar
              installs={breakdown.installs7d}
              updates={breakdown.updates7d}
            />
          </article>

          <article className="ts-card ts-web__total">
            <h3>All time</h3>
            <p className="ts-web__total-num">
              {doc.totals.allTime.toLocaleString("en-US")}
            </p>
            <p className="ts-web__total-note">
              Sum of shown completed downloads across all published releases.
            </p>
          </article>

          <a
            className="ts-card ts-web__total ts-web__total--link ts-web__total--failures"
            href="#stats-failed-installs"
          >
            <h3>Failed installs · 7d</h3>
            <p
              className={`ts-web__total-num${
                breakdown.failures7d > 0 ? " ts-web__total-num--warn" : ""
              }`}
            >
              {breakdown.failures7d.toLocaleString("en-US")}
            </p>
            <p className="ts-web__total-note">
              {breakdown.failuresAllTime.toLocaleString("en-US")} all time ·
              jump to breakdown ↓
            </p>
          </a>

          <article className="ts-card ts-web__total">
            <h3>Counted apps</h3>
            <p className="ts-web__total-num">
              {doc.totals.apps.toLocaleString("en-US")}
            </p>
            <p className="ts-web__total-note">
              {doc.notCounted.length > 0
                ? `${doc.notCounted.length} external landing ${
                    doc.notCounted.length === 1 ? "app" : "apps"
                  } excluded.`
                : "Rehosted apps with published APKs."}
            </p>
          </article>
        </section>

        <WeeklyActivityChart
          document={doc}
          categoryFilter={categoryFilter}
          onCategoryFilterChange={setCategoryFilter}
        />

        <section
          className="ts-card ts-web__table"
          aria-label="App popularity and downloads"
        >
          <div className="ts-stats-card-head">
            <div>
              <h3>Apps by popularity</h3>
              <p className="ts-stats-sub">
                Click any app row to inspect its 12-week trend, APK variants,
                and install-failure breakdown. Counts under{" "}
                {doc.suppressionThreshold} display as{" "}
                <code>&lt;{doc.suppressionThreshold}</code>.
              </p>
            </div>
          </div>

          <div className="ts-web__controls">
            <label className="ts-sr-only" htmlFor="ts-stats-search">
              Filter apps
            </label>
            <input
              id="ts-stats-search"
              type="search"
              className="ts-web__search"
              placeholder="Filter apps or package IDs…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />

            {doc.categories.length > 0 ? (
              <div
                className="ts-stats-pills"
                role="group"
                aria-label="Filter table by category"
              >
                <button
                  type="button"
                  className={`ts-stats-pill${
                    categoryFilter === "all" ? " is-active" : ""
                  }`}
                  onClick={() => setCategoryFilter("all")}
                >
                  All ({doc.rows.length})
                </button>
                {doc.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`ts-stats-pill${
                      categoryFilter === cat.id ? " is-active" : ""
                    }`}
                    onClick={() => setCategoryFilter(cat.id)}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="ts-web__table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">
                    <SortButton
                      label="#"
                      column="rank"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th scope="col">
                    <SortButton
                      label="App"
                      column="name"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th scope="col" className="col-cat">
                    Category
                  </th>
                  <th scope="col" className="num">
                    <SortButton
                      label="7d installs"
                      column="installs7d"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th scope="col" className="num">
                    <SortButton
                      label="7d updates"
                      column="updates7d"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th scope="col" className="num col-fail">
                    <SortButton
                      label="Failed · 7d"
                      column="failures7d"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th scope="col" className="num">
                    <SortButton
                      label="All time"
                      column="allTime"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={handleSort}
                    />
                  </th>
                  <th scope="col" className="col-toggle">
                    <span className="ts-sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="muted">
                      No matching apps found.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const isExpanded = expandedPackage === row.packageName;
                    const allTimeNum = numericStatCount(row.allTime);
                    const pct = isSuppressedCount(row.allTime)
                      ? 0
                      : Math.max(
                          allTimeNum > 0 ? 4 : 0,
                          Math.round((allTimeNum / maxAllTime) * 100),
                        );

                    return (
                      <Fragment key={row.packageName}>
                        <tr
                          className={`ts-web__row${
                            isExpanded ? " is-expanded" : ""
                          }`}
                        >
                          <td className="rank">#{row.rank}</td>
                          <td>
                            <button
                              type="button"
                              className="ts-web__app-btn"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedPackage((prev) =>
                                  prev === row.packageName
                                    ? null
                                    : row.packageName,
                                )
                              }
                            >
                              <MiniTile row={row} />
                              <span className="ts-web__app-meta">
                                <span className="ts-web__app-name">
                                  {row.name}
                                  {!row.isWarm ? (
                                    <span className="ts-stats-badge ts-stats-badge--seeded">
                                      New
                                    </span>
                                  ) : null}
                                </span>
                                <span className="ts-web__app-cat-inline">
                                  {row.categoryName}
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="col-cat muted">{row.categoryName}</td>
                          <td
                            className={`num${
                              isSuppressedCount(row.installs7d)
                                ? " is-suppressed"
                                : ""
                            }`}
                          >
                            {formatStatCount(row.installs7d)}
                          </td>
                          <td
                            className={`num${
                              isSuppressedCount(row.updates7d)
                                ? " is-suppressed"
                                : ""
                            }`}
                          >
                            {formatStatCount(row.updates7d)}
                          </td>
                          <td
                            className={`num col-fail${
                              isSuppressedCount(row.failures7d)
                                ? " is-suppressed"
                                : numericStatCount(row.failures7d) > 0
                                  ? " is-warn"
                                  : " muted"
                            }`}
                          >
                            {formatStatCount(row.failures7d)}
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
                                <span style={{ width: `${pct}%` }} />
                              ) : null}
                            </span>
                            {formatStatCount(row.allTime)}
                          </td>
                          <td className="col-toggle">
                            <button
                              type="button"
                              className={`ts-web__chevron${
                                isExpanded ? " is-open" : ""
                              }`}
                              aria-label={
                                isExpanded
                                  ? `Collapse ${row.name}`
                                  : `Expand ${row.name}`
                              }
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedPackage((prev) =>
                                  prev === row.packageName
                                    ? null
                                    : row.packageName,
                                )
                              }
                            >
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 12 12"
                                aria-hidden="true"
                              >
                                <path
                                  d="M2.5 4.25L6 7.75L9.5 4.25"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </button>
                          </td>
                        </tr>

                        {isExpanded ? (
                          <tr className="ts-web__detail-row">
                            <td colSpan={8}>
                              <AppRowDetail document={doc} row={row} />
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <InstallFailuresCard document={doc} />

        <RawDatasetExplorer document={doc} />
      </div>
    </div>
  );
}

function MiniTile({ row }: { row: StatsAppRow }) {
  return (
    <span
      className="ts-tile ts-web__tile"
      style={{ background: formatTileBackground(row.tile) }}
      aria-hidden="true"
    >
      <span className="ts-tile__clip">
        <img
          className="ts-tile__art"
          src={row.tile.iconUrl}
          alt=""
          loading="lazy"
          style={{ transform: `scale(${row.tile.iconScale})` }}
        />
      </span>
    </span>
  );
}

function SortButton({
  label,
  column,
  activeKey,
  dir,
  onSort,
}: {
  label: string;
  column: SortKey;
  activeKey: SortKey;
  dir: SortDir;
  onSort: (key: SortKey) => void;
}) {
  const isActive = activeKey === column;
  return (
    <button
      type="button"
      className={`ts-web__sort-btn${isActive ? " is-active" : ""}`}
      onClick={() => onSort(column)}
    >
      {label}
      {isActive ? (
        <span aria-hidden="true">{dir === "asc" ? "↑" : "↓"}</span>
      ) : null}
    </button>
  );
}

function AppRowDetail({
  document: doc,
  row,
}: {
  document: StatsDocument;
  row: StatsAppRow;
}) {
  const weightedDemand7d = computeWeightedDemand7d(row);

  return (
    <div className="ts-stats-drawer">
      <div className="ts-stats-drawer__top">
        <dl className="ts-stats-drawer__facts">
          <div>
            <dt>Package ID</dt>
            <dd className="mono">{row.packageName}</dd>
          </div>
          <div>
            <dt>Ranking state</dt>
            <dd>
              {row.isWarm
                ? `Warm · global #${row.rank}`
                : "Seeded · new app (<14d or <25 installs)"}
            </dd>
          </div>
          <div>
            <dt>7d weighted demand</dt>
            <dd className="mono">
              {weightedDemand7d === null
                ? "Suppressed (<5)"
                : `${weightedDemand7d.toLocaleString("en-US")} (ins + 0.25×upd)`}
            </dd>
          </div>
          <div>
            <dt>Failed installs · 7d / all</dt>
            <dd className="mono">
              {formatStatCount(row.failures7d)} /{" "}
              {formatStatCount(row.failuresAllTime)}
            </dd>
          </div>
        </dl>

        <AppWeeklySparkChart
          document={doc}
          packageName={row.packageName}
          appName={row.name}
        />
      </div>

      <div className="ts-stats-drawer__variants">
        <p className="ts-stats-drawer__label">
          Versions &amp; APK variants (last 12 UTC weeks · joined from{" "}
          <code>completions.sha256</code>)
        </p>
        {row.variants.length === 0 ? (
          <p className="ts-stats-raw__empty">No published APK variants.</p>
        ) : (
          <div className="ts-stats-drawer__table-wrap">
            <table className="ts-stats-subtable">
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Variant / ABI</th>
                  <th scope="col">APK SHA-256</th>
                  <th scope="col" className="num">
                    Installs
                  </th>
                  <th scope="col" className="num">
                    Updates
                  </th>
                  <th scope="col" className="num">
                    Direct
                  </th>
                  <th scope="col" className="num">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {row.variants.map((variant) => (
                  <tr key={variant.sha256}>
                    <td>
                      <span className="mono">{variant.versionName}</span>
                      {variant.versionCode !== null ? (
                        <span className="muted"> ({variant.versionCode})</span>
                      ) : null}{" "}
                      <span
                        className={`ts-stats-badge${
                          variant.current ? " ts-stats-badge--current" : ""
                        }`}
                      >
                        {variant.current ? "Current" : "Superseded"}
                      </span>
                    </td>
                    <td>
                      {variant.label ? (
                        <strong>{variant.label} · </strong>
                      ) : null}
                      <span className="muted">
                        {variant.abis.length > 0
                          ? variant.abis.join(", ")
                          : "universal"}{" "}
                        · {formatBytes(variant.sizeBytes)}
                      </span>
                    </td>
                    <td className="mono muted" title={variant.sha256}>
                      {variant.sha256.slice(0, 12)}…
                    </td>
                    <td
                      className={`num${
                        isSuppressedCount(variant.installs)
                          ? " is-suppressed"
                          : ""
                      }`}
                    >
                      {formatStatCount(variant.installs)}
                    </td>
                    <td
                      className={`num${
                        isSuppressedCount(variant.updates)
                          ? " is-suppressed"
                          : ""
                      }`}
                    >
                      {formatStatCount(variant.updates)}
                    </td>
                    <td
                      className={`num${
                        isSuppressedCount(variant.unknown)
                          ? " is-suppressed"
                          : " muted"
                      }`}
                    >
                      {formatStatCount(variant.unknown)}
                    </td>
                    <td
                      className={`num${
                        isSuppressedCount(variant.total) ? " is-suppressed" : ""
                      }`}
                    >
                      {formatStatCount(variant.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AppFailuresTable
        document={doc}
        packageName={row.packageName}
        appName={row.name}
      />
    </div>
  );
}

function compareRows(a: StatsAppRow, b: StatsAppRow, key: SortKey): number {
  switch (key) {
    case "rank":
      return a.rank - b.rank;
    case "name":
      return a.name.localeCompare(b.name);
    case "installs7d":
      return numericStatCount(a.installs7d) - numericStatCount(b.installs7d);
    case "updates7d":
      return numericStatCount(a.updates7d) - numericStatCount(b.updates7d);
    case "failures7d":
      return numericStatCount(a.failures7d) - numericStatCount(b.failures7d);
    case "allTime":
      return numericStatCount(a.allTime) - numericStatCount(b.allTime);
    default:
      return assertNever(key);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected sort key: ${String(value)}`);
}
