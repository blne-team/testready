import { formatMediaTime, type CanvasItem } from '@testready/shared'

/** Clip notes are grouped by the same whole-second label shown on the board. */
export function notesAt(notes: readonly CanvasItem[], anchor: { page?: number; timeMs?: number }) {
  if (anchor.page !== undefined) return notes.filter(note => note.anchor && 'item' in note.anchor && note.anchor.page === anchor.page)
  if (anchor.timeMs === undefined) return []
  const time = formatMediaTime(anchor.timeMs)
  return notes.filter(note => note.anchor && 'item' in note.anchor && note.anchor.timeMs !== undefined && formatMediaTime(note.anchor.timeMs) === time)
}
