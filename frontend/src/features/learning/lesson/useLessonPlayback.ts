import { computed, inject, onScopeDispose, provide, ref, type InjectionKey, type Ref } from 'vue'
import {
  lessonBoardAt, lessonPlaybackPace, lessonReachable, lessonSteps, type ItemResponse, type LearnerLesson, type LessonAnswer, type LessonPosition,
  type LessonPlayStep,
} from '@testready/shared'
import { claimSpeech, type SpeechClaim } from '@/ui/speechOutput'

/** Checks an answer to a question stop: the Worker grades a learner's; an author's preview checks it against the draft. */
export type CheckAnswer = (question: string, response: ItemResponse) => Promise<LessonAnswer>

/**
 * Where a step's narration plays from, the clips it is said in, in order: a lecture's prepared clips, or speech the site
 * synthesizes for a page the tutor taught; undefined when it has none, and the step shows for its reading time.
 */
type StepSources = readonly string[] | undefined
export type StepAudio = (step: LessonPlayStep['step'], signal: AbortSignal) => StepSources | Promise<StepSources>

/** The speed the learner chose, kept for every lesson they open in this tab. */
const rate = ref<number>(1)

/**
 * Plays a lesson page by page and step by step. The learner leads: Next puts one more step on the board and voices it,
 * Previous takes the last one back, and Play goes on by itself, each step after its
 * narration (`audio`), or its reading time when it has none. Every way forward stops at a question until it is
 * answered: `answer` sends a response to `check`, one at a time, and keeps each question's latest answer (`answers`); a
 * right one answers the question. `applied` is how many steps are on the board; a lesson opens where the learner left it
 * (`start`, with the questions they answered), and `applied` is where they are, to save.
 */
