import { useState } from 'react'

import { CATEGORIES, type Category } from './catalog.ts'
import {
  aggregateWeeklyFailures,
  aggregateWeeklySeries,
  formatFailureReasonLabel,
  formatShortWeek,
  type StatsDataset,
  type WeeklyAggregatePoint,
  type WeeklyFailureAggregatePoint,
} from './statsData.ts'

const CHART_HEIGHT = 176
const CHART_PLOT_TOP = 12
const CHART_PLOT_BOTTOM = 26
const CHART_PLOT_LEFT = 44
const CHART_PLOT_RIGHT = 12
const CHART_VIEWBOX_WIDTH = 720
const SPARK_HEIGHT = 82
const SPARK_VIEWBOX_WIDTH = 360

export type CategoryFilter = Category | 'All'
export type ChartMetricMode = 'downloads' | 'failures'

export interface WeeklyActivityChartProps {
  dataset: StatsDataset
  category?: CategoryFilter
  onCategoryChange?: (next: CategoryFilter) => void
  showCategoryTabs?: boolean
  initialMetricMode?: ChartMetricMode
}

export interface AppWeeklySparkChartProps {
  dataset: StatsDataset
  packageName: string
  appName: string
}

export interface IntentSplitBarProps {
  installs: number
  updates: number
}

type SegmentKind =
  | 'install'
  | 'update'
  | 'unknown'
  | 'fail-source'
  | 'fail-user'
  | 'fail-compat'
  | 'fail-installer'

interface BarSegment {
  kind: SegmentKind
  y: number
  height: number
  isTop: boolean
}

