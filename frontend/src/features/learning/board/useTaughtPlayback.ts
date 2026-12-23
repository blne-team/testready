import { computed, onBeforeUnmount, type Ref } from 'vue'
import { isLocale, learnerLesson, taughtLesson, type BoardObjectOf } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { canReadAloud, speechClips } from '@/tutor/speech'
import type { StepAudio } from '../lesson/useStepClock'
import { useLessonPlayback, provideLessonPlayback } from '../lesson/useLessonPlayback'
import { provideLessonMacros } from '../objects/lessonMath'

/** Each view of a taught page has its own playhead. Only the active player owns speech. */
export function useTaughtPlayback(item: Readonly<Ref<BoardObjectOf<'lesson', 'board'>>>, proposed: boolean) {
  const session = useHostedSession()
  const lesson = computed(() => learnerLesson(taughtLesson(item.value)))
  provideLessonMacros(() => item.value.macros)

  /** Each step's spoken narration, its clips fetched once while the page is on the board. */
  const spoken = new Map<string, string[]>()
  const speechLocale = computed(() => isLocale(item.value.lang) && canReadAloud(session.account, session.siteAi.capabilities) ? item.value.lang : undefined)
  const revoke = (urls: string[]) => urls.forEach(url => URL.revokeObjectURL(url))
  const audio: StepAudio = async (step, signal) => {
    const locale = speechLocale.value
    if (!locale || !step.say) return undefined
    const key = `${locale}\n${step.say}`
    const cached = spoken.get(key)
    if (cached) return cached
    const clips = await speechClips(step.say, locale, signal)
    if (signal.aborted) {
      revoke(clips)
      return undefined
    }
    spoken.set(key, clips)
    return clips
  }
  onBeforeUnmount(() => spoken.forEach(revoke))

  const playback = useLessonPlayback(lesson, { audio, start: { step: proposed ? 1 : item.value.page.steps.length, answers: {} } })
  provideLessonPlayback(playback)
  return { playback, page: computed(() => lesson.value.pages[0]!) }
}
