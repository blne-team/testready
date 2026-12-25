import type { MaterialView } from '@testready/shared'
import type { usePagedDocuments } from './paged-documents'

/** What every original is drawn from, whatever its format: a view takes what it needs. */
export interface OriginalProps {
  src: string
  view: MaterialView
  /** The page a paged original shows, from 1. */
  page: number
  /** Where a recording starts, in milliseconds: the moment of the section shown. */
  start?: number
  /** The place shown, for screen readers. */
  label: string
  acquire: ReturnType<typeof usePagedDocuments>
}