/** Store-wide 12-week stacked bar chart supporting both Completed Downloads (`weeklySeries`) and Failed Installs (`failureWeeklySeries`). */
export function WeeklyActivityChart({
  dataset,
  category = 'All',
  onCategoryChange,
  showCategoryTabs = true,
  initialMetricMode = 'downloads',
}: WeeklyActivityChartProps) {
  const [metricMode, setMetricMode] = useState<ChartMetricMode>(initialMetricMode)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)

  const downloadPoints = aggregateWeeklySeries(dataset, { category })
  const failurePoints = aggregateWeeklyFailures(dataset, { category })
  const weekCount = dataset.weeks.length

  const maxTotal =
    metricMode === 'downloads'
      ? Math.max(...downloadPoints.map((point) => point.total), 0)
      : Math.max(...failurePoints.map((point) => point.total), 0)
  const scaleMax = niceCeiling(maxTotal)
  const hasData = maxTotal > 0

  const activeIndex = hoveredIndex ?? (hasData ? weekCount - 1 : null)
  const plotWidth = CHART_VIEWBOX_WIDTH - CHART_PLOT_LEFT - CHART_PLOT_RIGHT
  const plotHeight = CHART_HEIGHT - CHART_PLOT_TOP - CHART_PLOT_BOTTOM
  const slotWidth = plotWidth / Math.max(weekCount, 1)
  const barWidth = Math.min(34, Math.max(14, slotWidth * 0.56))
  const gridSteps = [0, 0.25, 0.5, 0.75, 1]

  function handleMetricChange(next: ChartMetricMode) {
    setMetricMode(next)
    setHoveredIndex(null)
  }

  return (
    <section
      className="ts-card ts-stats-chart-card"
      aria-label={metricMode === 'downloads' ? 'Weekly completed downloads' : 'Weekly failed installs'}
    >
      <div className="ts-stats-card-head">
        <div>
          <h3>
            {metricMode === 'downloads'
              ? `Weekly completed downloads · last ${weekCount} UTC weeks`
              : `Weekly failed installs · last ${weekCount} UTC weeks`}
          </h3>
          <p className="ts-stats-sub">
            {metricMode === 'downloads'
              ? 'Bucketed by UTC week (Mon–Sun) so low-volume apps can’t be read as real-time activity.'
              : 'Aggregated from failureWeeklySeries and grouped by failure family. Buckets under 5 are omitted.'}
          </p>
        </div>

        <div className="ts-stats-chart-controls">
          <div className="ts-stats-pills" role="tablist" aria-label="Chart metric">
            <button
              type="button"
              role="tab"
              aria-selected={metricMode === 'downloads'}
              className={`ts-stats-pill${metricMode === 'downloads' ? ' is-active' : ''}`}
              onClick={() => handleMetricChange('downloads')}
            >
              Downloads
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={metricMode === 'failures'}
              className={`ts-stats-pill${metricMode === 'failures' ? ' is-active' : ''}`}
              onClick={() => handleMetricChange('failures')}
            >
              Failed installs
            </button>
          </div>

          {showCategoryTabs && onCategoryChange ? (
            <div className="ts-stats-pills" role="tablist" aria-label="Filter weekly chart by category">
              {(['All', ...CATEGORIES] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={category === item}
                  className={`ts-stats-pill${category === item ? ' is-active' : ''}`}
                  onClick={() => onCategoryChange(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="ts-stats-chart-meta">
        {renderChartLegend(metricMode)}
        {renderChartReadout(metricMode, activeIndex, hasData, downloadPoints, failurePoints)}
      </div>

      {hasData ? (
        <div className="ts-stats-svg-wrap" onMouseLeave={() => setHoveredIndex(null)}>
          <svg
            className="ts-stats-svg"
            viewBox={`0 0 ${CHART_VIEWBOX_WIDTH} ${CHART_HEIGHT}`}
            role="img"
            aria-label={
              metricMode === 'downloads'
                ? `Stacked weekly bar chart of completed downloads${category !== 'All' ? ` for ${category}` : ''}`
                : `Stacked weekly bar chart of failed installs${category !== 'All' ? ` for ${category}` : ''}`
            }
          >
            {gridSteps.map((ratio) => {
              const y = CHART_PLOT_TOP + plotHeight * (1 - ratio)
              const value = Math.round(scaleMax * ratio)
              return (
                <g key={ratio}>
                  <line
                    x1={CHART_PLOT_LEFT}
                    x2={CHART_VIEWBOX_WIDTH - CHART_PLOT_RIGHT}
                    y1={y}
                    y2={y}
                    className="ts-stats-gridline"
                  />
                  <text x={CHART_PLOT_LEFT - 8} y={y + 3.5} textAnchor="end" className="ts-stats-axis">
                    {formatCompactAxis(value)}
                  </text>
                </g>
              )
            })}

            {dataset.weeks.map((week, index) => {
              const slotX = CHART_PLOT_LEFT + index * slotWidth
              const barX = slotX + (slotWidth - barWidth) / 2
              const isSelected = activeIndex === index
              const segments =
                metricMode === 'downloads'
                  ? buildDownloadSegments(downloadPoints[index], scaleMax, plotHeight, CHART_PLOT_TOP)
                  : buildFailureSegments(failurePoints[index], scaleMax, plotHeight, CHART_PLOT_TOP)
              const showLabel = index % 2 === 1 || index === 0 || index === weekCount - 1
              const ariaLabel =
                metricMode === 'downloads'
                  ? `Week of ${formatShortWeek(week)}: ${downloadPoints[index].install} installs, ${downloadPoints[index].update} updates, ${downloadPoints[index].unknown} direct`
                  : `Week of ${formatShortWeek(week)}: ${failurePoints[index].total} failed installs`

              return (
                <g
                  key={week}
                  className={`ts-stats-bar-group${isSelected ? ' is-active' : ''}`}
                  tabIndex={0}
                  role="button"
                  aria-label={ariaLabel}
                  onMouseEnter={() => setHoveredIndex(index)}
                  onFocus={() => setHoveredIndex(index)}
                  onBlur={() => setHoveredIndex(null)}
                >
                  <rect
                    x={slotX + 2}
                    y={CHART_PLOT_TOP}
                    width={Math.max(slotWidth - 4, 4)}
                    height={plotHeight}
                    rx={8}
                    className="ts-stats-bar-hit"
                  />
                  {segments.map((seg) => (
                    <rect
                      key={seg.kind}
                      x={barX}
                      y={seg.y}
                      width={barWidth}
                      height={seg.height}
                      rx={seg.isTop ? 5 : 0}
                      className={`ts-stats-seg ts-stats-seg--${seg.kind}`}
                    />
                  ))}
                  {showLabel ? (
                    <text
                      x={barX + barWidth / 2}
                      y={CHART_HEIGHT - 8}
                      textAnchor="middle"
                      className={`ts-stats-axis${isSelected ? ' is-active' : ''}`}
                    >
                      {formatShortWeek(week)}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </svg>
        </div>
      ) : (
        <div className="ts-stats-empty-chart">
          <p>
            {metricMode === 'downloads'
              ? `No weekly download buckets have reached the privacy threshold (5+) yet${category !== 'All' ? ` in ${category}` : ''}.`
              : `No weekly failure buckets have reached the privacy threshold (5+) yet${category !== 'All' ? ` in ${category}` : ''}.`}
          </p>
        </div>
      )}
    </section>
  )
}

/** Compact per-app 12-week stacked bar chart rendered inside an expanded table row. */
export function AppWeeklySparkChart({ dataset, packageName, appName }: AppWeeklySparkChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const points = aggregateWeeklySeries(dataset, { packageName })
  const maxTotal = Math.max(...points.map((point) => point.total), 0)
  const scaleMax = niceCeiling(maxTotal)
  const hasData = maxTotal > 0

  const activeIndex = hoveredIndex ?? (hasData ? findLastNonZeroIndex(points) : null)
  const activePoint = activeIndex !== null ? points[activeIndex] : null

  const padX = 6
  const padTop = 8
  const padBottom = 18
  const plotWidth = SPARK_VIEWBOX_WIDTH - padX * 2
  const plotHeight = SPARK_HEIGHT - padTop - padBottom
  const slotWidth = plotWidth / Math.max(points.length, 1)
  const barWidth = Math.min(18, slotWidth * 0.6)

  return (
    <div className="ts-stats-spark">
      <div className="ts-stats-spark__head">
        <span className="ts-stats-spark__title">Weekly history (12 UTC weeks)</span>
        {activePoint && hasData ? (
          <span className="ts-stats-spark__readout">
            {formatShortWeek(activePoint.weekStartUtcDay)}: <b>{activePoint.install.toLocaleString('en-US')}</b> ins ·{' '}
            <b>{activePoint.update.toLocaleString('en-US')}</b> upd
            {activePoint.unknown > 0 ? ` · ${activePoint.unknown} direct` : ''}
          </span>
        ) : (
          <span className="ts-stats-spark__readout muted">Below &lt;5 privacy threshold</span>
        )}
      </div>

      {hasData ? (
        <svg
          className="ts-stats-spark__svg"
          viewBox={`0 0 ${SPARK_VIEWBOX_WIDTH} ${SPARK_HEIGHT}`}
          role="img"
          aria-label={`Weekly downloads for ${appName}`}
          onMouseLeave={() => setHoveredIndex(null)}
        >
          <line
            x1={padX}
            x2={SPARK_VIEWBOX_WIDTH - padX}
            y1={padTop + plotHeight}
            y2={padTop + plotHeight}
            className="ts-stats-gridline"
          />
          {points.map((point, index) => {
            const slotX = padX + index * slotWidth
            const barX = slotX + (slotWidth - barWidth) / 2
            const isSelected = activeIndex === index
            const segments = buildDownloadSegments(point, scaleMax, plotHeight, padTop)

            return (
              <g
                key={point.weekStartUtcDay}
                className={`ts-stats-bar-group${isSelected ? ' is-active' : ''}`}
                onMouseEnter={() => setHoveredIndex(index)}
              >
                <rect x={slotX} y={padTop} width={slotWidth} height={plotHeight} rx={4} className="ts-stats-bar-hit" />
                {segments.map((seg) => (
                  <rect
                    key={seg.kind}
                    x={barX}
                    y={seg.y}
                    width={barWidth}
                    height={seg.height}
                    rx={seg.isTop ? 3 : 0}
                    className={`ts-stats-seg ts-stats-seg--${seg.kind}`}
                  />
                ))}
                {index === 0 || index === points.length - 1 ? (
                  <text
                    x={index === 0 ? barX : barX + barWidth}
                    y={SPARK_HEIGHT - 4}
                    textAnchor={index === 0 ? 'start' : 'end'}
                    className="ts-stats-axis"
                  >
                    {formatShortWeek(point.weekStartUtcDay)}
                  </text>
                ) : null}
              </g>
            )
          })}
        </svg>
      ) : (
        <div className="ts-stats-spark__empty">
          All weekly counts for {appName} are currently 0 or suppressed (&lt;5) for privacy.
        </div>
      )}
    </div>
  )
}

/** Proportional Installs vs Updates split bar inside the Last 7 Days KPI card. */
export function IntentSplitBar({ installs, updates }: IntentSplitBarProps) {
  const total = installs + updates
  const installPct = total > 0 ? Math.round((installs / total) * 100) : 0
  const updatePct = total > 0 ? 100 - installPct : 0

  return (
    <div className="ts-stats-split">
      <div className="ts-stats-split__track" aria-hidden="true">
        {total > 0 ? (
          <>
            <span className="ts-stats-split__install" style={{ width: `${installPct}%` }} />
            <span className="ts-stats-split__update" style={{ width: `${updatePct}%` }} />
          </>
        ) : null}
      </div>
      <div className="ts-stats-split__labels">
        <span>
          <span className="ts-stats-dot ts-stats-dot--install" aria-hidden="true" />
          {installs.toLocaleString('en-US')} installs{total > 0 ? ` (${installPct}%)` : ''}
        </span>
        <span>
          <span className="ts-stats-dot ts-stats-dot--update" aria-hidden="true" />
          {updates.toLocaleString('en-US')} updates{total > 0 ? ` (${updatePct}%)` : ''}
        </span>
      </div>
    </div>
  )
}

function renderChartLegend(mode: ChartMetricMode) {
  switch (mode) {
    case 'downloads':
      return (
        <div className="ts-stats-legend" aria-label="Download chart series legend">
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--install" aria-hidden="true" />
            Installs
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--update" aria-hidden="true" />
            Updates
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--unknown" aria-hidden="true" />
            Direct / unknown
          </span>
        </div>
      )
    case 'failures':
      return (
        <div className="ts-stats-legend" aria-label="Failure chart series legend">
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-source" aria-hidden="true" />
            Source / conflict
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-user" aria-hidden="true" />
            User / device
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-compat" aria-hidden="true" />
            Compat / download
          </span>
          <span className="ts-stats-legend__item">
            <span className="ts-stats-dot ts-stats-dot--fail-installer" aria-hidden="true" />
            Android installer
          </span>
        </div>
      )
    default: {
      const never: never = mode
      return never
    }
  }
}

function renderChartReadout(
  mode: ChartMetricMode,
  activeIndex: number | null,
  hasData: boolean,
  downloadPoints: readonly WeeklyAggregatePoint[],
  failurePoints: readonly WeeklyFailureAggregatePoint[],
) {
  switch (mode) {
    case 'downloads': {
      const point = activeIndex !== null ? downloadPoints[activeIndex] : null
      if (!point || !hasData) {
        return (
          <div className="ts-stats-readout ts-stats-readout__muted">
            No unsuppressed completions recorded yet
          </div>
        )
      }
      return (
        <div className="ts-stats-readout" aria-live="polite">
          <strong>Week of {formatShortWeek(point.weekStartUtcDay)}</strong>
          <span className="ts-stats-readout__sep">·</span>
          <span>{point.install.toLocaleString('en-US')} installs</span>
          <span className="ts-stats-readout__sep">·</span>
          <span>{point.update.toLocaleString('en-US')} updates</span>
          {point.unknown > 0 ? (
            <>
              <span className="ts-stats-readout__sep">·</span>
              <span>{point.unknown.toLocaleString('en-US')} direct</span>
            </>
          ) : null}
          {point.suppressedBuckets > 0 ? (
            <span className="ts-stats-readout__muted">
              ({point.suppressedBuckets} &lt;5 bucket{point.suppressedBuckets === 1 ? '' : 's'} omitted)
            </span>
          ) : null}
        </div>
      )
    }
    case 'failures': {
      const point = activeIndex !== null ? failurePoints[activeIndex] : null
      if (!point || !hasData) {
        return (
          <div className="ts-stats-readout ts-stats-readout__muted">
            No unsuppressed install failures recorded yet
          </div>
        )
      }
      return (
        <div className="ts-stats-readout" aria-live="polite">
          <strong>Week of {formatShortWeek(point.weekStartUtcDay)}</strong>
          <span className="ts-stats-readout__sep">·</span>
          <span>{point.total.toLocaleString('en-US')} failed</span>
          {point.topReason ? (
            <>
              <span className="ts-stats-readout__sep">·</span>
              <span>top: {formatFailureReasonLabel(point.topReason)}</span>
            </>
          ) : null}
          {point.suppressedBuckets > 0 ? (
            <span className="ts-stats-readout__muted">
              ({point.suppressedBuckets} &lt;5 bucket{point.suppressedBuckets === 1 ? '' : 's'} omitted)
            </span>
          ) : null}
        </div>
      )
    }
    default: {
      const never: never = mode
      return never
    }
  }
}

function buildDownloadSegments(
  point: WeeklyAggregatePoint,
  scaleMax: number,
  plotHeight: number,
  plotTop: number,
): BarSegment[] {
  return buildStackedSegments(
    [
      { kind: 'install', value: point.install },
      { kind: 'update', value: point.update },
      { kind: 'unknown', value: point.unknown },
    ],
    point.total,
    scaleMax,
    plotHeight,
    plotTop,
  )
}

function buildFailureSegments(
  point: WeeklyFailureAggregatePoint,
  scaleMax: number,
  plotHeight: number,
  plotTop: number,
): BarSegment[] {
  return buildStackedSegments(
    [
      { kind: 'fail-source', value: point.source },
      { kind: 'fail-user', value: point.user },
      { kind: 'fail-compat', value: point.compat },
      { kind: 'fail-installer', value: point.installer },
    ],
    point.total,
    scaleMax,
    plotHeight,
    plotTop,
  )
}

function buildStackedSegments(
  candidates: readonly { kind: SegmentKind; value: number }[],
  total: number,
  scaleMax: number,
  plotHeight: number,
  plotTop: number,
): BarSegment[] {
  if (scaleMax <= 0 || total <= 0) {
    return []
  }

  const ordered = candidates.filter((item) => item.value > 0)
  const segments: BarSegment[] = []
  let currentBottom = plotTop + plotHeight

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]
    const rawHeight = (item.value / scaleMax) * plotHeight
    const height = Math.max(rawHeight, item.value > 0 ? 1.5 : 0)
    const y = Math.max(plotTop, currentBottom - height)
    const actualHeight = Math.max(0, currentBottom - y)
    segments.push({
      kind: item.kind,
      y,
      height: actualHeight,
      isTop: i === ordered.length - 1,
    })
    currentBottom = y
  }

  return segments
}

function niceCeiling(value: number): number {
  if (value <= 0) return 10
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)))
  const normalized = value / magnitude
  if (normalized <= 1.2) return 1.2 * magnitude
  if (normalized <= 1.5) return 1.5 * magnitude
  if (normalized <= 2) return 2 * magnitude
  if (normalized <= 2.5) return 2.5 * magnitude
  if (normalized <= 3) return 3 * magnitude
  if (normalized <= 4) return 4 * magnitude
  if (normalized <= 5) return 5 * magnitude
  if (normalized <= 6) return 6 * magnitude
  if (normalized <= 8) return 8 * magnitude
  return 10 * magnitude
}

function formatCompactAxis(value: number): string {
  if (value === 0) return '0'
  if (value >= 1000) {
    const k = value / 1000
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`
  }
  return String(value)
}

function findLastNonZeroIndex(points: readonly WeeklyAggregatePoint[]): number {
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].total > 0) return i
  }
  return Math.max(0, points.length - 1)
}
