import { shallowRef, ref } from 'vue'
import type { TextKey } from '@/i18n/messages'
import { useRequestTask } from './useRequestTask'

/** A page of a list as the Worker answers it: its rows under `key`, and the cursor of the page after it, null on the last. */
export type ListPage<K extends string, Row> = { [P in K]: Row[] } & { nextCursor: string | null }

/**
 * A list read a page at a time: `load` reads the first page in place of the rows listed, and `more` adds the page after
 * them. Each row is listed once, by `idOf` (its `id` by default): a row a later page lists again, as one that changed
 * between two reads, keeps its place. A read the view abandons (its task cancelled, or the view unmounted) changes
 * nothing. The list runs on `task`, its own unless the view shares one with other requests, and a failure shows the
 * message for `error`. `onPage` sees each page read, as it is listed.
 */
export function usePagedList<K extends string, Row>(key: K, read: (cursor: string | null, signal: AbortSignal) => Promise<ListPage<K, Row>>,
  options: {
    error?: TextKey
    task?: ReturnType<typeof useRequestTask>
    idOf?: (row: NoInfer<Row>) => string
    /** The first page, when the view has it already. */
    first?: NoInfer<ListPage<K, Row>>
    onPage?: (page: NoInfer<ListPage<K, Row>>, appended: boolean) => void
  } = {}) {
  const { error = 'requestLoadFailed', task = useRequestTask(), idOf = (row: Row) => (row as { id: string }).id } = options
  /** The rows listed so far; undefined until the first page is read. */
  const rows = shallowRef<Row[] | undefined>(options.first?.[key])
  /** The cursor of the page after the rows listed, null once every page is listed. */
  const cursor = ref<string | null>(options.first?.nextCursor ?? null)

  /** Lists `page`: in place of the rows listed, or after them (`appended`). */
  function show(page: ListPage<K, Row>, appended = false) {
    const listed = appended ? rows.value ?? [] : []
    const known = new Set(listed.map(idOf))
    rows.value = [...listed, ...page[key].filter(row => !known.has(idOf(row)))]
    cursor.value = page.nextCursor
    options.onPage?.(page, appended)
  }

  /** Adds `added` after the rows listed, each that is not listed yet, such as a row the view asks for by itself. */
  function add(added: readonly Row[]) {
    const known = new Set((rows.value ?? []).map(idOf))
    rows.value = [...rows.value ?? [], ...added.filter(row => !known.has(idOf(row)))]
  }

  function readPage(from: string | null) {
    return task.run(async signal => {
      const page = await read(from, signal)
      if (!signal.aborted) show(page, from !== null)
    }, error)
  }

  /** Reads the first page, in place of the rows listed. */
  const load = () => readPage(null)
  /** Adds the page after the rows listed, when there is one. */
  const more = () => cursor.value === null ? Promise.resolve() : readPage(cursor.value)
  /** Reads again what failed: the page after the rows listed, or the first page when none is listed. */
  const retry = () => rows.value ? more() : load()

  return { rows, cursor, task, load, more, retry, show, add }
}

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
