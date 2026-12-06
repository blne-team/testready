import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import type { SavedAttempt } from '@testready/shared'
import { attemptsApi, type PracticeStart } from './attempts'
import { useHostedSession } from './session'

/**
 * The attempt a successful start returned, practice or timed exam, which the route that opens it consumes without a second
 * Worker request. `receivedAt` dates the response for an exam's clock.
 */
export const usePracticeHandoff = defineStore('practice-handoff', () => {
  const session = useHostedSession()
  const started = shallowRef<{ attempt: SavedAttempt; receivedAt: number }>()
  watch(() => session.grantsKey, () => { started.value = undefined }, { flush: 'sync' })

  function remember(attempt: SavedAttempt) {
    started.value = { attempt, receivedAt: performance.now() }
  }

  /** Starts a practice set or a lecture checkpoint and keeps the attempt for its route. */
  async function start(id: string, choice: PracticeStart, signal: AbortSignal) {
    const scope = session.grantsKey
    const { attempt } = await attemptsApi.start(id, choice, signal)
    if (!signal.aborted && session.grantsKey === scope) remember(attempt)
  }

  function take(id: string) {
    const entry = started.value
    started.value = undefined
    if (entry?.attempt.id === id) return entry
  }

  return { start, remember, take }
})
