import { onBeforeUnmount, ref } from 'vue'
import { useEventListener, watchDebounced } from '@vueuse/core'
import { autosaveDelayMs, lessonQuestionIds, type LearningLecture, type LessonPosition } from '@testready/shared'
import { useRequestTask } from '@/app/requests/useRequestTask'
import type { LessonPlayback } from '@/lesson/player/useLessonPlayback'
import { studyApi } from '../studyApi'

/**
 * Keeps the learner's place in a lesson: saved a moment after it changes or a question is
 * answered, one request at a time, and at once when they leave the page or the tab. `completed` turns true when they reach the end with every question answered.
 */
export function usePlace(lecture: LearningLecture, position: LessonPosition | null, playback: LessonPlayback, wasCompleted: boolean) {
  const { learningId, id, revision, lesson } = lecture
  const completed = ref(wasCompleted)
  const task = useRequestTask()
  let saved = position?.step ?? 0
  const questions = lessonQuestionIds(lesson)
  const finished = (step: number) => step === playback.total.value && questions.every(question => playback.solved.value.includes(question))

  /** What the Worker has yet to hear: another step, or that the last one's questions are answered now. */
  const due = () => playback.applied.value !== saved || (!completed.value && finished(saved))
  async function send(leaving: boolean, signal: AbortSignal) {
    const step = playback.applied.value
    const done = finished(step)
    await studyApi.savePlace(learningId, id, revision, step, leaving, signal)
    if (signal.aborted) return
    saved = step
    completed.value ||= done
  }
  function save() {
    if (!due() || task.busy.value) return
    void task.run(signal => send(false, signal), 'savedSaveError').then(() => { if (!task.message.value) save() })
  }
  /** The step being saved as they leave, which a page may say more than once. */
  let leaving: number | undefined
  /** Nothing waits for this answer when the page goes away. One that is come back to finds it saved, or saves it then. */
  function saveLeaving() {
    const step = playback.applied.value
    if (!due() || leaving === step) return
    leaving = step
    void send(true, new AbortController().signal).catch(() => {}).finally(() => { leaving = undefined })
  }
  watchDebounced([playback.applied, playback.solved], save, { debounce: autosaveDelayMs })
  useEventListener(window, 'pagehide', saveLeaving)
  useEventListener(document, 'visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveLeaving()
    else if (leaving === undefined) save()
  })
  onBeforeUnmount(saveLeaving)

  return { completed, message: task.message, failure: task.failure }
}
