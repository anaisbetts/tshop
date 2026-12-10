import { Fragment, useState } from 'react'

import { CATEGORIES } from './catalog.ts'
import type { Mode } from './Chrome.tsx'
import {
  AppWeeklySparkChart,
  IntentSplitBar,
  WeeklyActivityChart,
  type CategoryFilter,
  type ChartMetricMode,
} from './StatsCharts.tsx'
import {
  formatFailureReasonLabel,
  formatStatCount,
  isSuppressed,
  numericOrZero,
  STATS_SAMPLE,
  type StatsAppRow,
  type StatsDataset,
} from './statsData.ts'
import {
  AppFailuresTable,
  InstallFailuresCard,
  type FailureBreakdownTab,
} from './StatsFailures.tsx'
import {
  MiniTile,
  RawDatasetExplorer,
  type RawExplorerTab,
} from './StatsTransparency.tsx'

export { MiniTile }

export type StatsViewport = 'desktop' | 'mobile'

export interface StatsProps {
  mode?: Mode
  dataset?: StatsDataset
  viewport?: StatsViewport
  initialCategory?: CategoryFilter
  initialChartMode?: ChartMetricMode
  initialExpandedId?: string | null
  initialFailureTab?: FailureBreakdownTab
  initialRawTab?: RawExplorerTab
}

export interface PopularityTableProps {
  dataset: StatsDataset
  category: CategoryFilter
  onCategoryChange: (next: CategoryFilter) => void
  expandedId: string | null
  onToggleExpand: (id: string) => void
}

/**
 * First-party public stats web page (not an in-app screen).
 * Shows the entire dataset collected by tShop - completed APK downloads and anonymized install failures.
 */
export function Stats({
  mode = 'day',
  dataset = STATS_SAMPLE,
  viewport = 'desktop',
  initialCategory = 'All',
  initialChartMode = 'downloads',
  initialExpandedId = null,
  initialFailureTab = 'reasons',
  initialRawTab = 'weekly',
}: StatsProps) {
  const [category, setCategory] = useState<CategoryFilter>(initialCategory)
  const [expandedId, setExpandedId] = useState<string | null>(initialExpandedId)

  const failureRatePct =
    dataset.totals.last7Days > 0
      ? ((dataset.totals.failuresLast7Days / dataset.totals.last7Days) * 100).toFixed(1)
      : null
  const topFailureReason = dataset.failuresByReason[0]
    ? formatFailureReasonLabel(dataset.failuresByReason[0].reason)
    : null

  function handleToggleExpand(id: string) {
    setExpandedId((current) => (current === id ? null : id))
  }

  return (
    <div
      className={`ts-root ts-web${viewport === 'mobile' ? ' ts-web--mobile' : ''}`}
      data-mode={mode}
    >
      <div className="ts-web__inner">
        <header className="ts-web__head">
          <span className="ts-logo ts-logo--big" aria-hidden="true">
            t
          </span>
          <div className="ts-web__head-copy">
            <h1 className="ts-web__title">tShop public stats</h1>
            <p className="ts-row__desc">
              Completed APK downloads and anonymized install failures from tShop. This page is the entire dataset -
              there is no private operator view.
            </p>
          </div>
        </header>

        <section className="ts-web__totals" aria-label="Headline totals">
          <div className="ts-card ts-web__total">
            <h3>Last 7 days</h3>
            <p className="ts-web__total-num">{dataset.totals.last7Days.toLocaleString('en-US')}</p>
            <IntentSplitBar
              installs={dataset.totals.last7DaysInstalls}
              updates={dataset.totals.last7DaysUpdates}
            />
            {dataset.totals.suppressedAppCells > 0 ? (
              <p className="ts-web__total-note">
                Excludes &lt;5 suppressed cells so they can’t be recovered by subtraction.
              </p>
            ) : null}
          </div>

          <div className="ts-card ts-web__total">
            <h3>All time</h3>
            <p className="ts-web__total-num">{dataset.totals.allTime.toLocaleString('en-US')}</p>
            <p className="ts-web__total-note">
              Since {dataset.sinceDate} · installs, updates &amp; direct fetches combined.
            </p>
          </div>

          <a className="ts-card ts-web__total ts-web__total--link ts-web__total--failures" href="#stats-failed-installs">
            <h3>Failed installs · 7d</h3>
            <p className="ts-web__total-num ts-web__total-num--warn">
              {dataset.totals.failuresLast7Days.toLocaleString('en-US')}
            </p>
            <p className="ts-web__total-note">
              All time: {dataset.totals.failuresAllTime.toLocaleString('en-US')}
              {failureRatePct !== null ? ` · ${failureRatePct}% of 7d downloads` : ''}
            </p>
            <p className="ts-web__total-note">
              {topFailureReason ? `Top: ${topFailureReason} → inspect` : 'No failures reported yet → inspect'}
            </p>
          </a>

          <div className="ts-card ts-web__total">
            <h3>Counted apps</h3>
            <p className="ts-web__total-num">{dataset.totals.apps.toLocaleString('en-US')}</p>
            <p className="ts-web__total-note">
              Rehosted in tShop
              {dataset.notCounted.length > 0
                ? ` · ${dataset.notCounted.length} publisher-only excluded`
                : ''}
            </p>
          </div>
        </section>

        <WeeklyActivityChart
          dataset={dataset}
          category={category}
          onCategoryChange={setCategory}
          initialMetricMode={initialChartMode}
        />

        <PopularityTable
          dataset={dataset}
          category={category}
          onCategoryChange={setCategory}
          expandedId={expandedId}
          onToggleExpand={handleToggleExpand}
        />

        <InstallFailuresCard
          dataset={dataset}
          initialTab={initialFailureTab}
          id="stats-failed-installs"
        />

        <RawDatasetExplorer
          dataset={dataset}
          initialTab={initialRawTab}
          id="stats-raw-dataset"
        />
      </div>
    </div>
  )
}

