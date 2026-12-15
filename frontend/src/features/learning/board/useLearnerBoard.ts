import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useBroadcastChannel, useEventListener, useTimeoutFn } from '@vueuse/core'
import {
  autosaveDelayMs, inBoardOrder, type BoardChanges, type BoardContent, type BoardItem, type KeptProposal,
} from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { HostedRequestError } from '@/app/http'
import { requestMessage, type RequestMessage } from '@/app/useRequestTask'
import type { TextKey } from '@/i18n/messages'
import { boardChanges, boardSaves, mergeBoards, withChanges, type SavedItems } from './boardChanges'

/** Where a learner's board loads and saves, its images, and the tutor's proposals on it: one connection for every board. */
export interface BoardConnection {
  /** The board as the page read it, whole. */
  initial: BoardContent
  /** Reads the board again, whole. */
  load: (signal: AbortSignal) => Promise<BoardContent>
  /**
   * Saves changes within one save's limit over the revision they were made on, answering the new revision; `leaving` sends
   * it as the page goes away.
   */
  save: (revision: number, changes: BoardChanges, leaving: boolean, signal: AbortSignal) => Promise<{ revision: number }>
  /** Where a board image is served from, and how a new image is stored under its id. */
  imageUrl: (image: string) => string
  uploadImage: (image: string, file: Blob, signal: AbortSignal) => Promise<void>
  /** Keeps a tutor proposal's drawing on the board at the revision the learner read. */
  keepProposal: (proposal: string, revision: number, signal: AbortSignal) => Promise<KeptProposal>
  discardProposal: (proposal: string, signal: AbortSignal) => Promise<void>
}

/** The board as last saved or read: its revision and its items by id. */
interface Saved { revision: number; items: SavedItems }
const savedOf = ({ revision, items }: BoardContent): Saved => ({ revision, items: new Map(items.map(item => [item.id, item])) })

/**
 * A learner's board, saved shortly after each change and merged with changes saved meanwhile elsewhere. Only what changed
 * is saved, in saves within their limit, each over the revision the one before it made. The tutor items the learner keeps
 * are items like their own.
 */
