import RBush from 'rbush'
import { boardComponents, boardObjectText } from '../board/board-object.ts'
import type { Item } from '../questions/item.ts'
import { spokenLength } from './lesson-moments.ts'
import type { LessonDocument, LessonObject, LessonPage } from './lesson.ts'

/**
 * What a lesson that is valid can still do better, found from its data alone (design/lesson-presentation.md): each problem
 * names a page, its objects and the step it shows in, and says what to do about it. The editor and agents get the same
 * answer. None stops a save or a publication.
 */
export type LessonCheckCode =
  'regions_overlap' | 'objects_overlap' | 'object_unused' | 'crowded_moment' | 'still_narration' | 'text_repeats_voice' | 'text_brief' | 'answer_shown'
export interface LessonProblem {
  code: LessonCheckCode
  page: string
  step?: string
  /** The objects it is about, or the regions. */
  objects: string[]
  message: string
}

/** At most `together` objects with words appear at one moment. */
export const lessonCheckLimits = { together: 6 } as const

/**
 * The checks' measures. Lengths are in letters as a voice takes them (`spokenLength`), about fifteen a second: a step may
 * say `stillLength` with nothing new to look at; text of `passageLength` and more is a passage, which repeats the voice
 * when it shares `repeatedShare` of its letter groups with it, and which is read `readingPace` times as fast as it is said.
 * An answer holds `problems` of them, the first found.
 */
const checks = { problems: 30, stillLength: 450, passageLength: 60, repeatedShare: 0.8, readingPace: 1.5, together: lessonCheckLimits.together } as const

type Box = { x: number; y: number; width: number; height: number }
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
/** Drawings may cross other objects by design (an arrow into a label). */
const drawn = (item: LessonObject) => boardComponents[item.kind].family === 'drawing'
const worded: ReadonlySet<LessonObject['kind']> = new Set(['heading', 'text', 'label', 'callout', 'readout', 'question'])

/** `text` as letters and digits alone, without the commands of its formulas, to compare what two texts say. */
const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\\[a-z]+(?:\{[a-z]+=[^}]*\})?/g, '').replace(/[^\p{L}\p{N}]/gu, '')
const groups = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 2) }, (_, index) => text.slice(index, index + 3)))

/** An object on the board with its box, as a region's index of what is on the board holds it. */
type Placed = { minX: number; minY: number; maxX: number; maxY: number; box: Box; id: string }

/**
 * Objects of one figure region whose boxes overlap while both are on the board, a pair once, and only between objects that
 * are not drawings, nor two illustrations, which an author lays over each other to move one within the other. Each region keeps what is on its board in a spatial index (rbush), so an object added is checked
 * against those near it alone, however many objects a page has.
 */
function* overlappingObjects(page: LessonPage, byId: ReadonlyMap<string, LessonObject>): Generator<Omit<LessonProblem, 'page'>> {
  const regions = new Map<string, RBush<Placed>>()
  const placed = new Map<string, Placed>()
  const reported = new Set<string>()
  for (const step of page.steps) {
    for (const action of step.ops) {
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
        if (!overlaps(other.box, box) || reported.has(pair) || (added.kind === 'illustration' && byId.get(other.id)!.kind === 'illustration')) continue
        reported.add(pair)
        yield { code: 'objects_overlap', step: step.id, objects: [other.id, added.id], message: 'These objects overlap: move or resize one, or erase the first before adding the second' }
      }
      index.insert(entry)
      placed.set(added.id, entry)
    }
  }
}

/** The answers `item` accepts and, for a choice, those it does not, as compared by `plain`. */
function answersOf({ interaction }: Item) {
  if (interaction.kind === 'choice') {
    const texts = (correct: boolean) => interaction.options.filter(option => option.correct === correct).map(option => plain(option.text))
    return { right: texts(true), wrong: texts(false) }
  }
  return { right: interaction.kind === 'textEntry' ? interaction.blanks.flatMap(blank => blank.accepted.map(plain)) : [], wrong: [] }
}
/** Whether an answer says enough to be recognised in other words: a number, or a word longer than yes, no or true. */
const telling = (answer: string) => answer.length > 4 || (answer.length > 1 && /\p{N}|\p{Script=Han}/u.test(answer))