/** Main ranked table of rehosted apps in exact catalog.entries order, with expandable per-app transparency panels. */
export function PopularityTable({
  dataset,
  category,
  onCategoryChange,
  expandedId,
  onToggleExpand,
}: PopularityTableProps) {
  const visibleRows =
    category === 'All' ? dataset.rows : dataset.rows.filter((row) => row.category === category)
  const peakInstalls = Math.max(...dataset.rows.map((row) => numericOrZero(row.installs7d)), 0)

  return (
    <section className="ts-card ts-web__table" aria-label="Popularity order, as shipped in the catalog">
      <div className="ts-stats-card-head">
        <div>
          <h3>Popularity order, as shipped in the catalog</h3>
          <p className="ts-stats-sub">
            Exact global rank from <code>catalog.entries</code>. Select any app to inspect its versions, APK variants,
            weekly history, and install failures.
          </p>
        </div>
        <div className="ts-stats-pills" role="tablist" aria-label="Filter popularity table by category">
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
      </div>

      <div className="ts-web__table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">App</th>
              <th scope="col" className="col-cat">
                Category
              </th>
              <th scope="col" className="num">
                Installs · 7d
              </th>
              <th scope="col" className="num">
                Updates · 7d
              </th>
              <th scope="col" className="num col-fail">
                Failed · 7d
              </th>
              <th scope="col" className="num">
                All time
              </th>
              <th scope="col" className="col-toggle">
                <span className="ts-sr-only">Inspect</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="muted">
                  No rehosted apps in this category yet.
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => {
                const isExpanded = expandedId === row.id
                const shownInstalls = numericOrZero(row.installs7d)
                const barWidthPct = peakInstalls > 0 ? (shownInstalls / peakInstalls) * 100 : 0
                const currentVariantCount = row.variants.filter((variant) => variant.current).length
                const hasFailures = row.failures7d !== 0
                const detailPanelId = `stats-detail-${row.id}`

                return (
                  <Fragment key={row.id}>
                    <tr className={`ts-web__row${isExpanded ? ' is-expanded' : ''}`}>
                      <td className="rank">{row.rank}</td>
                      <td>
                        <button
                          type="button"
                          className="ts-web__app-btn"
                          aria-expanded={isExpanded}
                          aria-controls={detailPanelId}
                          onClick={() => onToggleExpand(row.id)}
                        >
                          <MiniTile entry={row.entry} />
                          <span className="ts-web__app-meta">
                            <span className="ts-web__app-name">
                              {row.name}
                              {!row.isWarm ? (
                                <span
                                  className="ts-stats-badge ts-stats-badge--seeded"
                                  title="Under 14 days old or fewer than 25 cumulative installs - positioned by curator seed rank"
                                >
                                  Seeded
                                </span>
                              ) : null}
                              {currentVariantCount > 1 ? (
                                <span className="ts-stats-badge">{currentVariantCount} APKs</span>
                              ) : null}
                            </span>
                            <span className="ts-web__app-cat-inline">{row.category}</span>
                          </span>
                        </button>
                      </td>
                      <td className="muted col-cat">{row.category}</td>
                      <td className={`num${isSuppressed(row.installs7d) ? ' is-suppressed' : ''}`}>
                        <span
                          className={`ts-web__bar${isSuppressed(row.installs7d) ? ' is-suppressed' : ''}`}
                          aria-hidden="true"
                        >
                          <span style={{ width: `${barWidthPct.toFixed(2)}%` }} />
                        </span>
                        {formatStatCount(row.installs7d)}
                      </td>
                      <td className={`num muted${isSuppressed(row.updates7d) ? ' is-suppressed' : ''}`}>
                        {formatStatCount(row.updates7d)}
                      </td>
                      <td
                        className={`num col-fail${
                          isSuppressed(row.failures7d)
                            ? ' is-suppressed'
                            : hasFailures
                              ? ' is-warn'
                              : ' muted'
                        }`}
                      >
                        {formatStatCount(row.failures7d)}
                      </td>
                      <td className={`num${isSuppressed(row.allTime) ? ' is-suppressed' : ''}`}>
                        {formatStatCount(row.allTime)}
                      </td>
                      <td className="col-toggle">
                        <button
                          type="button"
                          className={`ts-web__chevron${isExpanded ? ' is-open' : ''}`}
                          aria-expanded={isExpanded}
                          aria-controls={detailPanelId}
                          aria-label={`${isExpanded ? 'Collapse' : 'Inspect'} ${row.name} details`}
                          onClick={() => onToggleExpand(row.id)}
                        >
                          <ChevronIcon />
                        </button>
                      </td>
                    </tr>
                    {isExpanded ? (
                      <tr className="ts-web__detail-row" id={detailPanelId}>
                        <td colSpan={8}>
                          <AppRowDetail dataset={dataset} row={row} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function AppRowDetail({ dataset, row }: { dataset: StatsDataset; row: StatsAppRow }) {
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
                : `Seeded · new app (<14d or <25 installs)`}
            </dd>
          </div>
          <div>
            <dt>7d weighted demand</dt>
            <dd className="mono">
              {row.weightedDemand7d === null
                ? 'Suppressed (<5)'
                : `${row.weightedDemand7d.toLocaleString('en-US')} (ins + 0.25×upd)`}
            </dd>
          </div>
          <div>
            <dt>Failed installs · 7d / all</dt>
            <dd className="mono">
              {formatStatCount(row.failures7d)} / {formatStatCount(row.failuresAllTime)}
            </dd>
          </div>
        </dl>

        <AppWeeklySparkChart
          dataset={dataset}
          packageName={row.packageName}
          appName={row.name}
        />
      </div>

      <div className="ts-stats-drawer__variants">
        <p className="ts-stats-drawer__label">
          Versions &amp; APK variants (last 12 UTC weeks · joined from <code>completions.sha256</code>)
        </p>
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
                    ) : null}{' '}
                    <span className={`ts-stats-badge${variant.current ? ' ts-stats-badge--current' : ''}`}>
                      {variant.current ? 'Current' : 'Superseded'}
                    </span>
                  </td>
                  <td>
                    {variant.label ? <strong>{variant.label} · </strong> : null}
                    <span className="muted">
                      {variant.abis.join(', ')} · {variant.sizeLabel}
                    </span>
                  </td>
                  <td className="mono muted" title={variant.sha256}>
                    {variant.sha256.slice(0, 10)}…
                  </td>
                  <td className={`num${isSuppressed(variant.installs) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(variant.installs)}
                  </td>
                  <td className={`num muted${isSuppressed(variant.updates) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(variant.updates)}
                  </td>
                  <td className={`num muted${isSuppressed(variant.unknown) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(variant.unknown)}
                  </td>
                  <td className={`num${isSuppressed(variant.total) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(variant.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <AppFailuresTable dataset={dataset} packageName={row.packageName} />
    </div>
  )
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path
        d="M4.5 6.25 8 9.75l3.5-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
