import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { canvasLimits, type CanvasItem, type LearningCanvas, type TutorCanvasAction, type TutorCanvasChange } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

function sameCanvasItem(a?: CanvasItem, b?: CanvasItem) {
  if (!a || !b) return a === b
  return a.id === b.id && a.kind === b.kind && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height &&
    a.text === b.text && a.color === b.color && JSON.stringify(a.points) === JSON.stringify(b.points)
}

function merge(base: CanvasItem[], local: CanvasItem[], remote: CanvasItem[], keepLocal: boolean) {
  const before = new Map(base.map(item => [item.id, item]))
  const mine = new Map(local.map(item => [item.id, item]))
  const theirs = new Map(remote.map(item => [item.id, item]))
  let conflicts = 0
  const items = [...new Set([...theirs.keys(), ...mine.keys(), ...before.keys()])].flatMap(id => {
    const original = before.get(id)
    const a = mine.get(id)
    const b = theirs.get(id)
    if (sameCanvasItem(a, original)) return b ? [b] : []
    if (sameCanvasItem(b, original) || sameCanvasItem(a, b)) return a ? [a] : []
    conflicts++
    const chosen = keepLocal ? a : b
    return chosen ? [chosen] : []
  })
  return { items, conflicts }
}

/** How long the board waits after the learner's last change before saving it. Leaving the page or tab saves at once. */
const autosaveDelayMs = 2000

export interface CanvasConnection {
  initial?: LearningCanvas
  load: (signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
  save: (canvas: LearningCanvas, signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
  changeTutorOutput: (output: string, action: TutorCanvasAction, revision: number | null, change: TutorCanvasChange,
    signal: AbortSignal) => Promise<{ canvas: LearningCanvas }>
}

export function useLearningCanvas(key: string, accountId: string, connection: CanvasConnection, onDenied: (error: HostedRequestError) => void) {
  const i18n = useI18nStore()
  const saved = shallowRef(connection.initial)
  const items = shallowRef<CanvasItem[]>(connection.initial?.items ?? [])
  const saving = ref(false)
  const loading = ref(!connection.initial)
  const error = ref<MessageKey>()
  const conflict = shallowRef<{ base: CanvasItem[]; remote: LearningCanvas }>()
  const aborter = new AbortController()
  const channel = new BroadcastChannel(`testready-learning-canvas:${accountId}:${key}`)
  const dirty = computed(() => {
    const persisted = saved.value?.items
    return !!persisted && (persisted.length !== items.value.length ||
      items.value.some((item, index) => !sameCanvasItem(item, persisted[index])))
  })
  let inFlight: Promise<boolean> | undefined
  let saveTimer: number | undefined

  function handleError(cause: unknown, label: MessageKey) {
    if (aborter.signal.aborted) return
    if (cause instanceof HostedRequestError && (cause.status === 401 || cause.status === 403 || cause.status === 404)) onDenied(cause)
    error.value = label
  }

  async function refresh() {
    if (dirty.value || saving.value || conflict.value || aborter.signal.aborted) return
    const prior = saved.value
    try {
      const result = await connection.load(aborter.signal)
      if (aborter.signal.aborted || dirty.value || saving.value || saved.value !== prior) return
      saved.value = result.canvas
      items.value = result.canvas.items
      error.value = undefined
    } catch (cause) {
      handleError(cause, 'canvasLoadError')
    } finally {
      if (!aborter.signal.aborted) loading.value = false
    }
  }

  function replace(next: CanvasItem[]) {
    if (!saved.value || conflict.value) return false
    if (next.length > canvasLimits.items || new TextEncoder().encode(JSON.stringify(next)).length > canvasLimits.bytes) {
      error.value = 'canvasLimit'
      return false
    }
    if (error.value === 'canvasLimit') error.value = undefined
    items.value = next
    return true
  }

  async function commit() {
    saving.value = true
    error.value = undefined
    try {
      while (saved.value && dirty.value && !conflict.value && !aborter.signal.aborted) {
        const base: LearningCanvas = saved.value
        try {
          const sent = items.value
          const result = await connection.save({ revision: base.revision, items: sent }, aborter.signal)
          if (aborter.signal.aborted) return false
          saved.value = result.canvas
          if (items.value === sent) items.value = result.canvas.items
          channel.postMessage(result.canvas.revision)
        } catch (cause) {
          if (!(cause instanceof HostedRequestError) || cause.code !== 'canvas_changed') throw cause
          const { canvas: remote } = await connection.load(aborter.signal)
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

  async function changeTutorOutput(output: string, action: TutorCanvasAction, change: TutorCanvasChange) {
    if (!await flush() || !saved.value || saving.value || aborter.signal.aborted) return false
    const base = saved.value
    const before = items.value
    saving.value = true
    error.value = undefined
    inFlight = (async () => {
      try {
        const { canvas } = await connection.changeTutorOutput(output, action, base.revision, change, aborter.signal)
        if (aborter.signal.aborted) return false
        saved.value = canvas
        if (items.value === before) items.value = canvas.items
        channel.postMessage(canvas.revision)
        return true
      } catch (cause) {
        handleError(cause, 'canvasSelectionChanged')
        if (!dirty.value && !aborter.signal.aborted && cause instanceof HostedRequestError && cause.code === 'canvas_changed') {
          saving.value = false
          await refresh()
          error.value = 'canvasSelectionChanged'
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
    window.addEventListener('focus', refresh)
    window.addEventListener('blur', saveNow)
    window.addEventListener('pagehide', saveNow)
    document.addEventListener('visibilitychange', saveWhenHidden)
    channel.addEventListener('message', refresh)
    if (!saved.value) void refresh()
  })
  onUnmounted(() => {
    window.clearTimeout(saveTimer)
    aborter.abort()
    channel.close()
    window.removeEventListener('focus', refresh)
    window.removeEventListener('blur', saveNow)
    window.removeEventListener('pagehide', saveNow)
    document.removeEventListener('visibilitychange', saveWhenHidden)
  })

  return { saved, items, saving, loading, dirty, error, conflict, refresh, flush, replace, resolveConflict, changeTutorOutput }
}
