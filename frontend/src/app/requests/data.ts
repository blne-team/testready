import { computed, nextTick, ref, watch } from 'vue'
import { useInfiniteQuery, useMutation, useQuery, useQueryCache, type EntryKey, type PiniaColadaOptions, type UseQueryEntry } from '@pinia/colada'
import { minuteMs, secondMs, type ItemPage } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { hostedRequest, HostedRequestError, withQuery } from './http'
import { inOrganization, orgRead, useOrganization } from '../access/organization'
import { readWhole } from './paging'
import { useSession } from '../access/session'
import { failureMessage } from './useRequestTask'

/**
 * What an organization's pages read and save, over Pinia Colada. What was read is kept in memory by its address, shown at once
 * wherever it is needed again, and read again only once it is out of date: after its time, or when a save here changed it. It
 * goes when the person leaves the organization or signs out (`useOrganization`), and nothing of it is written to the device.
 *
 * What someone works in is not kept, as its page holds it: an attempt, a lecture being studied, a conversation.
 */

/** Others may change it at any moment, or a clock runs in it. */
const moving = 30 * secondMs
/** Others rarely change it. What the person does themself shows at once. */
const settled = 10 * minuteMs

/**
 * What everything read here is about: how long it counts as up to date, and what else a save about it changes. A feature's
 * `api.ts` says what its reads and saves are about, once; keys, freshness and what is read again follow from it.
 */
const subjects = {
  /** What the person practised and what waits for them, with the time an exam has left. */
  progress: { fresh: moving, changes: ['courses'] },
  /** What is published, with how far the person is in it. */
  courses: { fresh: settled, changes: ['progress'] },
  /** What is published, with nothing of the person in it. */
  library: { fresh: settled, changes: [] },
  /** What the person asked to have opened, and chose for their Home. */
  reach: { fresh: moving, changes: ['progress', 'courses', 'library'] },
  /** Their conversations with the assistant. */
  assistant: { fresh: moving, changes: [] },
  /** What is prepared, which learners see once it is published. */
  teaching: { fresh: moving, changes: 'everything' },
  /** People, groups, roles and who holds them, which decide what everyone sees. */
  people: { fresh: moving, changes: 'everything' },
  /** The organization's settings and its AI. */
  settings: { fresh: moving, changes: 'everything' },
} as const satisfies Record<string, { fresh: number; changes: readonly string[] | 'everything' }>
type Subject = keyof typeof subjects

/** Reads cost requests: nothing is read because a window came forward, and what is still up to date is not dropped sooner. */
export const dataDefaults: PiniaColadaOptions = { queryOptions: { gcTime: settled, refetchOnWindowFocus: false, refetchOnReconnect: false } }

type Key = readonly [subject: Subject, shape: 'one' | 'list' | 'whole', path: string]
/** Something to read: by what it is kept, for how long, and how it is read. */
export interface Read<Value> { key: Key; read: (signal: AbortSignal) => Promise<Value> }
/** A list to read a page at a time. */
export interface List<Row, Page extends ItemPage<Row> = ItemPage<Row>> { key: Key; page: (cursor: string | null, signal: AbortSignal) => Promise<Page> }

/** The reads and saves of an `api.ts` that are about `subject`, each by its address in the organization. */
export function about(subject: Subject) {
  const changed = () => outdate(subject)
  return {
    /** What is at `path`, or what `read` makes of it when that takes more than one request. */
    one: <Value>(path: string, read = (signal: AbortSignal) => orgRead<Value>(path, signal)): Read<Value> => ({ key: [subject, 'one', path], read }),
    list: <Row, Page extends ItemPage<Row> = ItemPage<Row>>(path: string, query: Parameters<typeof withQuery>[1] = {}): List<Row, Page> =>
      ({ key: [subject, 'list', withQuery(path, query)], page: (cursor, signal) => orgRead<Page>(withQuery(path, { ...query, cursor }), signal) }),
    /**
     * Sends a change. What it may change is out of date from when it is sent, as the next page can open before the answer, and
     * again once it is answered, for what was read in between. One sent as its page goes away is waited for by every read.
     */
    async send<Answer>(path: string, signal: AbortSignal, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', payload?: unknown, options?: Parameters<typeof hostedRequest>[4]): Promise<Answer> {
      changed()
      try {
        return await hostedRequest<Answer>(inOrganization(path), signal, method, payload, options)
      } finally {
        if (!options?.keepalive) changed()
      }
    },
    /** Something about it changed by another way than `send`. */
    changed,
  }
}

