/**
 * A record read whole, a page at a time from `first` (or its first page): the pages after it at the same revision, and
 * from the first page again when the record changed between two pages. `of` says a page's rows and the revision of the
 * record it is a page of; a record that never changes, such as a release or a finished attempt, has none. Answers the
 * first page read at the revision the rows are whole at, and the rows.
 */
export async function readWhole<Page extends { nextCursor: string | null }, Row>(read: (cursor: string | null, signal: AbortSignal) => Promise<Page>,
  of: (page: Page) => { revision?: number | null; rows: readonly Row[] }, signal: AbortSignal, first?: Page): Promise<{ first: Page; rows: Row[] }> {
  let start = first ?? await read(null, signal)
  for (;;) {
    const { revision } = of(start)
    const rows = [...of(start).rows]
    let page = start
    while (page.nextCursor !== null && of(page).revision === revision) {
      page = await read(page.nextCursor, signal)
      if (of(page).revision === revision) rows.push(...of(page).rows)
    }
    if (of(page).revision === revision) return { first: start, rows }
    start = await read(null, signal)
  }
}
