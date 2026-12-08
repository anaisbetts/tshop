import type { StatsDocument } from "@tshop/shared/stats";
import type { CategoryId } from "@tshop/shared/types";
import { useState } from "react";
import {
  aggregateWeeklyFailures,
  aggregateWeeklySeries,
  formatShortWeek,
} from "./statsAggregates";
import type {
  WeeklyAggregatePoint,
  WeeklyFailureAggregatePoint,
} from "./statsAggregates";

const CHART_WIDTH = 680;
const CHART_HEIGHT = 176;
const PLOT_TOP = 16;
const PLOT_BOTTOM = 148;
const PLOT_LEFT = 42;
const PLOT_RIGHT = 668;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;

const SPARK_WIDTH = 280;
const SPARK_HEIGHT = 76;
const SPARK_TOP = 6;
const SPARK_BOTTOM = 60;
const SPARK_LEFT = 4;
const SPARK_RIGHT = 276;

export type WeeklyChartMode = "downloads" | "failures";

export interface WeeklyActivityChartProps {
  document: StatsDocument;
  categoryFilter: CategoryId | "all";
  onCategoryFilterChange?: (next: CategoryId | "all") => void;
  defaultMode?: WeeklyChartMode;
}

export interface AppWeeklySparkChartProps {
  document: StatsDocument;
  packageName: string;
  appName: string;
}

export interface IntentSplitBarProps {
  installs: number;
  updates: number;
}

export function WeeklyActivityChart({
  document: doc,
  categoryFilter,
  onCategoryFilterChange,
  defaultMode = "downloads",
}: WeeklyActivityChartProps) {
  const [chartMode, setChartMode] = useState<WeeklyChartMode>(defaultMode);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const downloadPoints = aggregateWeeklySeries(doc, categoryFilter);
  const failurePoints = aggregateWeeklyFailures(doc, categoryFilter);
  const hasCategories = doc.categories.length > 0;

  return (
    <section
      className="ts-card ts-stats-chart-card"
      aria-label={
        chartMode === "downloads"
          ? "Weekly completed downloads"
          : "Weekly failed installs"
      }
    >
      <div className="ts-stats-card-head">
        <div>
          <h3>
            {chartMode === "downloads"
              ? "Weekly downloads (last 12 UTC weeks)"
              : "Weekly failed installs (last 12 UTC weeks)"}
          </h3>
          <p className="ts-stats-sub">
            {chartMode === "downloads"
              ? "Stacked by download intent across published releases. Buckets under 5 are omitted."
              : "Stacked by failure reason family from anonymized install-failure pings. Buckets under 5 are omitted."}
          </p>
        </div>

        <div className="ts-stats-chart-controls">
          <div
            className="ts-stats-pills"
            role="tablist"
            aria-label="Chart metric"
          >
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "downloads"}
              className={`ts-stats-pill${chartMode === "downloads" ? " is-active" : ""}`}
              onClick={() => {
                setChartMode("downloads");
                setActiveIndex(null);
              }}
            >
              Downloads
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "failures"}
              className={`ts-stats-pill${chartMode === "failures" ? " is-active" : ""}`}
              onClick={() => {
                setChartMode("failures");
                setActiveIndex(null);
              }}
            >
              Failed installs
            </button>
          </div>

          {onCategoryFilterChange && hasCategories ? (
            <div
              className="ts-stats-pills"
              role="group"
              aria-label="Filter chart by category"
            >
              <button
                type="button"
                className={`ts-stats-pill${categoryFilter === "all" ? " is-active" : ""}`}
                onClick={() => onCategoryFilterChange("all")}
              >
                All
              </button>
              {doc.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`ts-stats-pill${categoryFilter === cat.id ? " is-active" : ""}`}
                  onClick={() => onCategoryFilterChange(cat.id)}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {chartMode === "downloads" ? (
        <DownloadsBarSvg
          points={downloadPoints}
          activeIndex={activeIndex}
          onActiveIndexChange={setActiveIndex}
        />
      ) : (
        <FailuresBarSvg
          points={failurePoints}
          activeIndex={activeIndex}
          onActiveIndexChange={setActiveIndex}
        />
      )}
    </section>
  );
}

