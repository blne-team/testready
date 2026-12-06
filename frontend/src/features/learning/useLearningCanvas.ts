import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { canvasLimits, type CanvasItem, type LearningCanvas, type TutorCanvasAction, type TutorCanvasChange } from '@testready/shared'
import equal from 'fast-deep-equal'
import { useHostedSession } from '@/app/session'
import { HostedRequestError } from '@/app/http'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

function merge(base: CanvasItem[], local: CanvasItem[], remote: CanvasItem[], keepLocal: boolean) {
  const before = new Map(base.map(item => [item.id, item]))
  const mine = new Map(local.map(item => [item.id, item]))
  const theirs = new Map(remote.map(item => [item.id, item]))
  let conflicts = 0
  const items = [...new Set([...theirs.keys(), ...mine.keys(), ...before.keys()])].flatMap(id => {
    const original = before.get(id)
    const a = mine.get(id)
    const b = theirs.get(id)
    if (equal(a, original)) return b ? [b] : []
    if (equal(b, original) || equal(a, b)) return a ? [a] : []
    conflicts++
    const chosen = keepLocal ? a : b
    return chosen ? [chosen] : []
  })
  return { items, conflicts }
}

/** How long the board waits after the learner's last change before saving it. Leaving the page or tab saves at once. */
const autosaveDelayMs = 2000

export interface BoardRecording { id: string; url: string; contentType: string }

