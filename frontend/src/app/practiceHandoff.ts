import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import type { CatalogVersion, SavedAttempt } from '@testready/shared'
import { hostedRequest } from './http'
import { useHostedSession } from './session'

/** The next Practice route consumes the attempt returned by a successful start. */
export const usePracticeHandoff = defineStore('practice-handoff', () => {
  const session = useHostedSession()
  const started = shallowRef<SavedAttempt>()
  watch(() => session.grantsKey, () => { started.value = undefined }, { flush: 'sync' })

  async function start(id: string, { slug, version, lectureId }: CatalogVersion & { lectureId?: string }, signal: AbortSignal) {
    const scope = session.grantsKey
    const { attempt } = await hostedRequest<{ attempt: SavedAttempt }>(
      `/practice/attempts/${encodeURIComponent(id)}`, signal, 'PUT', { slug, version, lectureId },
    )
    if (!signal.aborted && session.grantsKey === scope) started.value = attempt
  }

  function take(id: string) {
    const attempt = started.value
    started.value = undefined
    if (attempt?.id === id) return attempt
  }

  return { start, take }
})
