import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { newId, type SavedAttempt } from '@testready/shared'
import { attemptsApi, practiceStartBody, type PracticeStart } from './attempts'
import { HostedRequestError } from './http'
import { useRequestTask } from './useRequestTask'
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

  function take(id: string) {
    const entry = started.value
    started.value = undefined
    if (entry?.attempt.id === id) return entry
  }

  return { remember, take }
})

/** Practice, checkpoints and learning mistakes all retry the same request after a lost response. */
export function usePracticeStart(task = useRequestTask()) {
  const router = useRouter()
  const session = useHostedSession()
  const handoff = usePracticeHandoff()
  const pending = shallowRef<{ key: string; id: string }>()

  function retrying(choice: PracticeStart) {
    return pending.value?.key === JSON.stringify(practiceStartBody(choice))
  }

  function start(choice: PracticeStart) {
    return task.run(async signal => {
      const scope = session.grantsKey
      const body = practiceStartBody(choice)
      const key = JSON.stringify(body)
      const id = pending.value?.key === key ? pending.value.id : newId()
      pending.value = { key, id }
      try {
        const { attempt } = await attemptsApi.start(id, body, signal)
        if (signal.aborted || session.grantsKey !== scope) return
        pending.value = undefined
        handoff.remember(attempt)
      } catch (error) {
        if (error instanceof HostedRequestError && error.status < 500 && error.status !== 429) pending.value = undefined
        throw error
      }
      await router.push({ name: 'my-practice', params: { id } })
    }, 'savedSaveError')
  }

  return { busy: task.busy, message: task.message, failure: task.failure, start, retrying }
}
