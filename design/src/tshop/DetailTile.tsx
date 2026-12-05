import type { CSSProperties } from 'react'

import type { Entry } from './catalog.ts'
import { TileMark, type TileContext } from './Tile.tsx'

type BadgeTone = 'muted' | 'plain' | 'good' | 'accent' | 'bad'

/**
 * Explorer-style detail tile: glossy square icon on the left, title + status
 * and two-line description stacked on the right.
 */
export function DetailTile({
  entry,
  focused,
  context = 'browse',
  onFocus,
  onOpen,
}: {
  entry: Entry
  focused?: boolean
  context?: TileContext
  onFocus?: () => void
  onOpen?: () => void
}) {
  const dim = Boolean(entry.unmet?.length) || (context === 'library' && entry.status === 'other-source')
  const busy = entry.status === 'downloading' || entry.status === 'confirm'
  const className = [
    'ts-detail-tile',
    focused && 'is-focused',
    dim && 'is-dim',
    busy && 'is-busy',
  ]
    .filter(Boolean)
    .join(' ')
  const iconStyle = { '--ts-tile-bg': entry.backdrop, '--ts-tile-scale': entry.scale } as CSSProperties
  const badge = badgeFor(entry, context)

  return (
    <button
      type="button"
      className={className}
      data-entry-id={entry.id}
      aria-label={entry.name}
      aria-current={focused || undefined}
      tabIndex={-1}
      onMouseEnter={onFocus}
      onClick={() => {
        onFocus?.()
        onOpen?.()
      }}
    >
      <span className="ts-tile ts-detail-tile__icon" style={iconStyle} aria-hidden="true">
        <span className="ts-tile__clip">
          <img className="ts-tile__art" src={entry.icon} alt="" draggable={false} />
        </span>
        <TileMark entry={entry} context={context} />
      </span>
      <span className="ts-detail-tile__body">
        <span className="ts-detail-tile__head">
          <span className="ts-detail-tile__name">{entry.name}</span>
          {badge ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
        </span>
        <span className="ts-detail-tile__desc">{summaryLine(entry)}</span>
      </span>
    </button>
  )
}

function Badge({ tone, children }: { tone: BadgeTone; children: string }) {
  if (tone === 'muted') {
    return <span className="ts-detail-tile__meta">{children}</span>
  }
  const mod = tone === 'plain' ? '' : ` ts-chip--${tone}`
  return <span className={`ts-chip ts-detail-tile__chip${mod}`}>{children}</span>
}

function badgeFor(entry: Entry, context: TileContext): { tone: BadgeTone; label: string } | null {
  if (entry.unmet?.length) {
    return { tone: 'bad', label: `Needs ${entry.unmet.join(', ')}` }
  }
  if (entry.landingPage) {
    return { tone: 'plain', label: 'Publisher' }
  }
  switch (entry.status) {
    case 'available':
      return { tone: 'muted', label: entry.size }
    case 'installed':
      return context === 'library' ? { tone: 'muted', label: `v${entry.version}` } : { tone: 'good', label: 'Installed' }
    case 'update':
      return {
        tone: 'accent',
        label: entry.installedVersion ? `${entry.installedVersion} → ${entry.version}` : 'Update',
      }
    case 'downloading':
      return { tone: 'accent', label: `${Math.round((entry.progress ?? 0) * 100)}%` }
    case 'confirm':
      return { tone: 'good', label: 'Confirm install' }
    case 'failed':
      return { tone: 'bad', label: 'Failed' }
    case 'other-source':
      return { tone: 'plain', label: 'Other source' }
    default: {
      const never: never = entry.status
      return never
    }
  }
}

function summaryLine(entry: Entry): string {
  if (entry.status === 'failed' && entry.failure) return entry.failure
  return entry.summary
}
