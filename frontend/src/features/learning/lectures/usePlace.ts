import { onBeforeUnmount, ref } from 'vue'
import { useEventListener, watchDebounced } from '@vueuse/core'
import { autosaveDelayMs, lessonQuestionIds, type LearningLecture, type LessonPosition } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import type { LessonPlayback } from '../lesson/useLessonPlayback'
import { studyApi } from '../studyApi'

/**
 * Keeps the learner's place in a lesson: saved a moment after it changes, one request at a time, and at once when they
 * leave the page or the tab. `completed` turns true when they reach the end with every question answered.
 */
export function usePlace(lecture: LearningLecture, position: LessonPosition | null, playback: LessonPlayback, wasCompleted: boolean) {
  const { learningId, id, revision, lesson } = lecture
  const completed = ref(wasCompleted)
  const task = useRequestTask()
  let saved = position?.step ?? 0
  const questions = lessonQuestionIds(lesson)
  const finished = (step: number) => step === playback.total.value && questions.every(question => playback.solved.value.includes(question))

  function save() {
    const step = playback.applied.value
    if (step === saved || task.busy.value) return
    void task.run(async signal => {
      await studyApi.savePlace(learningId, id, revision, step, false, signal)
      if (signal.aborted) return
      saved = step
      completed.value ||= finished(step)
    }, 'savedSaveError').then(() => { if (!task.message.value) save() })
  }
  /** Nothing waits for this answer: the page is going away. */
  function saveLeaving() {
    const step = playback.applied.value
    if (step === saved) return
    saved = step
    void studyApi.savePlace(learningId, id, revision, step, true, new AbortController().signal).catch(() => {})
  }
  watchDebounced(playback.applied, save, { debounce: autosaveDelayMs })
  useEventListener(window, 'pagehide', saveLeaving)
  useEventListener(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') saveLeaving() })
  onBeforeUnmount(saveLeaving)

  return { completed, message: task.message, failure: task.failure }
}
