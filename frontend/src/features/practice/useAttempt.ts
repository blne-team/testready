import { computed, onMounted, ref, shallowRef } from 'vue'
import equal from 'fast-deep-equal'
import { newId, type AttemptAction, type AttemptCommand, type AttemptSource, type ItemResponse, type SavedAttempt } from '@testready/shared'
import { attemptsApi, mayHaveApplied, useStartedAttempt } from '@/app/attempts'
import { HostedRequestError } from '@/app/http'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'

/**
 * One attempt as its page works on it: the question it is at, what the learner is writing, and the commands that change
 * it. A command whose answer was lost waits in `pending` and is sent again as it was, so it is never applied twice; one
 * that finds the attempt changed elsewhere takes over the attempt as it is now. `onAdopt` hears of every attempt read,
 * with when it was received.
 */
export function useAttempt(id: string, onAdopt: (attempt: SavedAttempt, receivedAt: number) => void) {
  const attempt = shallowRef<SavedAttempt>()
  const pending = shallowRef<AttemptCommand>()
  /** What the learner typed and has not submitted, by question, kept while they look at others. */
  const drafts = ref<Record<number, ItemResponse | null>>({})
  const { busy, message, failure, run } = useRequestTask()
  const review = usePagedList('items', (cursor, signal) => attemptsApi.review(id, cursor, signal), { idOf: question => String(question.position) })

  const active = computed(() => attempt.value?.status === 'in_progress')
  const current = computed(() => attempt.value?.currentQuestion?.state === 'available' ? attempt.value.currentQuestion : null)
  const response = computed(() => current.value && (current.value.position in drafts.value ? drafts.value[current.value.position]! : current.value.response))

  function adopt(saved: SavedAttempt, receivedAt = performance.now()) {
    attempt.value = saved
    pending.value = undefined
    if (saved.status === 'completed') {
      drafts.value = {}
      if (!review.rows.value) void review.load()
    }
    onAdopt(saved, receivedAt)
  }

  const reload = () => run(async signal => {
    const { attempt: saved } = await attemptsApi.attempt(id, signal)
    if (!signal.aborted) adopt(saved)
  }, 'savedLoadError')

  function send(command: AttemptCommand) {
    pending.value = command
    return run(async signal => {
      try {
        const { attempt: saved } = await attemptsApi.change(id, command, signal)
        if (signal.aborted) return
        if (command.action.type === 'answer' && attempt.value) delete drafts.value[attempt.value.position]
        adopt(saved)
      } catch (error) {
        if (signal.aborted) return
        if (!mayHaveApplied(error)) pending.value = undefined
        if (!(error instanceof HostedRequestError) || error.code !== 'attempt_conflict') throw error
        const now = error.details.current as SavedAttempt
        adopt(now)
        // One that ended meanwhile shows its results, which say so themselves.
        if (now.status === 'in_progress') message.value = 'savedConflict'
      }
    }, 'savedSaveError')
  }

  function act(action: AttemptAction) {
    if (attempt.value && active.value && !busy.value) return send({ action, expectedRevision: attempt.value.revision, mutationId: newId() })
  }
  const retry = () => pending.value ? send(pending.value) : reload()

  function answer(given: ItemResponse) {
    if (!current.value) return
    if (equal(given, current.value.response)) delete drafts.value[current.value.position]
    else return act({ type: 'answer', questionId: current.value.question.id, response: given })
  }
  function draft(typed: ItemResponse | null) {
    if (current.value) drafts.value[current.value.position] = typed
  }

  const handoff = useStartedAttempt()
  onMounted(() => {
    const started = handoff.take(id)
    if (started) adopt(started.attempt, started.receivedAt)
    else void reload()
  })

  return { attempt, active, current, response, pending, review, busy, message, failure, act, answer, draft, retry, reload }
}

/** The exam an attempt takes, or null when it is not one. */
export const examOf = (source: AttemptSource) => source.kind === 'exam' ? source.exam : null