/** All of a list, read a page at a time. */
export const whole = <Row>({ key: [subject, , path], page }: List<Row>): Read<Row[]> =>
  ({ key: [subject, 'whole', path], read: async signal => (await readWhole(page, ({ items }) => ({ rows: items }), signal)).rows })

const under = (...inside: EntryKey): EntryKey => ['organization', useOrganization().current?.organization.id ?? '', ...inside]

function outdate(subject: Subject) {
  const queries = useQueryCache()
  const { changes } = subjects[subject]
  for (const changed of changes === 'everything' ? Object.keys(subjects) : [subject, ...changes]) {
    for (const entry of queries.getEntries({ key: under(changed) })) {
      // A read under way may have begun before the change: a page that waits for it has it begin again.
      const awaited = entry.active && entry.pending
      queries.invalidate(entry)
      if (awaited) reread(entry)
    }
  }
}
const reread = (entry: UseQueryEntry) => useQueryCache().fetch(entry).catch(() => undefined)

/** What was read, for a page that knows how a save changed it. */
export function useKept() {
  const queries = useQueryCache()
  const set = <Value>(key: EntryKey, value: Value) => {
    queries.cancelQueries({ key, exact: true })
    queries.setQueryData(key, value)
  }
  const changedBy = <Value>({ key }: Read<Value>, change: (now: Value) => Value) => {
    const at = under(...key)
    const now = queries.getQueryData<Value>(at)
    if (now !== undefined) set(at, change(now))
    return at
  }
  return {
    get: <Value>({ key }: Read<Value>) => queries.getQueryData<Value>(under(...key)),
    /** Puts what the Worker answered in place of what was read. */
    put: <Value>({ key }: Read<Value>, value: Value) => set(under(...key), value),
    /** Puts what the Worker answered of a part of it in its place, if it was read. */
    amend: <Value>(read: Read<Value>, change: (now: Value) => Value) => void changedBy(read, change),
    /** Shows what the page knows to have changed, until it is read again when it is next opened. */
    anticipate<Value>(read: Read<Value>, change: (now: Value) => Value) {
      const entry = queries.get(changedBy(read, change))
      if (entry) queries.invalidate(entry)
    },
    /** Lets go of something deleted, once the page that showed it is left. */
    async drop<Value>({ key }: Read<Value>) {
      await nextTick()
      const entry = queries.get(under(...key))
      if (entry) queries.remove(entry)
    },
    /** Reads again what is on the page and out of date. The rest waits until it is opened. */
    async renew() {
      await nextTick()
      await Promise.all(queries.getEntries({ key: under(), active: true, stale: true }).filter(entry => !entry.pending).map(reread))
    },
  }
}

const errorOf = (error: unknown) => error instanceof HostedRequestError ? { status: error.status, code: error.code } : null

/** What every read has in common: `source` says what to read, and nothing while there is nothing to. */
function useReading(source: () => { key: Key } | null | undefined) {
  const [organization, session] = [useOrganization(), useSession()]
  return {
    options: () => {
      const wanted = source()
      return { key: wanted ? under(...wanted.key) : ['nothing'], staleTime: wanted ? subjects[wanted.key[0]].fresh : 0, enabled: !!organization.current && !!wanted }
    },
    async denied<Value>(reading: Promise<Value>) {
      try {
        return await reading
      } catch (error) {
        session.handleDenied(error)
        throw error
      }
    },
  }
}

/**
 * What a page reads, in the terms `ReadState` shows: its `value`, or the `message` that says why there is none. `source` may
 * change with what the page shows. What was read before stays while it is read again.
 */
export function useRead<Value>(source: () => Read<Value> | null | undefined, fallback: TextKey = 'requestLoadFailed') {
  const { options, denied } = useReading(source)
  const query = useQuery<Value>(() => ({ ...options(), query: ({ signal }) => denied(source()!.read(signal)) }))
  return {
    value: query.data, busy: query.isLoading,
    message: computed(() => query.error.value ? failureMessage(query.error.value, fallback) : null),
    failure: computed(() => errorOf(query.error.value)),
    retry: () => query.refetch(),
  }
}

