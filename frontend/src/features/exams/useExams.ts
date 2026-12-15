import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { canLearn, newId, type LearnerExam } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { usePagedList } from '@/app/paging'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useRequestTask } from '@/app/useRequestTask'
import { examsApi } from './api'
import { useExamClock } from './examClock'

export function useExams() {
  const account = useSignedInAccount()
  const router = useRouter()
  const handoff = usePracticeHandoff()
  const canStart = computed(() => canLearn(account.value, 'practice.write'))
  /** When each in-progress attempt's time runs out, on the `performance.now()` clock, from the list's `remainingMs`. */
  const expiresAt = ref<Record<string, number>>({})
  const { now, tick, resume, pause } = useExamClock()
  const read = useRequestTask()
  const start = useRequestTask()
  const confirming = ref<LearnerExam | null>(null)
  const startIds = new Map<string, string>()

  /** The exams listed so far, a page at a time, each with its in-progress attempt's deadline. */
  const { rows: exams, cursor, load: refresh, more } = usePagedList('exams', examsApi.list, {
    task: read,
    onPage(page, appended) {
      const receivedAt = performance.now()
      expiresAt.value = {
        ...appended ? expiresAt.value : {},
        ...Object.fromEntries(page.exams.flatMap(({ latestAttempt: latest }) =>
          latest?.status === 'in_progress' ? [[latest.id, receivedAt + latest.remainingMs]] : [])),
      }
      tick()
      if (Object.keys(expiresAt.value).length) resume()
      else pause()
    },
  })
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
      try {
        const { attempt } = await examsApi.start(exam.id, id, exam.revision, signal)
        if (signal.aborted) return
        handoff.remember(attempt)
      } catch (error) {
        if (signal.aborted || !(error instanceof HostedRequestError) ||
          (error.code !== 'exam_changed' && error.code !== 'attempt_conflict')) throw error
        confirming.value = null
        startIds.delete(key)
        void refresh()
        if (error.code === 'exam_changed') throw error
        start.message.value = 'examStartConflict'
        return
      }
      startIds.delete(key)
      await router.push({ name: 'exam-attempt', params: { examId: exam.id, attemptId: id } })
    }, 'savedSaveError')
  }

  return { exams, cursor, expiresAt, now, read, start, canStart, confirming, confirm, refresh, more, startExam }
}
