import RBush from 'rbush'
import { z } from 'zod'
import { boardComponents, boardObjectText, languageTag, lessonMacros, stepWords, type BoardMark } from './board-object.ts'
import { boardObject, checkLessonPage, lessonPageOf, type BoardObjectOf, type LearnerObject } from './board-object-schema.ts'
import { itemView, responseFeedback, type Item, type ItemResponse } from './item.ts'
import { narrationClipLimits, workerLimits } from './limits.ts'
import type { Phrase, TimedPhrase } from './lesson-moments.ts'

/**
 * A lesson is a board its author builds up page by page (design/learning.md §5). Each page is one board: its regions,
 * the board objects placed in them (`boardObject('page')`), and the steps that build it. Objects in a `figure` region
 * have a box in percent of the region, so a figure stays exact at any size; objects in a `flow` region stack in order
 * and carry no box. A step
 * applies operations to objects of its page while its narration is said; a step that asks a question waits for the learner's answer.
 * Pages stay on the board as the lesson moves on, side by side in a row. The lesson has no title of its own: it teaches
 * under its lecture's title.
 */
export const lessonSchemaVersion = 1

/**
 * A learner's answers to one question stop at one published revision of a lesson: the Worker records each distinct answer
 * (repeating one changes nothing) up to `perQuestion`, and refuses more (`answer_limit`).
 */
export const lessonAnswerLimits = { perQuestion: 30 } as const

/**
 * A lesson's prepared narration: the clips of each step that has narration, in the order they are said. A step's
 * narration is said in clips of at most `narrationLimits.clipChars`, split between sentences. A clip is named by the
 * SHA-256 (hex) of what decides its audio (the speech provider, model and voice, the lesson's language and the clip's
 * text), so unchanged narration is never synthesized again and identical narration shares a clip.
 */
export type LessonNarration = Record<string, StepNarration>
/** The clips of one step, and when it says the phrases it names, for those whose clips have word times (`lesson-moments.ts`). */
interface StepNarration { clips: string[]; phrases?: TimedPhrase[] }

/** Subrequests one new narration clip takes: reading whether its key is stored, the speech request, and storing it. */
const subrequestsPerClip = 3
/**
 * Subrequests a narration request makes besides its clips: its session, the site's speech setting, the lecture and its
 * pages, the clips already stored, the burst limit, and the batch that claims and names them.
 */
const narrationRequestSubrequests = 14

/**
 * Preparing a lesson's narration. One request synthesizes at most `clipsPerRequest` new clips, what the Free plan's
 * subrequests per request (`workerLimits.subrequests`) leave room for, and answers how many remain; the editor and agents
 * ask again until none do. The text of a request's new clips measures at most `textBytes` in UTF-8, what the longest clip can,
 * as the Worker decodes speech that comes with word times (`workers/tests/cpu-budget.test.ts`). Publishing needs every clip prepared. A clip says at most `clipChars`
 * (`narrationClipLimits`), and `concurrency` speech requests are in flight at once.
 */
export const narrationLimits = {
  clipsPerRequest: Math.floor((workerLimits.subrequests - narrationRequestSubrequests) / subrequestsPerClip),
  clipChars: narrationClipLimits.chars,
  textBytes: narrationClipLimits.chars * 3,
  concurrency: 4,
} as const

/** Pages are drawn at a fixed 16:10 ratio when there is room for it; narrower screens stack their regions. */
export const lessonPageRatio = 16 / 10

/**
 * How the lesson player paces the lesson: a step without a narration clip stays on screen for its reading time
 * (`msPerWord` of its narration, at least `minStepMs`), and the learner plays it at one of `rates`.
 */
export const lessonPlaybackPace = { msPerWord: 380, minStepMs: 2400, rates: [0.75, 1, 1.25, 1.5, 1.75] } as const

/** An object on a lesson page: a board object placed in one of its page's regions. */
const lessonObject = boardObject('page')
const page = lessonPageOf(lessonObject)

/**
 * Pages are saved one at a time. The Worker checks ids against the rest of the lesson when saving.
 */
