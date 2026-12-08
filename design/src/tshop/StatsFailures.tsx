import { useState } from 'react'

import {
  aggregateFailuresByDeviceBuild,
  classifyFailureReasonFamily,
  formatFailureReasonDescription,
  formatFailureReasonLabel,
  formatStatCount,
  getAppFailures,
  isSuppressed,
  numericOrZero,
  type FailureReasonFamily,
  type StatsDataset,
  type StatsDeviceBuildFailureRow,
  type StatsFailureReasonRow,
} from './statsData.ts'

const FAMILY_LABELS: Record<FailureReasonFamily, string> = {
  source: 'Source / conflict',
  user: 'User / device',
  compat: 'Compat / download',
  installer: 'Android installer',
}

export type FailureBreakdownTab = 'reasons' | 'builds'

export interface InstallFailuresCardProps {
  dataset: StatsDataset
  initialTab?: FailureBreakdownTab
  id?: string
}

export interface AppFailuresTableProps {
  dataset: StatsDataset
  packageName: string
}

/** Public breakdown of anonymized install failures by canonical reason and by coarse Android OS / build info. */
export function InstallFailuresCard({
  dataset,
  initialTab = 'reasons',
  id,
}: InstallFailuresCardProps) {
  const [tab, setTab] = useState<FailureBreakdownTab>(initialTab)
  const buildRows = aggregateFailuresByDeviceBuild(dataset)
  const hasAnyFailures = dataset.failuresByReason.length > 0

  return (
    <section className="ts-card ts-stats-failures" id={id} aria-label="Failed installs">
      <div className="ts-stats-card-head">
        <div>
          <h3>Failed installs · anonymized diagnostics</h3>
          <p className="ts-stats-sub">
            Reported only when an Android install fails — never on successful installs and never in Privacy Mode.
            Classified on-device into 14 fixed reason codes with coarse OS and build info.
          </p>
        </div>

        <div className="ts-stats-pills" role="tablist" aria-label="Failed installs breakdown view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'reasons'}
            className={`ts-stats-pill${tab === 'reasons' ? ' is-active' : ''}`}
            onClick={() => setTab('reasons')}
          >
            By reason ({dataset.failuresByReason.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'builds'}
            className={`ts-stats-pill${tab === 'builds' ? ' is-active' : ''}`}
            onClick={() => setTab('builds')}
          >
            By Android &amp; build ({buildRows.length})
          </button>
        </div>
      </div>

      {hasAnyFailures ? (
        <>
          <div className="ts-stats-failures__summary">
            <span className="ts-chip ts-chip--warn">
              7d failed: {dataset.totals.failuresLast7Days.toLocaleString('en-US')}
            </span>
            <span className="ts-chip">
              All time: {dataset.totals.failuresAllTime.toLocaleString('en-US')}
            </span>
            <span className="ts-chip">
              Top reason: {formatFailureReasonLabel(dataset.failuresByReason[0].reason)}
            </span>
            {dataset.totals.suppressedFailureCells > 0 ? (
              <span className="ts-stats-failures__hint">
                Counts 1–4 display as <code>&lt;5</code> and are excluded from headline totals.
              </span>
            ) : null}
          </div>

          {renderBreakdownTab(tab, dataset.failuresByReason, buildRows)}
        </>
      ) : (
        <div className="ts-stats-empty-chart">
          <p>No install failures have been reported yet. Only failed attempts send an anonymized count.</p>
        </div>
      )}
    </section>
  )
}

/** Compact per-app failure breakdown rendered inside an expanded popularity table drawer. */
export function AppFailuresTable({ dataset, packageName }: AppFailuresTableProps) {
  const rows = getAppFailures(dataset, packageName)
  if (rows.length === 0) {
    return null
  }

  return (
    <div className="ts-stats-drawer__failures">
      <p className="ts-stats-drawer__label">
        Failed installs (last 12 UTC weeks · joined from <code>install_failures</code>)
      </p>
      <div className="ts-stats-drawer__table-wrap">
        <table className="ts-stats-subtable">
          <thead>
            <tr>
              <th scope="col">Failure reason</th>
              <th scope="col">Intent</th>
              <th scope="col">Android &amp; coarse build</th>
              <th scope="col" className="num">
                7 days
              </th>
              <th scope="col" className="num">
                All time
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={`${row.reason}-${row.intent}-${row.androidRelease}-${row.sdkInt}-${row.buildInfo}`}
              >
                <td>
                  <span className="ts-stats-reason-inline">
                    <span
                      className={`ts-stats-dot ts-stats-dot--fail-${classifyFailureReasonFamily(row.reason)}`}
                      aria-hidden="true"
                    />
                    {formatFailureReasonLabel(row.reason)}
                  </span>{' '}
                  <code className="ts-stats-reason-code">{row.reason}</code>
                </td>
                <td className="mono muted">{row.intent}</td>
                <td className="muted">
                  <span className="ts-stats-os-pill">
                    Android {row.androidRelease || '?'}
                    {row.sdkInt > 0 ? ` · API ${row.sdkInt}` : ''}
                  </span>{' '}
                  <span>{row.buildInfo || 'Unspecified build'}</span>
                </td>
                <td className={`num${isSuppressed(row.last7Days) ? ' is-suppressed' : ''}`}>
                  {formatStatCount(row.last7Days)}
                </td>
                <td className={`num muted${isSuppressed(row.allTime) ? ' is-suppressed' : ''}`}>
                  {formatStatCount(row.allTime)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function renderBreakdownTab(
  tab: FailureBreakdownTab,
  reasonRows: readonly StatsFailureReasonRow[],
  buildRows: readonly StatsDeviceBuildFailureRow[],
) {
  switch (tab) {
    case 'reasons': {
      const peak7d = Math.max(...reasonRows.map((item) => numericOrZero(item.last7Days)), 0)
      return (
        <div className="ts-web__table-scroll">
          <table className="ts-stats-fail-table">
            <thead>
              <tr>
                <th scope="col">Reason</th>
                <th scope="col" className="col-family">
                  Group
                </th>
                <th scope="col" className="num">
                  7 days
                </th>
                <th scope="col" className="num">
                  All time
                </th>
              </tr>
            </thead>
            <tbody>
              {reasonRows.map((item) => {
                const family = classifyFailureReasonFamily(item.reason)
                const shown = numericOrZero(item.last7Days)
                const barWidthPct = peak7d > 0 ? (shown / peak7d) * 100 : 0

                return (
                  <tr key={item.reason}>
                    <td>
                      <div className="ts-stats-reason-cell">
                        <span className="ts-stats-reason-title">
                          <span
                            className={`ts-stats-dot ts-stats-dot--fail-${family}`}
                            aria-hidden="true"
                          />
                          <strong>{formatFailureReasonLabel(item.reason)}</strong>
                          <code className="ts-stats-reason-code">{item.reason}</code>
                        </span>
                        <span className="ts-stats-reason-desc">
                          {formatFailureReasonDescription(item.reason)}
                        </span>
                      </div>
                    </td>
                    <td className="muted col-family">{FAMILY_LABELS[family]}</td>
                    <td className={`num${isSuppressed(item.last7Days) ? ' is-suppressed' : ''}`}>
                      <span
                        className={`ts-web__bar ts-web__bar--fail${isSuppressed(item.last7Days) ? ' is-suppressed' : ''}`}
                        aria-hidden="true"
                      >
                        <span
                          className={`ts-web__bar-fill--fail-${family}`}
                          style={{ width: `${barWidthPct.toFixed(2)}%` }}
                        />
                      </span>
                      {formatStatCount(item.last7Days)}
                    </td>
                    <td className={`num muted${isSuppressed(item.allTime) ? ' is-suppressed' : ''}`}>
                      {formatStatCount(item.allTime)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )
    }
    case 'builds': {
      const peak7d = Math.max(...buildRows.map((item) => numericOrZero(item.last7Days)), 0)
      return (
        <>
          <div className="ts-web__table-scroll">
            <table className="ts-stats-fail-table">
              <thead>
                <tr>
                  <th scope="col">Coarse build info</th>
                  <th scope="col">Android OS</th>
                  <th scope="col" className="col-family">
                    Most frequent reason
                  </th>
                  <th scope="col" className="num">
                    7 days
                  </th>
                  <th scope="col" className="num">
                    All time
                  </th>
                </tr>
              </thead>
              <tbody>
                {buildRows.map((item) => {
                  const shown = numericOrZero(item.last7Days)
                  const barWidthPct = peak7d > 0 ? (shown / peak7d) * 100 : 0
                  const family = classifyFailureReasonFamily(item.topReason)

                  return (
                    <tr key={`${item.androidRelease}-${item.sdkInt}-${item.buildInfo}`}>
                      <td>
                        <strong>{item.buildInfo || 'Unspecified build'}</strong>
                      </td>
                      <td>
                        <span className="ts-stats-os-pill">
                          Android {item.androidRelease || '?'}
                          {item.sdkInt > 0 ? ` · API ${item.sdkInt}` : ''}
                        </span>
                      </td>
                      <td className="muted col-family">
                        <span className="ts-stats-reason-inline">
                          <span
                            className={`ts-stats-dot ts-stats-dot--fail-${family}`}
                            aria-hidden="true"
                          />
                          {formatFailureReasonLabel(item.topReason)}
                        </span>
                      </td>
                      <td className={`num${isSuppressed(item.last7Days) ? ' is-suppressed' : ''}`}>
                        <span
                          className={`ts-web__bar ts-web__bar--fail${isSuppressed(item.last7Days) ? ' is-suppressed' : ''}`}
                          aria-hidden="true"
                        >
                          <span
                            className="ts-web__bar-fill--fail-source"
                            style={{ width: `${barWidthPct.toFixed(2)}%` }}
                          />
                        </span>
                        {formatStatCount(item.last7Days)}
                      </td>
                      <td className={`num muted${isSuppressed(item.allTime) ? ' is-suppressed' : ''}`}>
                        {formatStatCount(item.allTime)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="ts-stats-raw__foot">
            Aggregated strictly from <code>failureWeeklySeries</code>. Only OS release, API level, and coarse model/ROM
            build string are sent — never serial numbers, Android IDs, or IP addresses.
          </p>
        </>
      )
    }
    default: {
      const never: never = tab
      return never
    }
  }
}