export interface CanvasConnection {
  initial: LearningCanvas
  load: (signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
  save: (canvas: LearningCanvas, signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
  changeTutorOutput?: (output: string, action: TutorCanvasAction, revision: number | null, change: TutorCanvasChange,
    signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
  removeTutorItems?: (ids: string[], revision: number | null, signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
  /** Where a board image is served from, and how a new image is stored under its id. */
  imageUrl?: (image: string) => string
  /** Where a slides player's document is served from: the learner's route, or the authors' while editing a lecture. */
  documentUrl: (document: { materialId: string; revision: number }) => string
  uploadImage?: (image: string, file: Blob, signal: AbortSignal) => Promise<void>
}

export function useLearningCanvas(key: string, accountId: string, connection: CanvasConnection) {
  const session = useHostedSession()
  const i18n = useI18nStore()
  const saved = shallowRef(connection.initial)
  const items = shallowRef<CanvasItem[]>(connection.initial.items)
  const saving = ref(false)
  const hasEdited = ref(false)
  /** Why the board cannot load or save; autosave waits until the learner retries or the cause is resolved. */
  const error = ref<MessageKey>()
  /** Why the last change to the tutor's items failed. It concerns that change only: the learner's own edits keep saving. */
  const tutorError = ref<MessageKey>()
  const conflict = shallowRef<{ base: CanvasItem[]; remote: LearningCanvas }>()
  const aborter = new AbortController()
  const channel = new BroadcastChannel(`testready-learning-canvas:${accountId}:${key}`)
  const dirty = computed(() => {
    const persisted = saved.value.items
    return persisted.length !== items.value.length || items.value.some((item, index) => !equal(item, persisted[index]))
  })
  watch(dirty, changed => { if (changed) hasEdited.value = true })
  let inFlight: Promise<boolean> | undefined
  let saveTimer: number | undefined

  function failureMessage(cause: unknown, label: MessageKey): MessageKey {
    session.handleDenied(cause)
    return cause instanceof HostedRequestError && cause.code === 'learning_sources_changed' ? 'learningSourcesChanged' : label
  }

  function handleError(cause: unknown, label: MessageKey) {
    if (!aborter.signal.aborted) error.value = failureMessage(cause, label)
  }

  function adoptSaved(canvas: LearningCanvas) {
    saved.value = canvas
    items.value = canvas.items
    error.value = undefined
  }

  /** Incorporates a canvas returned with refreshed lecture details while preserving local board edits. */
  async function updateSaved(remote: LearningCanvas) {
    if (inFlight) await inFlight
    const base = saved.value
    if (aborter.signal.aborted || (remote.revision ?? 0) < (base.revision ?? 0)) return
    if (!dirty.value) {
      adoptSaved(remote)
      return
    }
    const combined = merge(conflict.value?.base ?? base.items, items.value, remote.items, true)
    if (combined.conflicts) {
      conflict.value = { base: conflict.value?.base ?? base.items, remote }
    } else {
      conflict.value = undefined
      if (replace(combined.items)) saved.value = remote
    }
  }

  async function refresh() {
    if (dirty.value || saving.value || conflict.value || aborter.signal.aborted) return
    const prior = saved.value
    try {
      const result = await connection.load(aborter.signal)
      if (aborter.signal.aborted || dirty.value || saving.value || saved.value !== prior) return
      adoptSaved(result.canvas)
    } catch (cause) {
      handleError(cause, 'canvasLoadError')
    }
  }

  function replace(next: CanvasItem[]) {
    if (conflict.value) return false
    const serialized = JSON.stringify(next)
    if (next.length > canvasLimits.items || new TextEncoder().encode(serialized).length > canvasLimits.bytes) {
      error.value = 'canvasLimit'
      return false
    }
    if (error.value === 'canvasLimit') error.value = undefined
    // Compare items in the same JSON representation the server returns.
    items.value = JSON.parse(serialized) as CanvasItem[]
    return true
  }

  async function commit() {
    saving.value = true
    error.value = undefined
    tutorError.value = undefined
    try {
      while (dirty.value && !conflict.value && !aborter.signal.aborted) {
        const base: LearningCanvas = saved.value
        try {
          const sent = items.value
          const result = await connection.save({ revision: base.revision, items: sent }, aborter.signal)
          if (aborter.signal.aborted) return false
          saved.value = result.canvas
          if (items.value === sent) items.value = result.canvas.items
          channel.postMessage(result.canvas.revision)
        } catch (cause) {
          if (!(cause instanceof HostedRequestError) || cause.code !== 'canvas_changed' || !cause.canvas) throw cause
          const remote = cause.canvas
          if (aborter.signal.aborted) return false
          const combined = merge(base.items, items.value, remote.items, true)
          if (combined.conflicts) {
            conflict.value = { base: base.items, remote }
            return false
          }
          if (!replace(combined.items)) return false
          saved.value = remote
        }
      }
      return !dirty.value
    } catch (cause) {
      handleError(cause, 'canvasSaveError')
      return false
    } finally {
      if (!aborter.signal.aborted) saving.value = false
    }
  }

  function flush() {
    if (conflict.value) return Promise.resolve(false)
    if (inFlight) return inFlight
    if (!dirty.value) return Promise.resolve(true)
    inFlight = commit().finally(() => { inFlight = undefined })
    return inFlight
  }

  /** Changes the tutor's items on the saved board, after saving the learner's own changes, and adopts the result. */
  async function tutorWrite(send: (revision: number | null, signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>) {
    if (!await flush() || saving.value || aborter.signal.aborted) return false
    const base = saved.value
    const before = items.value
    saving.value = true
    tutorError.value = undefined
    inFlight = (async () => {
      try {
        const { canvas } = await send(base.revision, aborter.signal)
        if (aborter.signal.aborted) return false
        if (JSON.stringify(base.tutorItems ?? []) !== JSON.stringify(canvas.tutorItems ?? [])) hasEdited.value = true
        saved.value = canvas
        if (items.value === before) items.value = canvas.items
        channel.postMessage(canvas.revision)
        return true
      } catch (cause) {
        if (aborter.signal.aborted) return false
        const changed = cause instanceof HostedRequestError && cause.code === 'canvas_changed'
        tutorError.value = changed ? 'canvasSelectionChanged' : failureMessage(cause, 'canvasTutorChangeError')
        // The board changed elsewhere: show its current state, unless the learner has edits of their own to save first.
        if (changed && !dirty.value) {
          saving.value = false
          if (cause.canvas) adoptSaved(cause.canvas)
          else await refresh()
        }
        return false
      } finally {
        saving.value = false
        inFlight = undefined
        if (dirty.value && !error.value) void flush()
      }
    })()
    return inFlight
  }

  const changeTutorOutput = (output: string, action: TutorCanvasAction, change: TutorCanvasChange) =>
    connection.changeTutorOutput
      ? tutorWrite((revision, signal) => connection.changeTutorOutput!(output, action, revision, change, signal)) : Promise.resolve(false)
  /** Removes kept tutor items from the board, from whichever outputs hold them. */
  const removeTutorItems = (ids: string[]) => connection.removeTutorItems
    ? tutorWrite((revision, signal) => connection.removeTutorItems!(ids, revision, signal)) : Promise.resolve(false)

  function resolveConflict(keepLocal: boolean) {
    const pending = conflict.value
    if (!pending) return
    const result = merge(pending.base, items.value, pending.remote.items, keepLocal)
    conflict.value = undefined
    if (!replace(result.items)) {
      conflict.value = pending
      return
    }
    saved.value = pending.remote
    void flush()
  }

  watch(items, () => {
    window.clearTimeout(saveTimer)
    if (dirty.value && !error.value) saveTimer = window.setTimeout(() => void flush(), autosaveDelayMs)
  })
  /** Saves pending changes now, when the learner switches away from the window or tab or the page goes away. */
  function saveNow() {
    window.clearTimeout(saveTimer)
    if (dirty.value && !error.value) void flush()
  }
  function saveWhenHidden() {
    if (document.visibilityState === 'hidden') saveNow()
  }
  async function leave() {
    return await flush() || window.confirm(i18n.t('canvasLeaveUnsaved'))
  }
  onBeforeRouteLeave(leave)
  // Opening a chat or a tab changes only the query; the board stays.
  onBeforeRouteUpdate((to, from) => to.path === from.path || leave())
  onMounted(() => {
    window.addEventListener('blur', saveNow)
    window.addEventListener('pagehide', saveNow)
    document.addEventListener('visibilitychange', saveWhenHidden)
    channel.addEventListener('message', refresh)
  })
  onUnmounted(() => {
    window.clearTimeout(saveTimer)
    aborter.abort()
    channel.close()
    window.removeEventListener('blur', saveNow)
    window.removeEventListener('pagehide', saveNow)
    document.removeEventListener('visibilitychange', saveWhenHidden)
  })

  return { saved, items, adoptSaved, updateSaved, saving, dirty, hasEdited, error, tutorError, conflict, refresh, flush, replace, resolveConflict, changeTutorOutput, removeTutorItems }
}
