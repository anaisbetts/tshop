import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import { CATALOG, CATEGORIES, DETAIL_ART, libraryCount, type Entry } from './catalog.ts'
import { Legend, Pad, Screen, TopBar, type Canvas, type Mode } from './Chrome.tsx'
import { DetailList } from './DetailList.tsx'
import { InfoStrip } from './Info.tsx'
import { keyDir, useGridGroupFocus, useShelfFocus, type Focus, type Frame } from './nav.ts'
import { Shelf } from './Shelf.tsx'

/** Committed queries the sketch cycles through; real search opens the IME. */
const SAMPLE_QUERY = 'dungeon'

export type BrowseView = 'grid' | 'details'

export type BrowseProps = {
  canvas?: Canvas
  mode?: Mode
  online?: boolean
  query?: string
  view?: BrowseView
  initialFocus?: string
  onOpen?: (entry: Entry) => void
  onSwitch?: (step: number) => void
  onQuery?: (query: string | undefined) => void
  onViewChange?: (next: BrowseView) => void
}

export function Browse({
  canvas = 'thor',
  mode = 'day',
  online = true,
  query,
  view = 'grid',
  initialFocus,
  onOpen,
  onSwitch,
  onQuery,
  onViewChange,
}: BrowseProps) {
  const [prevPropView, setPrevPropView] = useState<BrowseView>(view)
  const [localView, setLocalView] = useState<BrowseView | null>(null)
  if (prevPropView !== view) {
    setPrevPropView(view)
    setLocalView(null)
  }
  const activeView = onViewChange ? view : (localView ?? view)

  const frames = useMemo(() => browseFrames(query), [query])
  const shelfRows = canvas === 'square' ? 4 : 3
  const detailCols = canvas === 'square' ? 1 : 2
  const shelf = useShelfFocus(frames, shelfRows, initialFocus)
  const grid = useGridGroupFocus(frames, detailCols, initialFocus)
  const nav = activeView === 'details' ? grid : shelf

  const rootRef = useRef<HTMLDivElement>(null)
  const focused = entryFor(nav.focus)
  const active = CATALOG.filter((entry) => entry.status === 'downloading' || entry.status === 'confirm')

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  function toggleView() {
    const next = nextBrowseView(activeView)
    const current = nav.focus
    if (next === 'details') {
      grid.pick(current)
    } else {
      shelf.pick(current)
    }
    if (onViewChange) {
      onViewChange(next)
    } else {
      setLocalView(next)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const dir = keyDir(event.key)
    if (dir) {
      event.preventDefault()
      nav.move(dir)
      return
    }
    switch (event.key) {
      case 'Enter':
        if (focused) onOpen?.(focused)
        break
      case '[':
        onSwitch?.(-1)
        break
      case ']':
        onSwitch?.(1)
        break
      case 'y':
        onQuery?.(SAMPLE_QUERY)
        break
      case 'x':
        if (query) {
          onQuery?.(undefined)
        } else {
          toggleView()
        }
        break
      case 'v':
        toggleView()
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <Screen canvas={canvas} mode={mode} onKeyDown={onKeyDown} rootRef={rootRef}>
      <TopBar destination="browse" libraryCount={libraryCount()} online={online} query={query} showSearch />
      {activeView === 'grid' ? (
        <InfoStrip
          entry={focused}
          context="browse"
          fallbackTitle={query ? `No apps match “${query}”` : 'Browse'}
          fallbackSummary="Try a shorter word, or clear the search."
        />
      ) : null}
      {renderContent(activeView, {
        frames,
        focus: nav.focus,
        query,
        onFocus: nav.pick,
        onOpen,
      })}
      <Legend
        left={
          frames.length > 0
            ? [
                { button: 'dpad', label: 'Move' },
                { button: 'A', label: 'Open' },
              ]
            : [{ button: 'X', label: 'Clear search' }]
        }
        middle={active.length > 0 ? <DownloadStrip active={active} compact={canvas === 'square'} /> : null}
        right={!query ? [{ button: 'X', label: viewToggleLabel(activeView), onClick: toggleView }] : undefined}
      />
    </Screen>
  )
}

function renderContent(
  view: BrowseView,
  {
    frames,
    focus,
    query,
    onFocus,
    onOpen,
  }: {
    frames: Frame[]
    focus: Focus
    query: string | undefined
    onFocus: (next: Focus) => void
    onOpen?: (entry: Entry) => void
  },
) {
  switch (view) {
    case 'grid':
      return (
        <Shelf
          frames={frames}
          focus={focus}
          context="browse"
          onFocus={onFocus}
          onOpen={onOpen}
          empty={
            <>
              Nothing in the catalog matches.
              <span className="ts-legend__item">
                <Pad button="X" /> Clear search
              </span>
            </>
          }
        />
      )
    case 'details':
      return (
        <DetailList
          frames={frames}
          focus={focus}
          context="browse"
          onFocus={onFocus}
          onOpen={onOpen}
          empty={
            <>
              <span>{query ? `No apps match “${query}”` : 'Nothing in the catalog matches.'}</span>
              <span className="ts-empty__sub">Try a shorter word, or clear the search.</span>
              <span className="ts-legend__item">
                <Pad button="X" /> Clear search
              </span>
            </>
          }
        />
      )
    default: {
      const never: never = view
      return never
    }
  }
}

function nextBrowseView(current: BrowseView): BrowseView {
  switch (current) {
    case 'grid':
      return 'details'
    case 'details':
      return 'grid'
    default: {
      const never: never = current
      return never
    }
  }
}

function viewToggleLabel(view: BrowseView): string {
  switch (view) {
    case 'grid':
      return 'Details'
    case 'details':
      return 'Icons'
    default: {
      const never: never = view
      return never
    }
  }
}

function DownloadStrip({ active, compact }: { active: Entry[]; compact: boolean }) {
  const lead = active.find((entry) => entry.status === 'downloading') ?? active[0]
  const progress = lead.status === 'downloading' ? (lead.progress ?? 0) : 1
  return (
    <span className="ts-downloads">
      {compact ? `${active.length} active` : `${lead.name} ${Math.round(progress * 100)}%`}
      <span className="ts-downloads__bar">
        <span style={{ width: `${Math.round(progress * 100)}%` }} />
      </span>
      <span className="ts-downloads__go">{compact ? 'Library' : `+${active.length - 1} · Library`}</span>
    </span>
  )
}

function browseFrames(query: string | undefined): Frame[] {
  const needle = query?.trim().toLowerCase()
  return CATEGORIES.map((category) => ({
    id: category,
    label: category,
    entries: CATALOG.filter(
      (entry) =>
        entry.category === category &&
        (!needle || searchText(entry).includes(needle)),
    ),
  })).filter((frame) => frame.entries.length > 0)
}

/** Spec: name, summary, or description. */
function searchText(entry: Entry): string {
  return [entry.name, entry.summary, ...(DETAIL_ART[entry.id]?.description ?? [])].join(' ').toLowerCase()
}

function entryFor(focus: Focus): Entry | null {
  return CATALOG.find((entry) => entry.id === focus) ?? null
}
