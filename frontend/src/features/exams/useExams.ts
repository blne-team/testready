import { computed, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { canLearn, newId, type LearnerExam, type SavedAttempt } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import { useHostedSession } from '@/app/session'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useRequestTask } from '@/app/useRequestTask'
import { examsApi } from './api'
import { useExamClock } from './examClock'

export function useExams() {
  const session = useHostedSession()
  const account = useSignedInAccount()
  const scope = session.grantsKey
  const router = useRouter()
  const handoff = usePracticeHandoff()
  const canStart = computed(() => canLearn(account.value, 'practice.write'))
  const exams = shallowRef<LearnerExam[]>()
  /** When each in-progress attempt's time runs out, on the `performance.now()` clock, from the list's `remainingMs`. */
  const expiresAt = ref<Record<string, number>>({})
  const { now, tick, resume, pause } = useExamClock()
  const read = useRequestTask()
  const start = useRequestTask()
  const confirming = ref<LearnerExam | null>(null)
  const startIds = new Map<string, string>()
  const current = (signal: AbortSignal) => !signal.aborted && session.grantsKey === scope

  async function load(signal: AbortSignal) {
    const result = await examsApi.list(signal)
    if (!current(signal)) return
    const receivedAt = performance.now()
    exams.value = result.exams
    expiresAt.value = Object.fromEntries(result.exams.flatMap(({ latestAttempt: latest }) =>
      latest?.status === 'in_progress' ? [[latest.id, receivedAt + latest.remainingMs]] : []))
    tick()
    if (Object.keys(expiresAt.value).length) resume()
    else pause()
  }

  const refresh = () => read.run(load, 'requestLoadFailed')
  onMounted(refresh)

  function confirm(exam: LearnerExam) {
    start.message.value = null
    confirming.value = exam
  }

  function startExam() {
    const exam = confirming.value
    if (!exam || !canStart.value || start.busy.value) return
    const key = `${exam.id}:${exam.revision}`
    const id = startIds.get(key) ?? newId()
    startIds.set(key, id)
    return start.run(async signal => {
      let attempt: SavedAttempt
      try {
        attempt = (await examsApi.start(exam.id, id, exam.revision, signal)).attempt
      } catch (error) {
        if (!(error instanceof HostedRequestError) || !current(signal)) throw error
        if (error.code === 'exam_changed') {
          confirming.value = null
          startIds.delete(key)
          void refresh()
          throw error
        }
        if (error.code !== 'attempt_conflict') throw error
        if (!error.attempt) {
          confirming.value = null
          startIds.delete(key)
          start.message.value = 'examStartConflict'
          void refresh()
          return
        }
        attempt = error.attempt
      }
      if (!current(signal)) return
      handoff.remember(attempt)
      await router.push({ name: 'exam-attempt', params: { examId: exam.id, attemptId: attempt.id } })
    }, 'savedSaveError')
  }

  return { exams, expiresAt, now, read, start, canStart, confirming, confirm, refresh, startExam }
}
