import { createContext, useRef, useState, type ReactNode } from 'react'

import type { Entry } from './catalog.ts'

export const DESTINATIONS = ['browse', 'library', 'settings'] as const

export type Destination = (typeof DESTINATIONS)[number]

/** Which glyph set the hints use (from 04: a user setting, labelled on screen). A confirms, B backs out, in both. */
export type PadLayout = 'nintendo' | 'xbox'

export const PadLayoutContext = createContext<PadLayout>('nintendo')

export type Frame = {
  id: string
  label: string
  entries: Entry[]
  /** A square action cell ahead of the tiles (Library's Update All). Navigates like a tile. */
  lead?: { id: string; render: (focused: boolean) => ReactNode }
}

/** Id of the focused cell: an entry id or a frame's lead id. */
export type Focus = string | null

export type Dir = 'left' | 'right' | 'up' | 'down'

type Cursor = { frame: number; col: number; row: number }

export function useShelfFocus(frames: Frame[], rows: number, initial?: Focus) {
  const [focus, setFocus] = useState<Focus>(initial === undefined ? firstCell(frames) : initial)
  const memory = useRef({ row: 0 })

  const visible = focus && cursorOf(frames, focus, rows) ? focus : firstCell(frames)

  function move(dir: Dir) {
    setFocus(moveFocus(frames, visible, dir, rows, memory.current))
  }

  function pick(next: Focus) {
    const cursor = next ? cursorOf(frames, next, rows) : null
    if (cursor) memory.current.row = cursor.row
    setFocus(next)
  }

  return { focus: visible, move, pick }
}

/**
 * Neighbour-graph movement over column-major frames, with row memory: crossing
 * into the next frame keeps the row you were on even if a short column clamped it.
 */
export function moveFocus(frames: Frame[], focus: Focus, dir: Dir, rows: number, memory: { row: number }): Focus {
  if (frames.length === 0) return null
  const cursor = focus ? cursorOf(frames, focus, rows) : null
  if (!cursor) return firstCell(frames)
  const frame = frames[cursor.frame]

  switch (dir) {
    case 'up':
      if (cursor.row === 0) return focus
      memory.row = cursor.row - 1
      return cellAt(frames, { ...cursor, row: cursor.row - 1 }, rows)
    case 'down':
      if (cursor.row + 1 >= rowsInCol(frame, cursor.col, rows)) return focus
      memory.row = cursor.row + 1
      return cellAt(frames, { ...cursor, row: cursor.row + 1 }, rows)
    case 'left':
      if (cursor.col > 0) return cellAt(frames, { ...cursor, col: cursor.col - 1, row: memory.row }, rows)
      if (cursor.frame === 0) return focus
      return cellAt(
        frames,
        { frame: cursor.frame - 1, col: lastCol(frames[cursor.frame - 1], rows), row: memory.row },
        rows,
      )
    case 'right':
      if (cursor.col < lastCol(frame, rows)) return cellAt(frames, { ...cursor, col: cursor.col + 1, row: memory.row }, rows)
      if (cursor.frame === frames.length - 1) return focus
      return cellAt(frames, { frame: cursor.frame + 1, col: 0, row: memory.row }, rows)
    default: {
      const never: never = dir
      return never
    }
  }
}

export function useGridGroupFocus(frames: Frame[], cols: number, initial?: Focus) {
  const [focus, setFocus] = useState<Focus>(initial === undefined ? firstCell(frames) : initial)
  const memory = useRef({ col: 0 })

  const visible = focus && gridCursorOf(frames, focus, cols) ? focus : firstCell(frames)

  function move(dir: Dir) {
    setFocus(moveGridGroupFocus(frames, visible, dir, cols, memory.current))
  }

  function pick(next: Focus) {
    const cursor = next ? gridCursorOf(frames, next, cols) : null
    if (cursor) memory.current.col = cursor.col
    setFocus(next)
  }

  return { focus: visible, move, pick }
}

/**
 * Neighbour-graph movement over vertically stacked row-major category groups,
 * with column memory: crossing into the next group keeps your column even if
 * a ragged final row clamped it.
 */