export const lessonPage = page.superRefine(checkLessonPage)

/** What a lesson says of itself besides its pages: its format's version, its language and its TeX macros. */
const lessonHeader = z.strictObject({
  version: z.literal(lessonSchemaVersion),
  /** The lesson's content language; an object with its own `lang` differs from it. */
  lang: languageTag,
  /** TeX macros for every formula of the lesson (`lessonMacros`). */
  macros: lessonMacros.optional(),
})
export type LessonHeader = z.infer<typeof lessonHeader>

export type LessonObject = z.infer<typeof lessonObject>
export type LessonQuestion = BoardObjectOf<'question', 'page'>
export type LessonPage = z.infer<typeof page>
export type LessonStep = LessonPage['steps'][number]

/** A whole lesson, with ids unique across every page. */
export const lessonDocument = lessonHeader.extend({ pages: z.array(page).min(1) }).superRefine((value, context) => {
  const ids = new Set<string>()
  value.pages.forEach((current, p) => checkLessonPage(current, context, ids, ['pages', p]))
})

export type LessonDocument = z.infer<typeof lessonDocument>

/** A lesson whole again from its header and its pages in order, as they are stored (one row each). */
export const joinLesson = (header: LessonHeader, pages: LessonPage[]): LessonDocument => ({ ...header, pages })
/** A lesson's header and its pages, as they are stored. */
export const splitLesson = ({ pages, ...header }: LessonDocument): { header: LessonHeader; pages: LessonPage[] } => ({ header, pages })

/**
 * A lesson as learners get it: each question shows its item's view, without the key, since the Worker grades every answer
 * (`POST …/lectures/:id/answers`). Everything that plays or reads a lesson takes either form.
 */
export type LearnerLesson = Omit<LessonDocument, 'pages'> & { pages: (Omit<LessonPage, 'objects'> & { objects: LearnerObject<'page'>[] })[] }
type AnyLesson = LessonDocument | LearnerLesson

/** The lesson as learners get it. */
export const learnerLesson = (lesson: LessonDocument): LearnerLesson => ({
  ...lesson,
  pages: lesson.pages.map(current => ({
    ...current, objects: current.objects.map(item => item.kind === 'question' ? { ...item, item: itemView(item.item) } : item),
  })),
})

/** The question of the lesson that a step asks as `id`, or undefined when no step asks one by that id. */
export function lessonQuestion(lesson: LessonDocument, id: string): LessonQuestion | undefined {
  if (!lessonSteps(lesson).some(({ step }) => step.ask === id)) return undefined
  return lessonObjects(lesson).find((item): item is LessonQuestion => item.kind === 'question' && item.id === id)
}

/**
 * A learner's answer to a question stop, as the Worker graded it (`POST …/lectures/:lectureId/answers`): whether it is
 * right, and what the lesson says to it: the feedback of each option chosen, the tutor's judgement of a written answer
 * and, once it is right, the question's explanation. A lesson's feedback is part of what the learner studies, so it does
 * not need `practice.answers`.
 */
export interface LessonAnswer {
  response: ItemResponse
  correct: boolean
  feedback: string[]
}

/**
 * A graded answer to a question stop as the learner reads it: what the lesson says to the response (each chosen option's
 * feedback), the tutor's judgement of a written answer, and once it is right, the explanation.
 */
export function lessonAnswer(item: Item, response: ItemResponse, graded: { correct: boolean; aiFeedback?: string }): LessonAnswer {
  const feedback = [...responseFeedback(item, response), graded.aiFeedback, graded.correct ? item.explanation : undefined]
  return { response, correct: graded.correct, feedback: feedback.filter((text): text is string => !!text) }
}

/** The ids of the questions the lesson's steps ask, in playing order. */
export const lessonQuestionIds = (lesson: AnyLesson) => lessonSteps(lesson).flatMap(({ step }) => step.ask ? [step.ask] : [])

type Box = { x: number; y: number; width: number; height: number }
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
/** Drawings may cross other objects by design (an arrow into a label). */
const drawn = (item: LessonObject) => boardComponents[item.kind].family === 'drawing'

