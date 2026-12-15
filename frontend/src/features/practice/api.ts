import type { AttemptPage, CatalogSetPage } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'

export const practiceApi = {
  /** A page of the sets on offer after the page whose `nextCursor` is `cursor`, or with `set` (a slug) only that set. */
  sets: (cursor: string | null, set: string | null, signal: AbortSignal) => hostedRequest<CatalogSetPage>(withQuery('/catalog/sets', { cursor, set }), signal),
  history: (cursor: string | null, signal: AbortSignal) => hostedRequest<AttemptPage>(withQuery('/practice/attempts', { cursor }), signal),
}
