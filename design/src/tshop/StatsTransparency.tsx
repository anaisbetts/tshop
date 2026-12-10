import { useState, type CSSProperties } from 'react'

import type { Entry } from './catalog.ts'
import {
  classifyFailureReasonFamily,
  formatFailureReasonLabel,
  formatShortWeek,
  formatStatCount,
  isSuppressed,
  type StatsDataset,
} from './statsData.ts'

const RAW_JSON_PREVIEW_LINES = 38
const WEEKLY_LEDGER_LIMIT = 14
const FAILURE_LEDGER_LIMIT = 14

export type RawExplorerTab = 'weekly' | 'failures' | 'json'

export interface RawDatasetExplorerProps {
  dataset: StatsDataset
  initialTab?: RawExplorerTab
  id?: string
}

/** Interactive raw dataset explorer showing the published weekly ledgers (completions & failures) and exact stats.json payload. */
export function RawDatasetExplorer({ dataset, initialTab = 'weekly', id }: RawDatasetExplorerProps) {
  const [tab, setTab] = useState<RawExplorerTab>(initialTab)
  const [copied, setCopied] = useState(false)

  const jsonText = JSON.stringify(dataset.publishedJson, null, 2)
  const jsonLines = jsonText.split('\n')
  const previewJson =
    jsonLines.length > RAW_JSON_PREVIEW_LINES
      ? `${jsonLines.slice(0, RAW_JSON_PREVIEW_LINES).join('\n')}\n  … (${jsonLines.length - RAW_JSON_PREVIEW_LINES} more lines in stats.json)`
      : jsonText

  const packageToName = new Map(dataset.rows.map((row) => [row.packageName, row.name]))
  const visibleWeekly = dataset.weeklySeries.slice(0, WEEKLY_LEDGER_LIMIT)
  const visibleFailures = dataset.failureWeeklySeries.slice(0, FAILURE_LEDGER_LIMIT)

  function handleCopy() {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(jsonText).then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1800)
      })
    }
  }

  function handleDownload() {
    if (typeof window === 'undefined') return
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `tshop-stats-${dataset.generatedAt.slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="ts-card ts-stats-raw" id={id} aria-label="Inspect and download the complete dataset">
      <div className="ts-stats-card-head">
        <div>
          <h3>Inspect the raw published dataset</h3>
          <p className="ts-stats-sub">
            Weekly buckets and <code>&lt;5</code> suppression are the only transforms between D1 and{' '}
            <code>/stats/stats.json</code>. Every number on this page - downloads and failed installs - comes directly
            from this file.
          </p>
        </div>
        <div className="ts-stats-raw__actions">
          <div className="ts-stats-pills" role="tablist" aria-label="Raw dataset view">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'weekly'}
              className={`ts-stats-pill${tab === 'weekly' ? ' is-active' : ''}`}
              onClick={() => setTab('weekly')}
            >
              Completions ({dataset.weeklySeries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'failures'}
              className={`ts-stats-pill${tab === 'failures' ? ' is-active' : ''}`}
              onClick={() => setTab('failures')}
            >
              Failed installs ({dataset.failureWeeklySeries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'json'}
              className={`ts-stats-pill${tab === 'json' ? ' is-active' : ''}`}
              onClick={() => setTab('json')}
            >
              stats.json
            </button>
          </div>
          <button type="button" className="ts-stats-action-btn" onClick={handleDownload}>
            Download JSON
          </button>
        </div>
      </div>

      {renderRawTabContent(tab, {
        visibleWeekly,
        totalWeeklyCount: dataset.weeklySeries.length,
        visibleFailures,
        totalFailureCount: dataset.failureWeeklySeries.length,
        packageToName,
        previewJson,
        copied,
        onCopy: handleCopy,
      })}
    </section>
  )
}

/** Live-composited 30px square tile matching Browse & Admin previews (never pre-baked). */
export function MiniTile({ entry }: { entry: Entry }) {
  return (
    <span
      className="ts-tile ts-web__tile"
      style={{ '--ts-tile-bg': entry.backdrop, '--ts-tile-scale': entry.scale } as CSSProperties}
    >
      <span className="ts-tile__clip">
        <img className="ts-tile__art" src={entry.icon} alt="" />
      </span>
    </span>
  )
}

function renderRawTabContent(
  tab: RawExplorerTab,
  ctx: {
    visibleWeekly: readonly StatsDataset['weeklySeries'][number][]
    totalWeeklyCount: number
    visibleFailures: readonly StatsDataset['failureWeeklySeries'][number][]
    totalFailureCount: number
    packageToName: ReadonlyMap<string, string>
    previewJson: string
    copied: boolean
    onCopy: () => void
  },
) {
  switch (tab) {
    case 'weekly':
      return ctx.visibleWeekly.length === 0 ? (
        <p className="ts-stats-raw__empty">No weekly completion rows have been published yet.</p>
      ) : (
        <div className="ts-stats-raw__table-wrap">
          <table className="ts-stats-subtable">
            <thead>
              <tr>
                <th scope="col">UTC week</th>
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
                  Direct
                </th>
              </tr>
            </thead>
            <tbody>
              {ctx.visibleWeekly.map((row) => (
                <tr key={`${row.weekStartUtcDay}-${row.packageName}-${row.variantSha256}`}>
                  <td className="mono">{formatShortWeek(row.weekStartUtcDay)}</td>
                  <td>{ctx.packageToName.get(row.packageName) ?? row.packageName}</td>
                  <td className="mono">
                    {row.versionName}
                    {row.versionCode !== null ? <span className="muted"> ({row.versionCode})</span> : null}
                  </td>
                  <td className="mono muted">{row.variantSha256.slice(0, 10)}…</td>
                  <td className={`num${isSuppressed(row.install) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(row.install)}
                  </td>
                  <td className={`num muted${isSuppressed(row.update) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(row.update)}
                  </td>
                  <td className={`num muted${isSuppressed(row.unknown) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(row.unknown)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {ctx.totalWeeklyCount > ctx.visibleWeekly.length ? (
            <p className="ts-stats-raw__foot">
              Showing newest {ctx.visibleWeekly.length} of {ctx.totalWeeklyCount} published weekly completion rows.
              Download <code>stats.json</code> for the complete history.
            </p>
          ) : null}
        </div>
      )
    case 'failures':
      return ctx.visibleFailures.length === 0 ? (
        <p className="ts-stats-raw__empty">No weekly install failure rows have been published yet.</p>
      ) : (
        <div className="ts-stats-raw__table-wrap">
          <table className="ts-stats-subtable">
            <thead>
              <tr>
                <th scope="col">UTC week</th>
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
              {ctx.visibleFailures.map((row) => (
                <tr
                  key={`${row.weekStartUtcDay}-${row.packageName}-${row.variantSha256}-${row.intent}-${row.reason}-${row.sdkInt}-${row.buildInfo}`}
                >
                  <td className="mono">{formatShortWeek(row.weekStartUtcDay)}</td>
                  <td>
                    {ctx.packageToName.get(row.packageName) ?? row.packageName}
                    {row.versionName ? <span className="mono muted"> {row.versionName}</span> : null}
                  </td>
                  <td>
                    <span className="ts-stats-reason-inline">
                      <span
                        className={`ts-stats-dot ts-stats-dot--fail-${classifyFailureReasonFamily(row.reason)}`}
                        aria-hidden="true"
                      />
                      {formatFailureReasonLabel(row.reason)}
                    </span>
                  </td>
                  <td className="mono muted">{row.intent}</td>
                  <td className="muted">
                    <span className="ts-stats-os-pill">
                      Android {row.androidRelease || '?'}
                      {row.sdkInt > 0 ? ` · API ${row.sdkInt}` : ''}
                    </span>{' '}
                    <span>{row.buildInfo || '-'}</span>
                  </td>
                  <td className={`num${isSuppressed(row.count) ? ' is-suppressed' : ''}`}>
                    {formatStatCount(row.count)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {ctx.totalFailureCount > ctx.visibleFailures.length ? (
            <p className="ts-stats-raw__foot">
              Showing newest {ctx.visibleFailures.length} of {ctx.totalFailureCount} published weekly failure rows.
              Download <code>stats.json</code> for the complete history.
            </p>
          ) : null}
        </div>
      )
    case 'json':
      return (
        <div className="ts-stats-json">
          <div className="ts-stats-json__bar">
            <span className="mono">/stats/stats.json</span>
            <button type="button" className="ts-stats-action-btn" onClick={ctx.onCopy}>
              {ctx.copied ? 'Copied!' : 'Copy JSON'}
            </button>
          </div>
          <pre className="ts-stats-json__pre">
            <code>{ctx.previewJson}</code>
          </pre>
        </div>
      )
    default: {
      const never: never = tab
      return never
    }
  }
}
