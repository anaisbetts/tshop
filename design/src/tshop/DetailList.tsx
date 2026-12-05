import { useEffect, useRef, type ReactNode } from 'react'

import type { Entry } from './catalog.ts'
import { DetailTile } from './DetailTile.tsx'
import type { Focus, Frame } from './nav.ts'
import type { TileContext } from './Tile.tsx'

/**
 * Explorer "Details" grouped view: full-width frosted category panels stacked
 * vertically, with a 2-column grid of detail tiles on landscape panels and a
 * 1-column list on square panels.
 */
export function DetailList({
  frames,
  focus,
  context,
  onFocus,
  onOpen,
  empty,
}: {
  frames: Frame[]
  focus: Focus
  context: TileContext
  onFocus: (focus: Focus) => void
  onOpen?: (entry: Entry) => void
  empty?: ReactNode
}) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!focus) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-entry-id="${focus}"]`)
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
  }, [focus])

  return (
    <div className="ts-detail-list" ref={listRef}>
      {frames.length === 0 && empty ? <EmptyDetailFrame>{empty}</EmptyDetailFrame> : null}
      {frames.map((frame) => (
        <section className="ts-frame ts-frame--vertical" key={frame.id}>
          <div className="ts-frame__head">
            <h2 className="ts-frame__label">{frame.label}</h2>
            <span className="ts-frame__count">{frame.entries.length}</span>
          </div>
          <div className="ts-detail-grid">
            {frame.entries.map((entry) => (
              <DetailTile
                key={entry.id}
                entry={entry}
                context={context}
                focused={focus === entry.id}
                onFocus={() => onFocus(entry.id)}
                onOpen={() => onOpen?.(entry)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function EmptyDetailFrame({ children }: { children: ReactNode }) {
  return (
    <section className="ts-frame ts-frame--empty ts-frame--empty-vertical">
      <div className="ts-detail-grid" aria-hidden="true">
        {Array.from({ length: 8 }, (_, n) => (
          <span className="ts-ghost ts-ghost--detail" key={n} />
        ))}
      </div>
      <div className="ts-empty">{children}</div>
    </section>
  )
}