/** A save answers at most `warnings` layout warnings, the first found: enough to fix and save again, and bounded work. */
const lessonLayoutLimits = { warnings: 20 } as const

/** An object on the board with its box, as a region's index of what is on the board holds it. */
type Placed = { minX: number; minY: number; maxX: number; maxY: number; box: Box; id: string }

/**
 * Layout warnings a valid lesson can still have, by id, up to `lessonLayoutLimits.warnings`: regions of one page that
 * overlap, and objects of one figure region whose boxes overlap while both are on the board. Only overlaps between
 * objects that are not drawings count. Each region keeps what is on its board in a spatial index (rbush), so an object
 * added is checked against those near it alone, however many objects a page has.
 */
export function lessonLayoutWarnings(lesson: LessonDocument) {
  const warnings: { ids: [string, string]; message: string }[] = []
  const full = () => warnings.length >= lessonLayoutLimits.warnings
  for (const current of lesson.pages) {
    current.regions.forEach((a, i) => current.regions.slice(i + 1).forEach(b => {
      if (!full() && overlaps(a.box, b.box)) warnings.push({ ids: [a.id, b.id], message: 'These regions overlap' })
    }))
    const byId = new Map(current.objects.map(item => [item.id, item]))
    const regions = new Map<string, RBush<Placed>>()
    const placed = new Map<string, Placed>()
    const reported = new Set<string>()
    for (const item of current.steps) {
      for (const action of item.ops) {
        if (full()) return warnings
        const shown = placed.get(action.id)
        if (action.op === 'erase' && shown) {
          regions.get(byId.get(action.id)!.region)!.remove(shown)
          placed.delete(action.id)
        }
        const added = byId.get(action.id)
        if (action.op !== 'add' || shown || !added?.box || drawn(added)) continue
        const { box } = added
        const entry = { minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + box.height, box, id: added.id }
        const index = regions.get(added.region) ?? regions.set(added.region, new RBush<Placed>()).get(added.region)!
        for (const other of index.search(entry)) {
          const pair = [added.id, other.id].sort().join(' ')
          if (!overlaps(other.box, box) || reported.has(pair)) continue
          reported.add(pair)
          warnings.push({ ids: [other.id, added.id], message: 'These objects overlap on the board' })
          if (full()) return warnings
        }
        index.insert(entry)
        placed.set(added.id, entry)
      }
    }
  }
  return warnings
}

export type LessonLayoutWarning = ReturnType<typeof lessonLayoutWarnings>[number]

/** A step in the order the lesson plays it, with its page and its place on that page (from 1). */
export interface LessonPlayStep { step: LessonStep; page: string; number: number; count: number }

/** Every step of the lesson in playing order: each page's steps in turn. */
export const lessonSteps = (lesson: AnyLesson): LessonPlayStep[] =>
  lesson.pages.flatMap(current => current.steps.map((step, index) => ({ step, page: current.id, number: index + 1, count: current.steps.length })))

/** The board after the first `applied` steps: what is on it, what is marked, and what the last step added. */
export interface LessonBoardState {
  applied: number
  visible: string[]
  /** Each marked object's marks, each on the whole object or on one of its named parts. */
  marks: Record<string, { mark: BoardMark; part?: string }[]>
  /** Objects the last applied step added, which the player draws in. */
  fresh: string[]
  /** The page of the last applied step (the first page before any); the player keeps it in view. */
  page: string
}

/** The board after the first `applied` steps of `lesson` (0 is the empty board). Earlier pages stay as they were left. */
export const lessonBoardAt = (lesson: AnyLesson, applied: number): LessonBoardState =>
  boardAfterSteps(lessonSteps(lesson).map(({ step, page }) => ({ page, ops: step.ops })), applied, lesson.pages[0]!.id)

/**
 * `lessonBoardAt` from the lesson's steps alone, in playing order, each with its page's id and its actions, as the Worker
 * reads them without their pages; `first` is the lesson's first page.
 */
