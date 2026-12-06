import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { canLearn, newId, type AttemptAction, type AttemptCommand, type SavedAttempt } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useHostedSession } from '@/app/session'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useRequestTask } from '@/app/useRequestTask'
import type { MessageKey } from '@/i18n/messages'
import { attemptsApi } from '@/app/attempts'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import type { SavedExam } from './api'
import { useExamClock } from './examClock'

const fiveMinutes = 5 * 60_000
const oneMinute = 60_000

export function useExamAttempt(examId: string, attemptId: string) {
  const session = useHostedSession()
  const account = useSignedInAccount()
  const scope = session.grantsKey
  const handoff = usePracticeHandoff()
  const canSubmit = computed(() => canLearn(account.value, 'practice.write'))
  const attempt = shallowRef<SavedExam>()
  const pending = shallowRef<AttemptCommand>()
  const drafts = ref<Record<number, string>>({})
  const expiresAt = ref(0)
  const expiryChecked = ref(false)
  const announcement = ref<MessageKey>()
  const { now, tick, pause, resume } = useExamClock()
  const active = computed(() => attempt.value?.status === 'in_progress')
  const remaining = computed(() => active.value ? Math.max(0, expiresAt.value - now.value) : 0)
  const warning = computed(() => remaining.value === 0 ? 'expired' : remaining.value < oneMinute ? 'urgent'
    : remaining.value < fiveMinutes ? 'low' : 'normal')
  const current = computed(() => attempt.value?.currentQuestion)
  const answerInput = computed(() => current.value ? drafts.value[current.value.position] ?? current.value.selected : null)
  const reviewReady = computed(() => attempt.value?.status === 'completed' && attempt.value.reviewQuestions !== undefined)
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
    if (signal.aborted || session.grantsKey !== scope) return
    adopt(result.attempt)
  }

  function reload() {
    return run(read, 'requestLoadFailed')
  }

  onMounted(() => {
    const started = handoff.take(attemptId)
    if (started) {
      adopt(started.attempt, started.receivedAt)
      if (started.attempt.status === 'completed' && !reviewReady.value) void reload()
    } else {
      void reload()
    }
  })

  watch([active, warning, busy], ([running, level, waiting]) => {
    if (!running) return
    if (level === 'expired') {
      announcement.value = 'examTimeUp'
      if (!waiting && !expiryChecked.value) {
        expiryChecked.value = true
        void reload()
      }
    } else if (level === 'urgent' && !announcedUrgent) {
      announcedUrgent = true
      announcedLow = true
      announcement.value = 'examTimeWarningOne'
    } else if (level === 'low' && !announcedLow) {
      announcedLow = true
      announcement.value = 'examTimeWarningFive'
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
        if (signal.aborted || session.grantsKey !== scope) return
        if (command.action.type === 'answer') delete drafts.value[saved.position]
        adopt(updated)
        if (updated.status === 'completed' && !reviewReady.value) await read(signal)
      } catch (error) {
        if (signal.aborted || session.grantsKey !== scope) return
        if (error instanceof HostedRequestError && error.code === 'attempt_conflict') {
          pending.value = undefined
          if (error.attempt) adopt(error.attempt)
          if (!error.attempt || (error.attempt.status === 'completed' && !reviewReady.value)) await read(signal)
          if (active.value) message.value = 'savedConflict'
          return
        }
        if (error instanceof HostedRequestError && error.status < 500 && error.status !== 429) pending.value = undefined
        throw error
      }
    }, 'savedSaveError')
  }

  function select(answer: string | null) {
    if (current.value) drafts.value[current.value.position] = answer ?? ''
  }

  function answer(option: string) {
    if (current.value && option.trim() !== current.value.selected) {
      return change({ type: 'answer', questionId: current.value.question.id, option: option.trim() })
    }
    if (current.value) delete drafts.value[current.value.position]
  }

  return { attempt, canSubmit, current, answerInput, select, answer, pending, active, remaining, warning, announcement, reviewReady, busy, message, change, reload }
}