export function AppWeeklySparkChart({
  document: doc,
  packageName,
  appName,
}: AppWeeklySparkChartProps) {
  const points = aggregateWeeklySeries(doc, "all", packageName);
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(0, ...points.map((p) => p.total));
  const active = hovered !== null ? (points[hovered] ?? null) : null;

  if (maxVal === 0) {
    return (
      <div className="ts-stats-spark">
        <div className="ts-stats-spark__head">
          <span className="ts-stats-spark__title">12-week trend</span>
        </div>
        <div className="ts-stats-spark__empty">
          All weekly buckets are currently below the &lt;5 display threshold.
        </div>
      </div>
    );
  }

  const slotW = (SPARK_RIGHT - SPARK_LEFT) / Math.max(points.length, 1);
  const barW = Math.max(8, Math.min(16, slotW * 0.65));
  const usableH = SPARK_BOTTOM - SPARK_TOP;

  return (
    <div className="ts-stats-spark">
      <div className="ts-stats-spark__head">
        <span className="ts-stats-spark__title">12-week trend</span>
        <span className="ts-stats-spark__readout">
          {active ? (
            <>
              <b>{formatShortWeek(active.weekStartUtcDay)}</b>:{" "}
              {active.install.toLocaleString("en-US")} ins ·{" "}
              {active.update.toLocaleString("en-US")} upd
            </>
          ) : (
            <>Peak {maxVal.toLocaleString("en-US")}/wk</>
          )}
        </span>
      </div>
      <svg
        className="ts-stats-spark__svg"
        viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
        role="img"
        aria-label={`Weekly downloads for ${appName}`}
      >
        <line
          x1={SPARK_LEFT}
          x2={SPARK_RIGHT}
          y1={SPARK_BOTTOM}
          y2={SPARK_BOTTOM}
          className="ts-stats-gridline"
        />
        {points.map((pt, idx) => {
          const cx = SPARK_LEFT + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const installH = (pt.install / maxVal) * usableH;
          const updateH = (pt.update / maxVal) * usableH;
          const unknownH = (pt.unknown / maxVal) * usableH;
          const yInstall = SPARK_BOTTOM - installH;
          const yUpdate = yInstall - updateH;
          const yUnknown = yUpdate - unknownH;

          return (
            <g
              key={pt.weekStartUtcDay}
              className={`ts-stats-bar-group${hovered === idx ? " is-active" : ""}`}
              onMouseEnter={() => setHovered(idx)}
              onMouseLeave={() => setHovered(null)}
            >
              <rect
                x={SPARK_LEFT + idx * slotW}
                y={SPARK_TOP}
                width={slotW}
                height={usableH}
                className="ts-stats-bar-hit"
              />
              {installH > 0 ? (
                <rect
                  x={x}
                  y={yInstall}
                  width={barW}
                  height={installH}
                  rx={1.5}
                  className="ts-stats-seg ts-stats-seg--install"
                />
              ) : null}
              {updateH > 0 ? (
                <rect
                  x={x}
                  y={yUpdate}
                  width={barW}
                  height={updateH}
                  rx={1.5}
                  className="ts-stats-seg ts-stats-seg--update"
                />
              ) : null}
              {unknownH > 0 ? (
                <rect
                  x={x}
                  y={yUnknown}
                  width={barW}
                  height={unknownH}
                  rx={1.5}
                  className="ts-stats-seg ts-stats-seg--unknown"
                />
              ) : null}
              {idx === 0 || idx === points.length - 1 ? (
                <text
                  x={cx}
                  y={SPARK_HEIGHT - 3}
                  textAnchor={idx === 0 ? "start" : "end"}
                  className="ts-stats-axis"
                >
                  {formatShortWeek(pt.weekStartUtcDay)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function IntentSplitBar({ installs, updates }: IntentSplitBarProps) {
  const total = installs + updates;
  const installPct = total > 0 ? Math.round((installs / total) * 100) : 0;
  const updatePct = total > 0 ? 100 - installPct : 0;

  return (
    <div className="ts-stats-split">
      <div className="ts-stats-split__track" aria-hidden="true">
        {total > 0 ? (
          <>
            <span
              className="ts-stats-split__install"
              style={{ width: `${installPct}%` }}
            />
            <span
              className="ts-stats-split__update"
              style={{ width: `${updatePct}%` }}
            />
          </>
        ) : null}
      </div>
      <div className="ts-stats-split__labels">
        <span>
          <span className="ts-stats-dot ts-stats-dot--install" />
          {installs.toLocaleString("en-US")} installs
        </span>
        <span>
          <span className="ts-stats-dot ts-stats-dot--update" />
          {updates.toLocaleString("en-US")} updates
        </span>
      </div>
    </div>
  );
}

function DownloadsBarSvg({
  points,
  activeIndex,
  onActiveIndexChange,
}: {
  points: ReadonlyArray<WeeklyAggregatePoint>;
  activeIndex: number | null;
  onActiveIndexChange: (next: number | null) => void;
}) {
  const maxTotal = Math.max(0, ...points.map((p) => p.total));
  const yCeiling = niceCeiling(maxTotal);
  const resolvedIndex =
    activeIndex !== null ? activeIndex : Math.max(0, points.length - 1);
  const activePoint = points[resolvedIndex] ?? null;

  return (
    <>
      <div className="ts-stats-chart-meta">
        <div className="ts-stats-legend" aria-label="Legend">
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--install" />
            Installs
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--update" />
            Updates
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--unknown" />
            Direct / unknown
          </span>
        </div>

        {activePoint ? (
          <div className="ts-stats-readout" aria-live="polite">
            <strong>
              Week of {formatShortWeek(activePoint.weekStartUtcDay)}
            </strong>
            <span className="ts-stats-readout__sep">·</span>
            <span>{activePoint.install.toLocaleString("en-US")} installs</span>
            <span className="ts-stats-readout__sep">·</span>
            <span>{activePoint.update.toLocaleString("en-US")} updates</span>
            {activePoint.unknown > 0 ? (
              <>
                <span className="ts-stats-readout__sep">·</span>
                <span>
                  {activePoint.unknown.toLocaleString("en-US")} direct
                </span>
              </>
            ) : null}
            {activePoint.suppressedCells > 0 ? (
              <span className="ts-stats-readout__muted">
                (+{activePoint.suppressedCells} suppressed)
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {maxTotal === 0 ? (
        <div className="ts-stats-empty-chart">
          No completed download buckets have reached the display threshold of 5
          yet.
        </div>
      ) : (
        <div className="ts-stats-svg-wrap">
          <svg
            className="ts-stats-svg"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Weekly downloads stacked bar chart"
          >
            {[0, 0.5, 1].map((frac) => {
              const y = PLOT_BOTTOM - frac * PLOT_HEIGHT;
              const val = Math.round(frac * yCeiling);
              return (
                <g key={frac}>
                  <line
                    x1={PLOT_LEFT}
                    x2={PLOT_RIGHT}
                    y1={y}
                    y2={y}
                    className="ts-stats-gridline"
                  />
                  <text
                    x={PLOT_LEFT - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="ts-stats-axis"
                  >
                    {val.toLocaleString("en-US")}
                  </text>
                </g>
              );
            })}

            {points.map((pt, idx) => {
              const slotW = PLOT_WIDTH / Math.max(points.length, 1);
              const barW = Math.min(34, Math.max(16, slotW * 0.62));
              const cx = PLOT_LEFT + idx * slotW + slotW / 2;
              const x = cx - barW / 2;
              const installH = (pt.install / yCeiling) * PLOT_HEIGHT;
              const updateH = (pt.update / yCeiling) * PLOT_HEIGHT;
              const unknownH = (pt.unknown / yCeiling) * PLOT_HEIGHT;
              const yInstall = PLOT_BOTTOM - installH;
              const yUpdate = yInstall - updateH;
              const yUnknown = yUpdate - unknownH;
              const isActive = resolvedIndex === idx;

              return (
                <g
                  key={pt.weekStartUtcDay}
                  className={`ts-stats-bar-group${isActive ? " is-active" : ""}`}
                  tabIndex={0}
                  role="button"
                  aria-label={`Week of ${pt.weekStartUtcDay}: ${pt.install} installs, ${pt.update} updates, ${pt.unknown} direct`}
                  onMouseEnter={() => onActiveIndexChange(idx)}
                  onFocus={() => onActiveIndexChange(idx)}
                  onMouseLeave={() => onActiveIndexChange(null)}
                >
                  <rect
                    x={PLOT_LEFT + idx * slotW + 2}
                    y={PLOT_TOP}
                    width={slotW - 4}
                    height={PLOT_HEIGHT}
                    rx={6}
                    className="ts-stats-bar-hit"
                  />
                  {installH > 0 ? (
                    <rect
                      x={x}
                      y={yInstall}
                      width={barW}
                      height={installH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--install"
                    />
                  ) : null}
                  {updateH > 0 ? (
                    <rect
                      x={x}
                      y={yUpdate}
                      width={barW}
                      height={updateH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--update"
                    />
                  ) : null}
                  {unknownH > 0 ? (
                    <rect
                      x={x}
                      y={yUnknown}
                      width={barW}
                      height={unknownH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--unknown"
                    />
                  ) : null}
                  <text
                    x={cx}
                    y={PLOT_BOTTOM + 16}
                    textAnchor="middle"
                    className={`ts-stats-axis${isActive ? " is-active" : ""}`}
                  >
                    {formatShortWeek(pt.weekStartUtcDay)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </>
  );
}

function FailuresBarSvg({
  points,
  activeIndex,
  onActiveIndexChange,
}: {
  points: ReadonlyArray<WeeklyFailureAggregatePoint>;
  activeIndex: number | null;
  onActiveIndexChange: (next: number | null) => void;
}) {
  const maxTotal = Math.max(0, ...points.map((p) => p.total));
  const yCeiling = niceCeiling(maxTotal);
  const resolvedIndex =
    activeIndex !== null ? activeIndex : Math.max(0, points.length - 1);
  const activePoint = points[resolvedIndex] ?? null;

  return (
    <>
      <div className="ts-stats-chart-meta">
        <div className="ts-stats-legend" aria-label="Failure reason families">
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-source" />
            Source / conflict
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-user" />
            User / permission
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-compat" />
            Compat / storage
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-installer" />
            Installer / network
          </span>
        </div>

        {activePoint ? (
          <div className="ts-stats-readout" aria-live="polite">
            <strong>
              Week of {formatShortWeek(activePoint.weekStartUtcDay)}
            </strong>
            <span className="ts-stats-readout__sep">·</span>
            <span>{activePoint.total.toLocaleString("en-US")} shown</span>
            {activePoint.source > 0 ? (
              <>
                <span className="ts-stats-readout__sep">·</span>
                <span>{activePoint.source} source</span>
              </>
            ) : null}
            {activePoint.user > 0 ? (
              <>
                <span className="ts-stats-readout__sep">·</span>
                <span>{activePoint.user} user</span>
              </>
            ) : null}
            {activePoint.compat > 0 ? (
              <>
                <span className="ts-stats-readout__sep">·</span>
                <span>{activePoint.compat} compat</span>
              </>
            ) : null}
            {activePoint.installer > 0 ? (
              <>
                <span className="ts-stats-readout__sep">·</span>
                <span>{activePoint.installer} installer</span>
              </>
            ) : null}
            {activePoint.suppressedCells > 0 ? (
              <span className="ts-stats-readout__muted">
                (+{activePoint.suppressedCells} suppressed)
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {maxTotal === 0 ? (
        <div className="ts-stats-empty-chart">
          No install-failure buckets have reached the display threshold of 5
          yet.
        </div>
      ) : (
        <div className="ts-stats-svg-wrap">
          <svg
            className="ts-stats-svg"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            role="img"
            aria-label="Weekly failed installs stacked bar chart"
          >
            {[0, 0.5, 1].map((frac) => {
              const y = PLOT_BOTTOM - frac * PLOT_HEIGHT;
              const val = Math.round(frac * yCeiling);
              return (
                <g key={frac}>
                  <line
                    x1={PLOT_LEFT}
                    x2={PLOT_RIGHT}
                    y1={y}
                    y2={y}
                    className="ts-stats-gridline"
                  />
                  <text
                    x={PLOT_LEFT - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="ts-stats-axis"
                  >
                    {val.toLocaleString("en-US")}
                  </text>
                </g>
              );
            })}

            {points.map((pt, idx) => {
              const slotW = PLOT_WIDTH / Math.max(points.length, 1);
              const barW = Math.min(34, Math.max(16, slotW * 0.62));
              const cx = PLOT_LEFT + idx * slotW + slotW / 2;
              const x = cx - barW / 2;
              const sourceH = (pt.source / yCeiling) * PLOT_HEIGHT;
              const userH = (pt.user / yCeiling) * PLOT_HEIGHT;
              const compatH = (pt.compat / yCeiling) * PLOT_HEIGHT;
              const installerH = (pt.installer / yCeiling) * PLOT_HEIGHT;
              const ySource = PLOT_BOTTOM - sourceH;
              const yUser = ySource - userH;
              const yCompat = yUser - compatH;
              const yInstaller = yCompat - installerH;
              const isActive = resolvedIndex === idx;

              return (
                <g
                  key={pt.weekStartUtcDay}
                  className={`ts-stats-bar-group${isActive ? " is-active" : ""}`}
                  tabIndex={0}
                  role="button"
                  aria-label={`Week of ${pt.weekStartUtcDay}: ${pt.total} shown install failures`}
                  onMouseEnter={() => onActiveIndexChange(idx)}
                  onFocus={() => onActiveIndexChange(idx)}
                  onMouseLeave={() => onActiveIndexChange(null)}
                >
                  <rect
                    x={PLOT_LEFT + idx * slotW + 2}
                    y={PLOT_TOP}
                    width={slotW - 4}
                    height={PLOT_HEIGHT}
                    rx={6}
                    className="ts-stats-bar-hit"
                  />
                  {sourceH > 0 ? (
                    <rect
                      x={x}
                      y={ySource}
                      width={barW}
                      height={sourceH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--fail-source"
                    />
                  ) : null}
                  {userH > 0 ? (
                    <rect
                      x={x}
                      y={yUser}
                      width={barW}
                      height={userH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--fail-user"
                    />
                  ) : null}
                  {compatH > 0 ? (
                    <rect
                      x={x}
                      y={yCompat}
                      width={barW}
                      height={compatH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--fail-compat"
                    />
                  ) : null}
                  {installerH > 0 ? (
                    <rect
                      x={x}
                      y={yInstaller}
                      width={barW}
                      height={installerH}
                      rx={3}
                      className="ts-stats-seg ts-stats-seg--fail-installer"
                    />
                  ) : null}
                  <text
                    x={cx}
                    y={PLOT_BOTTOM + 16}
                    textAnchor="middle"
                    className={`ts-stats-axis${isActive ? " is-active" : ""}`}
                  >
                    {formatShortWeek(pt.weekStartUtcDay)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </>
  );
}

function niceCeiling(maxVal: number): number {
  if (maxVal <= 10) {
    return 10;
  }
  const magnitude = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const normalized = maxVal / magnitude;
  const steps = [1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
  for (const step of steps) {
    if (normalized <= step) {
      return step * magnitude;
    }
  }
  return 10 * magnitude;
}