/**
 * A list a page at a time, in the terms `PagedRows` shows: the `rows` of every page read, each once by `idOf`, and `next` for
 * the page after them while there are `more`. The rows for another `source` stay until those are read. `first` is its first page
 * where a record the page reads brought it along: only the pages after it are asked for.
 */
export function useList<Row, Page extends ItemPage<Row> = ItemPage<Row>>(source: () => List<Row, Page> | null | undefined, { idOf = row => (row as { id: string }).id, first, fallback = 'requestLoadFailed' }: {
  idOf?: (row: Row) => string; first?: () => ItemPage<Row> | null | undefined; fallback?: TextKey
} = {}) {
  const { options, denied } = useReading(source)
  const from = () => first?.()?.nextCursor ?? null
  /** Whether what comes after `first` was asked for. */
  const asked = ref(false)
  watch(from, () => { asked.value = false })
  const query = useInfiniteQuery<Page, Error, string | null>(() => {
    const { key, enabled, ...rest } = options()
    return {
      ...rest, key: first ? [...key, from() ?? ''] : key, enabled: enabled && (!first || asked.value),
      ...source() && !first && { placeholderData: before => before },
      initialPageParam: from(), getNextPageParam: page => page.nextCursor,
      query: ({ pageParam, signal }) => denied(source()!.page(pageParam, signal)),
    }
  })
  /** Of the pages after those shown, and not of these. */
  const nextFailed = ref(false)
  const next = async () => {
    if (first && !asked.value) asked.value = true
    // The first of them was asked for and did not come.
    else if (first && !query.data.value) await query.refetch()
    else nextFailed.value = !await query.loadNextPage()
  }
  const pages = computed(() => [...first?.() ? [first()!] : [], ...query.data.value?.pages ?? []])
  return {
    rows: computed(() => {
      if (!pages.value.length) return undefined
      const known = new Set<string>()
      return pages.value.flatMap(({ items }) => items).filter(row => !known.has(idOf(row)) && known.add(idOf(row)))
    }),
    /** The first page as it was answered, for what it says besides its rows. */
    first: computed(() => query.data.value?.pages[0]),
    more: computed(() => first && !query.data.value ? from() !== null : query.hasNextPage.value),
    busy: query.isLoading, message: computed(() => query.error.value ? failureMessage(query.error.value, fallback) : null),
    next, retry: () => nextFailed.value ? next() : query.refetch(),
  }
}

/**
 * A save of a page, one at a time. `takes` puts what it answered in place of what was read (`useKept`); without it, what the page
 * shows is read again. `onSaved` does the rest, such as closing a dialog, and `onRefused` has the error, such as for the record as
 * it is now. The `message` says why it failed, until the next save or `clear`.
 */
export function useSave<Vars, Answer>(save: (vars: Vars, signal: AbortSignal) => Promise<Answer>, { takes, onSaved, onRefused, fallback = 'commonSaveError' }: {
  takes?: (answer: Answer, vars: Vars) => unknown; onSaved?: (answer: Answer, vars: Vars) => unknown; onRefused?: (error: HostedRequestError, vars: Vars) => unknown; fallback?: TextKey
} = {}) {
  const [session, kept] = [useSession(), useKept()]
  const failed = ref<Error | null>(null)
  const { mutate, isLoading } = useMutation<Answer, Vars>({
    onMutate: () => { failed.value = null },
    mutation: (vars, { signal }) => save(vars, signal),
    async onSuccess(answer, vars) {
      await takes?.(answer, vars)
      await onSaved?.(answer, vars)
      if (!takes) void kept.renew()
    },
    onError(error, vars) {
      session.handleDenied(error)
      failed.value = error
      if (error instanceof HostedRequestError) onRefused?.(error, vars)
    },
  })
  // The library takes no argument where there is none to give, which it cannot tell of any `Vars`.
  const run = mutate as (vars: Vars) => void
  return {
    busy: isLoading, save: (vars: Vars) => { if (!isLoading.value) run(vars) },
    message: computed(() => failed.value ? failureMessage(failed.value, fallback) : null), failure: computed(() => errorOf(failed.value)),
    clear: () => { failed.value = null },
  }
}