export function boardAfterSteps(steps: readonly { page: string; ops: LessonStep['ops'] }[], applied: number, first: string): LessonBoardState {
  const visible = new Set<string>()
  const marks: LessonBoardState['marks'] = {}
  let fresh: string[] = []
  let current = first
  for (const { ops, page } of steps.slice(0, applied)) {
    fresh = []
    current = page
    for (const action of ops) {
      if (action.op === 'add') { visible.add(action.id); fresh.push(action.id) }
      if (action.op === 'erase') { visible.delete(action.id); delete marks[action.id] }
      if (action.op === 'emphasize') {
        const mark = { mark: action.mark, ...action.part && { part: action.part } }
        const kept = (marks[action.id] ?? []).filter(item => item.mark !== mark.mark || item.part !== mark.part)
        marks[action.id] = [...kept, mark]
      }
    }
  }
  return { applied, visible: [...visible], marks, fresh, page: current }
}

/**
 * How many steps the learner can reach: every step up to and including the first that asks a question they have not
 * answered correctly, or all of them.
 */
export const lessonReachable = (lesson: AnyLesson, solved: (question: string) => boolean) =>
  reachableSteps(lessonSteps(lesson).map(({ step }) => step), solved)

/** `lessonReachable` of a lesson's steps alone, in playing order, as the Worker reads them without their pages. */
export function reachableSteps(steps: readonly { ask?: string | null }[], solved: (question: string) => boolean) {
  const blocked = steps.findIndex(step => step.ask && !solved(step.ask))
  return blocked === -1 ? steps.length : blocked + 1
}

/**
 * How many steps of a page the learner reaches: of its `steps` steps, those among the lesson's first `reachable`
 * (`lessonReachable`) once the pages before it hold `before` steps. The tutor reads a lesson a page at a time this far
 * (`lessonPageText`), so nothing past a question stop the learner has not answered reaches it.
 */
export const reachedOnPage = (steps: number, before: number, reachable: number) => Math.min(steps, Math.max(0, reachable - before))

/** The tutor reads a question's prompt without its choices until the learner answers it correctly. */
export const tutorLessonText = (object: LessonObject | LearnerObject<'page'>, solved: boolean) =>
  object.kind === 'question' && !solved ? object.item.prompt : boardObjectText(object)

/** A page's first `steps` steps as text in the order they build it, each step's words (`stepWords`) followed by what it adds. */
export function lessonPageText(page: AnyLesson['pages'][number], steps: number, solved: readonly string[] = []): string {
  const byId = new Map<string, LessonObject | LearnerObject<'page'>>(page.objects.map(item => [item.id, item]))
  return page.steps.slice(0, steps).map(item => [
    stepWords(item),
    ...item.ops.filter(action => action.op === 'add').map(action => tutorLessonText(byId.get(action.id)!, solved.includes(action.id))).filter(Boolean),
  ].filter(Boolean).join('\n')).join('\n\n')
}

/** A page the tutor taught on the board, as a lesson of one page, which the player plays like any lesson. */
export const taughtLesson = ({ lang, macros, page: taught }: BoardObjectOf<'lesson', 'board'>): LessonDocument =>
  ({ version: lessonSchemaVersion, lang, ...macros && { macros }, pages: [taught] })

/** Every object of the lesson, page by page. */
export function lessonObjects(lesson: LessonDocument): LessonObject[]
export function lessonObjects(lesson: AnyLesson): (LessonObject | LearnerObject<'page'>)[]
export function lessonObjects(lesson: AnyLesson) {
  return lesson.pages.flatMap((current: { objects: (LessonObject | LearnerObject<'page'>)[] }) => current.objects)
}

/** The phrases of its narration a step times by, in its operations and cues. */
export function stepPhrases({ ops, cues = [] }: Pick<LessonStep, 'ops' | 'cues'>): Phrase[] {
  const moments = [...ops.map(op => op.at), ...cues.flatMap(cue => 'until' in cue ? [cue.at, cue.until] : [cue.at])]
  return moments.filter((moment): moment is Phrase => typeof moment === 'object')
}
