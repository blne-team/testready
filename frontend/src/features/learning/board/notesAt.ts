import type { BoardItem } from '@testready/shared'

/** A document viewer's notes about the given page. */
export function notesAt(notes: readonly BoardItem[], page?: number) {
  return notes.filter(note => note.kind === 'note' && note.anchor?.page === page)
}