export function useLessonPlayback(lesson: Ref<LearnerLesson>, audio: StepAudio, check: CheckAnswer | undefined, start?: LessonPosition | null) {
  const answers = ref<Record<string, LessonAnswer>>({ ...start?.answers })
  const solved = computed(() => Object.keys(answers.value).filter(id => answers.value[id]!.correct))
  /** The question whose answer is being checked, and the one whose last check failed. */
  const checking = ref<string>()
  const checkFailed = ref<string>()
  const applied = ref(Math.min(start?.step ?? 0, lessonReachable(lesson.value, id => solved.value.includes(id))))
  const playing = ref(false)
  const failed = ref(false)
  /** Whether what each step says shows as a subtitle over the lesson. */
  const captions = ref(true)
  /** The page's speech output while a step is being said, which another player or the microphone takes back (`speechOutput`). */
  let speech: SpeechClaim | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The narration being fetched for the step on the board, which moving on abandons. */
  let fetching: AbortController | undefined
  /** Play stopped at a question, and goes on once it is answered. */
  let resume = false

  const steps = computed(() => lessonSteps(lesson.value))
  const total = computed(() => steps.value.length)
  const reachable = computed(() => lessonReachable(lesson.value, id => solved.value.includes(id)))
  const board = computed(() => lessonBoardAt(lesson.value, applied.value))
  /** The step on the board last, with its page and its place on the page; before the first, step 0 of the first page. */
  const current = computed(() => applied.value ? steps.value[applied.value - 1] : steps.value[0] && { ...steps.value[0], number: 0 })
  const step = computed(() => applied.value ? current.value?.step : undefined)
  const pages = computed(() => lesson.value.pages.map(page => page.id))
  /** Where each page after the first begins on the timeline: the number of steps before its first step. */
  const pageStarts = computed(() => steps.value.flatMap(({ page }, index) => index && page !== steps.value[index - 1]!.page ? [index] : []))
  /** Questions the lesson has gone past, answered: a teacher leaves only their answer on the board. */
  const settled = computed(() => steps.value.flatMap(({ step }, index) =>
    step.ask && solved.value.includes(step.ask) && applied.value > index + 1 ? [step.ask] : []))
  /** The lesson waits at a question the learner has not answered yet. */
  const waiting = computed(() => applied.value > 0 && applied.value === reachable.value && applied.value < total.value)
  /** The question the lesson waits on, which asks the learner for its answer where it stands on the board. */
  const asking = computed(() => waiting.value ? step.value?.ask : undefined)

  function stopSound() {
    clearTimeout(timer)
    fetching?.abort()
    speech?.release()
    speech = undefined
  }

  function fail() {
    failed.value = true
    playing.value = false
  }

  /** Says the step on the board; while playing, the next step follows when it is said. */
  function voice() {
    stopSound()
    const now = step.value
    if (!now) return
    // Saying a step takes the page's speech output, which pauses the lesson when another player or the microphone takes it.
    const claim = speech = claimSpeech(pause)
    const after = () => {
      if (!playing.value) return
      if (applied.value < reachable.value) return go(applied.value + 1, true)
      playing.value = false
      resume = waiting.value
    }
    const read = () => {
      if (!playing.value) return
      const words = now.say.split(/\s+/).filter(Boolean).length
      timer = setTimeout(after, Math.max(lessonPlaybackPace.minStepMs, words * lessonPlaybackPace.msPerWord) / rate.value)
    }
    // A step's clips play one after another in the page's one speech output; the step is said once the last has played.
    const speak = (sources: StepSources, index = 0): void => {
      if (!sources?.length) return read()
      const ended = index + 1 < sources.length ? () => speak(sources, index + 1) : after
      claim.play(sources[index]!, rate.value, { ended, failed: fail })
    }
    const controller = fetching = new AbortController()
    const source = audio(now, controller.signal)
    if (!(source instanceof Promise)) return speak(source)
    source.then(found => { if (!controller.signal.aborted) speak(found) }, () => { if (!controller.signal.aborted) fail() })
  }

  /** Puts the first `count` steps on the board, as far as the learner can reach, and says the last when `speak`. */
  function go(count: number, speak: boolean) {
    resume = false
    applied.value = Math.max(0, Math.min(count, reachable.value))
    if (speak) voice()
    else stopSound()
  }

  function play() {
    failed.value = false
    playing.value = true
    if (applied.value === 0 || applied.value === total.value) go(applied.value === total.value ? 1 : applied.value + 1, true)
    else voice()
  }

  function pause() {
    playing.value = false
    stopSound()
  }

  /** One more step on the board, said once. */
  function next() {
    playing.value = false
    failed.value = false
    if (applied.value < reachable.value) go(applied.value + 1, true)
  }

  /** The last step taken back off the board. */
  function previous() {
    pause()
    go(applied.value - 1, false)
  }

  /** Moves to a step without saying it, as the timeline does. */
  function seek(count: number) {
    pause()
    go(count, false)
  }

  /**
   * Checks the learner's answer to question `question` and keeps it as its latest. A right answer answers it: when the
   * lesson was waiting for it, the next step goes on the board and is said, and play goes on if it had stopped there.
   */
  async function answer(question: string, response: ItemResponse) {
    if (!check || checking.value || solved.value.includes(question)) return
    checking.value = question
    checkFailed.value = undefined
    try {
      const result = await check(question, response)
      const held = result.correct && waiting.value && step.value?.ask === question
      const wasPlaying = resume
      answers.value = { ...answers.value, [question]: result }
      if (!held) return
      playing.value = wasPlaying
      go(applied.value + 1, true)
    } catch {
      checkFailed.value = question
    } finally {
      checking.value = undefined
    }
  }

  function setRate(value: number) {
    rate.value = value
    speech?.setRate(value)
  }

  onScopeDispose(stopSound)
  return {
    applied, playing, failed, answers, solved, checking, checkFailed, settled, asking, total, reachable, board, current, step, pages, pageStarts,
    rate, captions, play, pause, next, previous, seek, answer, setRate, replay: () => voice(),
  }
}

export type LessonPlayback = ReturnType<typeof useLessonPlayback>

const playbackKey: InjectionKey<LessonPlayback> = Symbol('lessonPlayback')

/** Gives the questions of a lesson's board its playback, which they answer through and show their state from. */
export const provideLessonPlayback = (playback: LessonPlayback) => provide(playbackKey, playback)

/** The playback of the lesson whose question this is; a question sits only on a lesson's page. */
export function useLessonQuestions() {
  const playback = inject(playbackKey)
  if (!playback) throw new Error('A lesson question needs its lesson playback')
  return playback
}