function* pageProblems(page: LessonPage): Generator<Omit<LessonProblem, 'page'>> {
  const byId = new Map(page.objects.map(item => [item.id, item]))
  for (const [index, a] of page.regions.entries()) {
    for (const b of page.regions.slice(index + 1)) {
      if (overlaps(a.box, b.box)) yield { code: 'regions_overlap', objects: [a.id, b.id], message: 'These regions overlap: change their boxes' }
    }
  }
  yield* overlappingObjects(page, byId)

  const added = new Set(page.steps.flatMap(step => step.ops.flatMap(action => action.op === 'add' ? [action.id] : [])))
  const unused = page.objects.filter(item => !added.has(item.id)).map(item => item.id)
  if (unused.length) yield { code: 'object_unused', objects: unused, message: 'No step adds these objects, so nobody sees them: add them in a step, or remove them' }

  /** Each object on the board, with how much has been said since it was added. */
  const shown = new Map<string, number>()
  for (const step of page.steps) {
    const length = spokenLength(step.say)
    const moments = new Map<string, string[]>()
    for (const action of step.ops) {
      if (action.op === 'erase') {
        const item = byId.get(action.id)
        // The lesson waits at a question for as long as the learner needs.
        const text = item?.kind === 'question' ? '' : plain(objectWords(item))
        if (spokenLength(text) >= checks.passageLength && spokenLength(text) > (shown.get(action.id) ?? 0) * checks.readingPace) {
          yield { code: 'text_brief', step: step.id, objects: [action.id], message: 'This text is erased before it can be read: keep it for longer, or shorten it' }
        }
        shown.delete(action.id)
      }
      if (action.op !== 'add') continue
      shown.set(action.id, 0)
      const item = byId.get(action.id)
      if (item && worded.has(item.kind)) {
        const moment = JSON.stringify(action.at ?? 0)
        moments.set(moment, [...moments.get(moment) ?? [], item.id])
      }
      if (item?.kind === 'text' || item?.kind === 'callout') {
        const text = plain(objectWords(item))
        const said = plain(step.say)
        const parts = [...groups(text)]
        if (spokenLength(text) >= checks.passageLength && parts.filter(part => said.includes(part)).length >= parts.length * checks.repeatedShare) {
          yield { code: 'text_repeats_voice', step: step.id, objects: [item.id], message: 'This text says what the voice says: show key words, a formula or a drawing instead' }
        }
      }
    }
    for (const together of moments.values()) {
      if (together.length > checks.together) {
        yield { code: 'crowded_moment', step: step.id, objects: together, message: `${together.length} objects with words appear at once: add each as the narration names it (at), or in steps of their own` }
      }
    }
    if (length > checks.stillLength && !step.cues?.length && !step.ops.some(action => action.at)) {
      yield { code: 'still_narration', step: step.id, objects: [], message: 'Nothing changes on the page during this long narration: split the step, or show and mark things as they are named (at)' }
    }
    for (const [id, said] of shown) shown.set(id, said + length)
    const asked = step.ask ? byId.get(step.ask) : undefined
    if (asked?.kind === 'question') {
      const others = [...shown.keys()].filter(id => byId.get(id)?.kind !== 'question').map(id => ({ id, text: plain(objectWords(byId.get(id))) }))
      const { right, wrong } = answersOf(asked.item)
      const telltale = others.filter(({ text }) => right.some(answer => telling(answer) && text.includes(answer)) && !wrong.some(answer => answer && text.includes(answer)))
      if (telltale.length) {
        yield { code: 'answer_shown', step: step.id, objects: [asked.id, ...telltale.map(({ id }) => id)], message: 'The page shows the answer while it asks this question: erase it first, or ask about another case' }
      }
    }
  }
}
const objectWords = (item: LessonObject | undefined) => item ? boardObjectText(item) : ''

/** What the checks find in `lesson`, page by page: at most `checks.problems` problems. */
export function lessonProblems({ pages }: Pick<LessonDocument, 'pages'>): LessonProblem[] {
  const problems: LessonProblem[] = []
  for (const page of pages) {
    for (const { code, step, objects, message } of pageProblems(page)) {
      problems.push({ code, page: page.id, ...step && { step }, objects, message })
      if (problems.length === checks.problems) return problems
    }
  }
  return problems
}