export function useLearnerBoard(key: string, accountId: string, connection: BoardConnection) {
  const session = useHostedSession()
  const saved = shallowRef(savedOf(connection.initial))
  const items = shallowRef<BoardItem[]>(connection.initial.items)
  const saving = ref(false)
  /** Why the board cannot load or save; autosave waits until the learner retries or the cause is resolved. */
  const error = ref<RequestMessage>()
  /** What failed and the learner retries: reading the board or saving it. */
  const failed = ref<'load' | 'save'>()
  /** Why keeping or discarding the tutor's proposal failed. It concerns that change only: the learner's edits keep saving. */
  const tutorError = ref<RequestMessage>()
  const conflict = shallowRef<{ base: BoardItem[]; remote: BoardContent }>()
  const aborter = new AbortController()
  /** Other tabs of the same board say when they saved it, so this one reads it again. */
  const channel = useBroadcastChannel<number, number>({ name: `testready-learner-board:${accountId}:${key}` })
  /** What the learner changed since the board was last saved or read. */
  const pending = computed(() => boardChanges(saved.value.items, items.value))
  const dirty = computed(() => pending.value.put.length > 0 || pending.value.remove.length > 0)
  let inFlight: Promise<boolean> | undefined

  function failureMessage(cause: unknown, label: TextKey): RequestMessage {
    session.handleDenied(cause)
    return requestMessage(cause, label)
  }

  function handleError(cause: unknown, task: 'load' | 'save') {
    if (aborter.signal.aborted) return
    error.value = failureMessage(cause, task === 'load' ? 'boardLoadError' : 'boardSaveError')
    failed.value = task
  }

  function adoptSaved(content: BoardContent) {
    saved.value = savedOf(content)
    items.value = content.items
    error.value = undefined
    failed.value = undefined
  }

  async function refresh() {
    if (dirty.value || saving.value || conflict.value || aborter.signal.aborted) return
    const prior = saved.value
    try {
      const content = await connection.load(aborter.signal)
      if (aborter.signal.aborted || dirty.value || saving.value || saved.value !== prior) return
      adoptSaved(content)
    } catch (cause) {
      handleError(cause, 'load')
    }
  }

  function replace(next: BoardItem[]) {
    if (conflict.value) return false
    // Compare the items the learner changed in the JSON representation the Worker stores and answers.
    const current = new Set(items.value)
    items.value = next.map(item => current.has(item) ? item : JSON.parse(JSON.stringify(item)) as BoardItem)
    return true
  }

  /** Saves what the learner changed; `leaving` when the page goes away. */
  async function commit(leaving: boolean) {
    saving.value = true
    error.value = undefined
    failed.value = undefined
    tutorError.value = undefined
    try {
      while (dirty.value && !conflict.value && !aborter.signal.aborted) {
        const base = saved.value
        // The first of the saves the changes take; the next turn of the loop sends the rest, with any made meanwhile.
        const [first] = boardSaves(pending.value)
        try {
          const { revision } = await connection.save(base.revision, first!, leaving, aborter.signal)
          if (aborter.signal.aborted) return false
          saved.value = { revision, items: withChanges(base.items, first!) }
          channel.post(revision)
        } catch (cause) {
          if (!(cause instanceof HostedRequestError) || cause.code !== 'board_changed') throw cause
          const remote = await connection.load(aborter.signal)
          if (aborter.signal.aborted) return false
          const combined = mergeBoards(base.items.values(), items.value, remote.items, true)
          if (combined.conflicts) {
            conflict.value = { base: [...base.items.values()], remote }
            return false
          }
          replace(combined.items)
          saved.value = savedOf(remote)
        }
      }
      return !dirty.value
    } catch (cause) {
      handleError(cause, 'save')
      return false
    } finally {
      if (!aborter.signal.aborted) saving.value = false
    }
  }

  function flush(leaving = false) {
    if (conflict.value) return Promise.resolve(false)
    if (inFlight) return inFlight
    if (!dirty.value) return Promise.resolve(true)
    inFlight = commit(leaving).finally(() => { inFlight = undefined })
    return inFlight
  }

  /** Keeps a tutor proposal on the saved board, after saving the learner's own changes, and adopts what it kept. */
  async function keepProposal(proposal: string) {
    if (!await flush() || saving.value || aborter.signal.aborted) return false
    const base = saved.value
    saving.value = true
    tutorError.value = undefined
    const savingProposal = (async (): Promise<BoardItem[] | 'changed' | false> => {
      try {
        const { revision, kept } = await connection.keepProposal(proposal, base.revision, aborter.signal)
        if (aborter.signal.aborted) return false
        saved.value = { revision, items: withChanges(base.items, { put: kept, remove: [] }) }
        // What the tutor's proposal put on the board takes its place among the learner's items, edited meanwhile or not.
        const keptIds = new Set(kept.map(item => item.id))
        items.value = inBoardOrder([...items.value.filter(item => !keptIds.has(item.id)), ...kept])
        channel.post(revision)
        return kept
      } catch (cause) {
        if (aborter.signal.aborted) return false
        const changed = cause instanceof HostedRequestError && cause.code === 'board_changed'
        tutorError.value = changed ? 'boardSelectionChanged' : failureMessage(cause, 'boardTutorChangeError')
        // The board changed elsewhere: show its current state, unless the learner has edits of their own to save first.
        if (changed && !dirty.value) {
          saving.value = false
          await refresh()
        }
        return changed ? 'changed' : false
      } finally {
        saving.value = false
        inFlight = undefined
        if (dirty.value && !error.value) void flush()
      }
    })()
    inFlight = savingProposal.then(Array.isArray)
    return savingProposal
  }

  /** Discards a tutor proposal's drawing, which never touched the board. */
  async function discardProposal(proposal: string) {
    tutorError.value = undefined
    try {
      await connection.discardProposal(proposal, aborter.signal)
      return true
    } catch (cause) {
      if (!aborter.signal.aborted) tutorError.value = failureMessage(cause, 'boardTutorChangeError')
      return false
    }
  }

  function resolveConflict(keepLocal: boolean) {
    const unresolved = conflict.value
    if (!unresolved) return
    const result = mergeBoards(unresolved.base, items.value, unresolved.remote.items, keepLocal)
    conflict.value = undefined
    replace(result.items)
    saved.value = savedOf(unresolved.remote)
    void flush()
  }

  /** Saves pending changes now, when the learner switches away from the window or tab, or (`leaving`) the page goes away. */
  function saveNow(leaving: boolean) {
    autosave.stop()
    if (dirty.value && !error.value) void flush(leaving)
  }
  const autosave = useTimeoutFn(() => void flush(), autosaveDelayMs, { immediate: false })
  watch(items, () => {
    autosave.stop()
    if (dirty.value && !error.value) autosave.start()
  })
  useEventListener(window, 'blur', () => saveNow(false))
  useEventListener(window, 'pagehide', () => saveNow(true))
  useEventListener(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(true) })
  // Closing or reloading the tab with changes not yet saved asks first; the save has started.
  useEventListener(window, 'beforeunload', event => {
    if (!dirty.value && !saving.value) return
    saveNow(true)
    event.preventDefault()
  })
  watch(channel.data, revision => { if (revision !== undefined) void refresh() })
  onUnmounted(() => aborter.abort())

  return { items, saving, dirty, error, failed, tutorError, conflict, refresh, flush, replace, resolveConflict, keepProposal, discardProposal }
}
