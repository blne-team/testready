import { computed, inject, provide, ref, shallowReactive, type InjectionKey, type Ref } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'
import {
  lessonScene, lessonReachable,
  type LessonInput, type ItemResponse, type LearnerLesson, type LessonAnswer, type LessonNarration, type LessonPosition,
} from '@testready/shared'
import { useStepClock, type StepAudio } from './useStepClock'

/** Checks an answer to a question stop: the Worker grades a learner's; an author's preview checks it against the draft. */
type CheckAnswer = (question: string, response: ItemResponse) => Promise<LessonAnswer>

interface LessonPlaybackOptions {
  audio: StepAudio
  /** The lesson's prepared narration, which knows when its steps say the phrases they name; those without a time are estimated. */
  narration?: () => LessonNarration | null
  check?: CheckAnswer
  start?: LessonPosition | null
  /** The lesson as a picture: every step stays at this position (0 its start, 1 its end), and what moves by itself rests. */
  still?: number
}

/** The speed the learner chose, kept for every lesson they open in this tab. */
const rate = ref<number>(1)

/**
 * Plays a lesson page by page and step by step. The learner leads: Next puts one more step on the board and voices it,
 * Previous takes the last one back, and Play goes on by itself, each step after its
 * narration (`audio`), or its reading time when it has none. Every way forward stops at a question until it is
 * answered: `answer` sends a response to `check`, one at a time, and keeps each question's latest answer (`answers`); a
 * right one answers the question. What a step times appears and moves as it is said (`stage`, `frame`); Next while it is
 * under way finishes the step, and goes on when it can. `applied` is how many steps are on the board; a lesson opens where the learner left it
 * (`start`, with the questions they answered), and `applied` is where they are, to save.
 */
export function useLessonPlayback(lesson: Ref<LearnerLesson>, { audio, narration, check, start, still }: LessonPlaybackOptions) {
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
  /** Play stopped at a question, and goes on once it is answered. */
  let resume = false
  // Next and Replay also run the clock, but only Play continues to the following step.
  let continuous = false
  /** The step shows as it ends, though its narration is not over (`settle`). */
  const whole = ref(false)

  const scene = computed(() => lessonScene(lesson.value, narration?.()))
  const steps = computed(() => scene.value.steps)
  const reduced = usePreferredReducedMotion()
  const overrides = shallowReactive(new Map<string, LessonInput>())
  const frame = computed(() => scene.value.at(applied.value, () => still ?? (whole.value || reduced.value === 'reduce' ? 1 : clock.progress.value), overrides))
  const happened = computed(() => frame.value.happened())
  /** What the step's operations have done so far. */
  const stage = computed(() => frame.value.stage(happened.value))
  const unfinished = computed(() => frame.value.unfinished())
  /** What the step points at. Once the learner moves things themself, the whole page counts again. */
  const focus = computed(() => overrides.size ? undefined : frame.value.focus())
  const total = computed(() => steps.value.length)
  const reachable = computed(() => lessonReachable(lesson.value, id => solved.value.includes(id)))
  const canGoOn = computed(() => applied.value < reachable.value || unfinished.value)
  const board = computed(() => frame.value.board)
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

  const clock = useStepClock(audio, rate, {
    interrupted: pause,
    failed() {
      failed.value = true
      playing.value = false
    },
    ended() {
      if (!playing.value) return
      if (continuous && applied.value < reachable.value) return go(applied.value + 1, true)
      playing.value = false
      resume = continuous && waiting.value
    },
  }, () => reduced.value !== 'reduce')

  function interact(id: string, input: LessonInput) {
    if (!frame.value.accepts(id, input)) return
    pause()
    overrides.set(id, input)
  }

  /** Sets the control called `name` to where it stands for `quantity`; whether there is such a control. */
  function setQuantity(name: string, quantity: number) {
    const position = frame.value.positionFor(name, quantity)
    if (position === undefined) return false
    interact(name, position)
    return true
  }

  function voice(continueStep = false) {
    overrides.clear()
    if (!continueStep) whole.value = false
    failed.value = false
    if (!step.value) return
    playing.value = true
    clock.start(step.value, continueStep)
  }

  /** Puts the first `count` steps on the board, as far as the learner can reach, and says the last when `speak`. */
  function go(count: number, speak: boolean) {
    resume = false
    failed.value = false
    applied.value = Math.max(0, Math.min(count, reachable.value))
    if (speak) voice()
    else {
      overrides.clear()
      whole.value = false
      clock.reset()
    }
  }

  function play() {
    failed.value = false
    continuous = true
    if (applied.value === 0 || (applied.value === total.value && !clock.paused())) go(applied.value === total.value ? 1 : applied.value + 1, true)
    else voice(true)
  }

  function pause() {
    playing.value = false
    continuous = false
    clock.pause()
  }

  /** Pauses with the step shown as it ends, for the learner and the tutor to talk about; Play says the rest of it. */
  function settle() {
    pause()
    whole.value = true
  }

  /** One more step on the board, said once; where the learner can go no further yet, the rest of this one. */
  function next() {
    const further = applied.value < reachable.value
    if (!further && !unfinished.value) return
    const wasPlaying = continuous && playing.value
    continuous = false
    if (further) return go(applied.value + 1, true)
    playing.value = false
    go(applied.value, false)
    resume = wasPlaying && waiting.value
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
      const wasPlaying = resume || (continuous && playing.value)
      answers.value = { ...answers.value, [question]: result }
      if (!held) return
      continuous = wasPlaying
      go(applied.value + 1, true)
    } catch {
      checkFailed.value = question
    } finally {
      checking.value = undefined
    }
  }

  function setRate(value: number) {
    rate.value = value
  }

  return {
    applied, playing, failed, answers, solved, checking, checkFailed, settled, asking, total, reachable, canGoOn, board, stage, focus, current, step, pages, pageStarts,
    frame, interact, setQuantity, exploring: computed(() => overrides.size > 0),
    resetControl: (id: string) => overrides.delete(id), hasOverride: (id: string) => overrides.has(id),
    still: still !== undefined, rate, captions, play, pause, settle, next, previous, seek, answer, setRate, replay: () => voice(),
  }
}

export type LessonPlayback = ReturnType<typeof useLessonPlayback>

const playbackKey: InjectionKey<LessonPlayback> = Symbol('lessonPlayback')

/** Each page reads its own timeline, even when a taught page sits on a lecture. */
export const provideLessonPlayback = (playback: LessonPlayback) => provide(playbackKey, playback)

/** Shared by questions and timed objects in a lesson. */
export function useActiveLesson() {
  const playback = inject(playbackKey)
  if (!playback) throw new Error('A lesson page needs its playback')
  return playback
}