export function moveGridGroupFocus(
  frames: Frame[],
  focus: Focus,
  dir: Dir,
  cols: number,
  memory: { col: number },
): Focus {
  if (frames.length === 0) return null
  const cursor = focus ? gridCursorOf(frames, focus, cols) : null
  if (!cursor) return firstCell(frames)
  const frame = frames[cursor.frame]

  switch (dir) {
    case 'left':
      if (cursor.col === 0) return focus
      memory.col = cursor.col - 1
      return gridCellAt(frames, { ...cursor, col: cursor.col - 1 }, cols)
    case 'right':
      if (cursor.col + 1 >= colsInRow(frame, cursor.row, cols)) return focus
      memory.col = cursor.col + 1
      return gridCellAt(frames, { ...cursor, col: cursor.col + 1 }, cols)
    case 'up':
      if (cursor.row > 0) return gridCellAt(frames, { ...cursor, row: cursor.row - 1, col: memory.col }, cols)
      if (cursor.frame === 0) return focus
      return gridCellAt(
        frames,
        { frame: cursor.frame - 1, row: lastRow(frames[cursor.frame - 1], cols), col: memory.col },
        cols,
      )
    case 'down':
      if (cursor.row < lastRow(frame, cols)) {
        return gridCellAt(frames, { ...cursor, row: cursor.row + 1, col: memory.col }, cols)
      }
      if (cursor.frame === frames.length - 1) return focus
      return gridCellAt(frames, { frame: cursor.frame + 1, row: 0, col: memory.col }, cols)
    default: {
      const never: never = dir
      return never
    }
  }
}

export function keyDir(key: string): Dir | null {
  switch (key) {
    case 'ArrowLeft':
      return 'left'
    case 'ArrowRight':
      return 'right'
    case 'ArrowUp':
      return 'up'
    case 'ArrowDown':
      return 'down'
    default:
      return null
  }
}

function firstCell(frames: Frame[]): Focus {
  return frames[0] ? (cellIds(frames[0])[0] ?? null) : null
}

function cellIds(frame: Frame): string[] {
  return [...(frame.lead ? [frame.lead.id] : []), ...frame.entries.map((entry) => entry.id)]
}

function cellAt(frames: Frame[], cursor: Cursor, rows: number): Focus {
  const frame = frames[cursor.frame]
  const col = Math.min(cursor.col, lastCol(frame, rows))
  const row = Math.min(cursor.row, rowsInCol(frame, col, rows) - 1)
  return cellIds(frame)[col * rows + row] ?? null
}

function cursorOf(frames: Frame[], id: string, rows: number): Cursor | null {
  for (let frame = 0; frame < frames.length; frame += 1) {
    const index = cellIds(frames[frame]).indexOf(id)
    if (index !== -1) return { frame, col: Math.floor(index / rows), row: index % rows }
  }
  return null
}

function lastCol(frame: Frame, rows: number): number {
  return Math.max(0, Math.ceil(cellIds(frame).length / rows) - 1)
}

function rowsInCol(frame: Frame, col: number, rows: number): number {
  const remainder = cellIds(frame).length - col * rows
  return Math.max(1, Math.min(rows, remainder))
}

function gridCellAt(frames: Frame[], cursor: Cursor, cols: number): Focus {
  const frame = frames[cursor.frame]
  const row = Math.min(cursor.row, lastRow(frame, cols))
  const col = Math.min(cursor.col, colsInRow(frame, row, cols) - 1)
  return cellIds(frame)[row * cols + col] ?? null
}

function gridCursorOf(frames: Frame[], id: string, cols: number): Cursor | null {
  for (let frame = 0; frame < frames.length; frame += 1) {
    const index = cellIds(frames[frame]).indexOf(id)
    if (index !== -1) return { frame, row: Math.floor(index / cols), col: index % cols }
  }
  return null
}

function lastRow(frame: Frame, cols: number): number {
  return Math.max(0, Math.ceil(cellIds(frame).length / cols) - 1)
}

function colsInRow(frame: Frame, row: number, cols: number): number {
  const remainder = cellIds(frame).length - row * cols
  return Math.max(1, Math.min(cols, remainder))
}
