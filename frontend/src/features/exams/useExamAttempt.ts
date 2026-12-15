import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import equal from 'fast-deep-equal'
import { canLearn, examClockWarnings, newId, type AttemptAction, type AttemptCommand, type ItemResponse, type SavedAttempt } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useRequestTask } from '@/app/useRequestTask'
import { attemptsApi } from '@/app/attempts'
import { usePagedList } from '@/app/paging'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import type { SavedExam } from './api'
import { useExamClock } from './examClock'


export function useExamAttempt(examId: string, attemptId: string) {
  const account = useSignedInAccount()
  const handoff = usePracticeHandoff()
  const canSubmit = computed(() => canLearn(account.value, 'practice.write'))
  const attempt = shallowRef<SavedExam>()
  const pending = shallowRef<AttemptCommand>()
  /** Typed answers not yet saved, by position, kept while the learner visits other questions. */
  const drafts = ref<Record<number, ItemResponse | null>>({})
  const expiresAt = ref(0)
  const expiryChecked = ref(false)
  /** The last change of the clock's warning level announced to screen readers. */
  const announcement = ref<'low' | 'urgent' | 'expired'>()
  const { now, tick, pause, resume } = useExamClock()
  const active = computed(() => attempt.value?.status === 'in_progress')
  const remaining = computed(() => active.value ? Math.max(0, expiresAt.value - now.value) : 0)
  const warning = computed(() => remaining.value === 0 ? 'expired' : remaining.value < examClockWarnings.urgentMs ? 'urgent'
    : remaining.value < examClockWarnings.lowMs ? 'low' : 'normal')
  const slot = computed(() => attempt.value?.currentQuestion)
  const current = computed(() => slot.value?.state === 'available' ? slot.value : null)
  const answerInput = computed(() => current.value ? (current.value.position in drafts.value ? drafts.value[current.value.position]! : current.value.response) : null)
  const review = usePagedList('questions', (cursor, signal) => attemptsApi.review(attemptId, cursor, signal), {
    idOf: question => String(question.position),
  })
  watch(() => attempt.value?.status, status => {
    if (status === 'completed') void review.load()
  })
  const { busy, message, run } = useRequestTask(() => {
    attempt.value = undefined
    pending.value = undefined
    drafts.value = {}
    pause()
  })
  let announcedLow = false
  let announcedUrgent = false

  function adopt(saved: SavedAttempt, receivedAt = performance.now()) {
    if (saved.mode !== 'exam' || saved.exam.id !== examId || saved.id !== attemptId) throw new Error('Unexpected exam attempt')
    expiresAt.value = receivedAt + saved.exam.remainingMs
    tick()
    attempt.value = saved
    pending.value = undefined
    if (saved.status === 'in_progress') {
      if (remaining.value > 0) expiryChecked.value = false
      resume()
    } else {
      drafts.value = {}
      pause()
    }
  }

  async function read(signal: AbortSignal) {
    const result = await attemptsApi.attempt(attemptId, signal)
    if (signal.aborted) return
    adopt(result.attempt)
  }

  function reload() {
    return run(read, 'requestLoadFailed')
  }

  onMounted(() => {
    const started = handoff.take(attemptId)
    if (started) {
      adopt(started.attempt, started.receivedAt)
    } else {
      void reload()
    }
  })

  watch([active, warning, busy], ([running, level, waiting]) => {
    if (!running) return
    if (level === 'expired') {
      announcement.value = 'expired'
      if (!waiting && !expiryChecked.value) {
        expiryChecked.value = true
        void reload()
      }
    } else if (level === 'urgent' && !announcedUrgent) {
      announcedUrgent = true
      announcedLow = true
      announcement.value = 'urgent'
    } else if (level === 'low' && !announcedLow) {
      announcedLow = true
      announcement.value = 'low'
    }
  })

  function change(action?: AttemptAction) {
    const saved = attempt.value
    if (!saved || !canSubmit.value || !active.value || busy.value) return
    tick()
    if (remaining.value === 0) return
    if (action) pending.value = { action, expectedRevision: saved.revision, mutationId: newId() }
    const command = pending.value
    if (!command) return
    return run(async signal => {
      try {
        const { attempt: updated } = await attemptsApi.change(attemptId, command, signal)
        if (signal.aborted) return
        if (command.action.type === 'answer') delete drafts.value[saved.position]
        adopt(updated)
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof HostedRequestError && error.code === 'attempt_conflict') {
          pending.value = undefined
          if (error.attempt) adopt(error.attempt)
          if (!error.attempt) await read(signal)
          if (active.value) message.value = 'savedConflict'
          return
        }
        if (error instanceof HostedRequestError && error.status < 500 && error.status !== 429) pending.value = undefined
        throw error
      }
    }, 'savedSaveError')
  }

  function select(response: ItemResponse | null) {
    if (current.value) drafts.value[current.value.position] = response
  }

  function answer(response: ItemResponse) {
    if (current.value && !equal(response, current.value.response)) {
      return change({ type: 'answer', questionId: current.value.question.id, response })
    }
    if (current.value) delete drafts.value[current.value.position]
  }

  return { attempt, canSubmit, slot, current, answerInput, select, answer, pending, active, remaining, warning, announcement, review, busy, message, change, reload }
}
