import { z } from 'zod'
import {
  boardBox, boardColors, boardMarks, boardObjectFamily, boardObjectKinds, boardObjectLimits, boardObjectText, calloutTones,
  documentPageNumber, documentRef, languageTag, lessonId, lessonMacros, lessonPartAttribute, objectPlacements,
  boxedKind, type BoardObjectKind, type BoardPlacement, type KindAt,
} from './board-object.ts'
import { refusedAs } from './errors.ts'
import { issueParams } from './schema-issues.ts'
import { uuidPattern } from './ids.ts'
import { item, type ItemView } from './item.ts'
import { materialReference } from './material.ts'
import { plotFields } from './plot-expression.ts'
import { plotExpressionChars, plotLimits } from './plot.ts'

/**
 * The schemas of the board object model (`board-object.ts`): `boardObject(placement)`, one definition of every kind, its
 * fields and its rules, whichever container holds it. A lesson page (`lessonPageOf`) is defined here too, because a page
 * the tutor teaches on a learner's board is itself a board object. A plot's expressions are checked with mathjs
 * (`plot-expression.ts`), so this module is imported only where objects are validated: the Worker, and the browser's lesson
 * import and plot drawing.
 */

const uuid = z.string().regex(uuidPattern)
const percent = z.number().min(0).max(100)
const words = (max: number) => z.string().trim().min(1).max(max)

/** A box in percent of its container (a page or a figure region); it lies inside the container. */
const percentBox = z.strictObject({ x: percent, y: percent, width: percent.positive(), height: percent.positive() })
  .refine(value => value.x + value.width <= 100 && value.y + value.height <= 100,
    { message: 'The box must lie inside its container', params: issueParams('box_outside') })
/** Where an object sits, by placement: its id and its box. */
const placementFields = {
  page: { id: lessonId, region: lessonId, box: percentBox.optional() },
  board: { id: uuid, box: boardBox },
}

/**
 * What any object may carry: its own language when it differs from the content's, a description, and the material sections
 * it cites (an excerpt cites the section it comes from), which its readers open beside it (`POST /tools/citations`).
 */
const commonFields = {
  lang: languageTag.optional(),
  alt: words(boardObjectLimits.altChars).optional(),
  cites: z.array(materialReference).min(1).max(boardObjectLimits.cites)
    .refine(refs => new Set(refs.map(ref => ref.sectionId)).size === refs.length,
      { message: 'Each section is cited once', params: issueParams('cites_repeated') }).optional(),
}

const color = z.enum(boardColors).default('ink')
/** A graph's colour: one of the palette's, ink when not given. */
const graphColor = z.enum(boardColors).default('blue')
/** x, y pairs in percent of the object's box: (0, 0) is its top left corner and (100, 100) its bottom right. */
const points = z.array(percent).min(4).max(boardObjectLimits.points)
  .refine(values => values.length % 2 === 0, { message: 'Points are x, y pairs', params: issueParams('points_odd') })
  .describe('x, y pairs in percent of the box, such as [0, 50, 100, 50] from the middle of its left edge to the middle of its right edge')

/** The fields of each kind, the same in every placement. */
const kindFields = {
  heading: { text: words(boardObjectLimits.headingChars) },
  /** Markdown with inline and display math. */
  text: { text: z.string().max(boardObjectLimits.textChars), color },
  /** A short plain label, such as a name on a figure. */
  label: { text: z.string().max(boardObjectLimits.labelChars), color },
  callout: { text: words(boardObjectLimits.textChars), tone: z.enum(calloutTones) },
  /**
   * A sticky note in Markdown. `anchor` links it to a document viewer on the same board (`item`), at a page of it: opening
   * the note shows the viewer there, and the viewer shows the notes about the page it is at.
   */
  note: {
    text: z.string().max(boardObjectLimits.textChars), color,
    anchor: z.strictObject({ item: uuid, page: documentPageNumber.optional() }).optional(),
  },
  rectangle: { color, fill: z.boolean().default(false), dashed: z.boolean().default(false) },
  ellipse: { color, fill: z.boolean().default(false), dashed: z.boolean().default(false) },
  line: { points, color, dashed: z.boolean().default(false) },
  /** A line with a head at its last point. */
  arrow: { points, color, dashed: z.boolean().default(false) },
  /** An SVG path in the box's own 0–100 coordinates, with absolute commands. */
  path: {
    d: z.string().min(1).max(boardObjectLimits.pathChars).regex(/^[MLHVCSQTAZmlhvcsqtaz0-9 .,-]+$/),
    color, fill: z.boolean().default(false), dashed: z.boolean().default(false),
  },
  /** A freehand pen stroke through its points, or a wide translucent one with the highlighter. */
  stroke: { points, color, highlighter: z.literal(true).optional() },
  /**
   * A stored image, named by its id. Which store it is in follows from where the object is: a lesson's images are its
   * lecture's, a board's images are the board's. `alt` describes it; an image that only decorates says so with
   * `decorative` instead, and screen readers pass it by.
   */
  image: { media: uuid, decorative: z.literal(true).optional() },
  /** A viewer of a published material revision's original, open at `page` (`documentPageNumber`). */
  document: { document: documentRef, page: documentPageNumber },
  /** Functions of `x` and sets of points on one pair of axes. */
  plot: plotFields(graphColor),
  /** A question: one item, which learners answer on the board and the Worker grades. */
  question: { item },
} satisfies Record<Exclude<BoardObjectKind, 'lesson'>, z.ZodRawShape>

type PlacementShape<P extends BoardPlacement> = P extends 'page' ? typeof placementFields.page : typeof placementFields.board
type Strict<S> = { [F in keyof S]: S[F] } extends infer T extends z.core.$ZodShape ? z.ZodObject<T, z.core.$strict> : never
type Shape<K extends BoardObjectKind, P extends BoardPlacement, F> = Omit<PlacementShape<P> & typeof commonFields, keyof F> & { kind: z.ZodLiteral<K> } & F
/**
 * The schema of each kind in each placement. A page holds no taught page, so the page placement is typed from the plain
 * kinds alone, and a taught page's own objects (page objects) can be typed before the board placement that holds it.
 */
type PageMember<K extends BoardObjectKind> = K extends Exclude<BoardObjectKind, 'lesson'> ? Strict<Shape<K, 'page', typeof kindFields[K]>> : never
type BoardMember<K extends BoardObjectKind> = K extends 'lesson' ? Strict<Shape<K, 'board', typeof lessonFields>>
  : K extends Exclude<BoardObjectKind, 'lesson'> ? Strict<Shape<K, 'board', typeof kindFields[K]>> : never
type Union<M extends z.core.SomeType> = z.ZodDiscriminatedUnion<[M, ...M[]], 'kind'>
type PagePlaced = Union<PageMember<KindAt<'page'>>>
type Placed<P extends BoardPlacement> = P extends 'page' ? PagePlaced : Union<BoardMember<KindAt<'board'>>>

/**
 * A discriminated union by kind of the kinds that may take `placement`, each with its placement, the common fields and its
 * own fields (`fields`, by kind).
 */
function placed<P extends BoardPlacement>(placement: P, fields: Partial<Record<BoardObjectKind, z.ZodRawShape>>) {
  const members = boardObjectKinds.filter(kind => (objectPlacements[kind] as readonly BoardPlacement[]).includes(placement))
    .map(kind => z.strictObject({ ...placementFields[placement], ...commonFields, kind: z.literal(kind), ...fields[kind] }))
  return z.discriminatedUnion('kind', members as unknown as [z.ZodObject, ...z.ZodObject[]]) as unknown as Placed<P>
}
const pageObjects: PagePlaced = placed('page', kindFields)

/** A part of a page, with its box in percent of the page. */
const region = z.strictObject({ id: lessonId, kind: z.enum(['figure', 'flow']), box: percentBox })
const op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), id: lessonId }),
  /** Marks an object, or with `part` the part of one of its formulas tagged `\htmlData{part=…}`. */
  z.strictObject({ op: z.literal('emphasize'), id: lessonId, mark: z.enum(boardMarks), part: lessonId.optional() }),
  z.strictObject({ op: z.literal('erase'), id: lessonId }),
])
const step = z.strictObject({
  id: lessonId,
  /**
   * What is said while the step plays; captions show it. Empty for a silent step. Narration of any length is said in as
   * many clips as it needs (`narrationLimits`).
   */
  say: z.string().trim(),
  ops: z.array(op),
  /**
   * A question of this page the step asks; the lesson waits until it is answered correctly. The question is added in this
   * step or an earlier one.
   */
  ask: lessonId.optional(),
})

/**
 * A page of the lesson format: its regions, the objects placed in them (`objects`), and the steps that build it. A page is
 * saved whole, so its plots' expressions fit one save (`plotLimits.saveExpressionChars`).
 */
export const lessonPageOf = <O extends z.ZodType<z.output<PagePlaced>>>(objects: O) => z.strictObject({
  id: lessonId,
  regions: z.array(region).min(1),
  objects: z.array(objects).refine(objects => plotExpressionChars(objects) <= plotLimits.saveExpressionChars,
    { ...refusedAs('plot_expressions_too_long'), message: `A page's plots hold at most ${plotLimits.saveExpressionChars} characters of expressions` }),
  steps: z.array(step).min(1),
})

/**
 * A request body read by `schema` once the plot expressions among its objects (`objectsOf` the unread body) fit one
 * save (`plotLimits.saveExpressionChars`): they are counted before mathjs reads any, so a larger body costs no parsing.
 */
export const withinPlotBudget = <S extends z.ZodType>(objectsOf: (body: Record<string, unknown>) => unknown, schema: S) => z.unknown()
  .refine(body => !body || typeof body !== 'object' || plotExpressionChars(objectsOf(body as Record<string, unknown>)) <= plotLimits.saveExpressionChars,
    { ...refusedAs('plot_expressions_too_long'), message: `One save's plots hold at most ${plotLimits.saveExpressionChars} characters of expressions` })
  .pipe(schema)
type LessonRegion = z.infer<typeof region>
/** Check references within one page. A whole lesson shares the set of ids across its pages. */
export function checkLessonPage(page: z.infer<ReturnType<typeof lessonPageOf<typeof pageObjects>>>, context: z.RefinementCtx,
  ids = new Set<string>(), prefix: (string | number)[] = []) {
  const at = (...path: (string | number)[]) => [...prefix, ...path]
  const issue = (problem: { path: (string | number)[]; message: string; params: ReturnType<typeof issueParams> }) =>
    context.addIssue({ code: 'custom', ...problem })
  const unique = (id: string, path: (string | number)[]) => {
    if (ids.has(id)) issue({ path, message: `The id "${id}" is used twice`, params: issueParams('id_taken', { id }) })
    ids.add(id)
  }
  unique(page.id, at('id'))
  const regions = new Map<string, LessonRegion>()
  page.regions.forEach((part, r) => { unique(part.id, at('regions', r, 'id')); regions.set(part.id, part) })
  const objects = new Map<string, z.output<PagePlaced>>()
  page.objects.forEach((item, o) => {
    unique(item.id, at('objects', o, 'id'))
    objects.set(item.id, item)
    const home = regions.get(item.region)
    if (!home) {
      issue({ path: at('objects', o, 'region'), message: `This page has no region "${item.region}"`, params: issueParams('region_missing', { region: item.region }) })
    } else if (home.kind === 'figure' && !item.box) {
      issue({ path: at('objects', o, 'box'), message: 'An object in a figure region needs a box', params: issueParams('box_needed') })
    } else if (home.kind === 'flow' && item.box) {
      issue({ path: at('objects', o, 'box'), message: 'An object in a flow region has no box', params: issueParams('box_unwanted') })
    }
    if (boxedKind(item.kind) && home?.kind !== 'figure') {
      const plot = item.kind === 'plot'
      issue({ path: at('objects', o, 'region'), message: `A ${plot ? 'plot' : 'drawing'} belongs in a figure region`, params: issueParams(plot ? 'plot_in_flow' : 'drawing_in_flow') })
    }
    if (item.kind === 'image') {
      if (!item.alt === !item.decorative) {
        issue(item.decorative
          ? { path: at('objects', o, 'alt'), message: 'A decorative image has no alt text', params: issueParams('alt_unwanted') }
          : { path: at('objects', o, 'alt'), message: 'An image needs alt text, or `decorative: true` when it only decorates', params: issueParams('alt_needed') })
      }
    }
    else if (boardObjectFamily[item.kind] === 'content' && !boardObjectText(item).trim()) {
      issue({ path: at('objects', o, 'text'), message: 'This object has no words', params: issueParams('words_missing') })
    }
  })
  const added = new Set<string>()
  page.steps.forEach((item, s) => {
    unique(item.id, at('steps', s, 'id'))
    item.ops.forEach((action, a) => {
      const path = at('steps', s, 'ops', a)
      const id = { id: action.id }
      if (!objects.has(action.id)) issue({ path, message: `This page has no object "${action.id}"`, params: issueParams('object_missing', id) })
      else if (action.op === 'emphasize' && action.part && !boardObjectText(objects.get(action.id)!).includes(`${lessonPartAttribute}=${action.part}`)) {
        issue({ path: [...path, 'part'], message: `"${action.id}" has no formula part tagged \\htmlData{${lessonPartAttribute}=${action.part}}`,
          params: issueParams('part_missing', { ...id, part: `\\htmlData{${lessonPartAttribute}=${action.part}}` }) })
      }
      else if (action.op === 'add' && added.has(action.id)) issue({ path, message: `"${action.id}" is already on the board`, params: issueParams('already_added', id) })
      else if (action.op !== 'add' && !added.has(action.id)) issue({ path, message: `"${action.id}" is not on the board yet`, params: issueParams('not_added', id) })
      if (action.op === 'add') added.add(action.id)
      if (action.op === 'erase') added.delete(action.id)
    })
    if (item.ask) {
      const target = objects.get(item.ask)
      if (target?.kind !== 'question') issue({ path: at('steps', s, 'ask'), message: 'A step asks a question of its page', params: issueParams('ask_not_question') })
      else if (!added.has(item.ask)) {
        issue({ path: at('steps', s, 'ask'), message: 'The question a step asks must be on the board by then', params: issueParams('ask_not_added') })
      }
    }
  })
}

/**
 * The page a taught page holds: a lesson page whose objects are words, drawings and plots. It asks no questions (the tutor
 * asks in the conversation) and shows no stored images, which belong to their own store.
 */
const boardLessonPage = lessonPageOf(z.discriminatedUnion('kind', pageObjects.options
  .filter(member => member.shape.kind.value !== 'question' && member.shape.kind.value !== 'image') as unknown as
  [z.ZodObject, ...z.ZodObject[]]) as unknown as z.ZodType<Exclude<z.output<PagePlaced>, { kind: 'question' | 'image' }>>)
  .superRefine(checkLessonPage)

/** What the tutor writes of a taught page: the page, and the TeX macros of its formulas. */
export const taughtPageFields = { page: boardLessonPage, macros: lessonMacros.optional() }
/**
 * A page in the lesson format on the board layer (a page the tutor taught, kept by the learner): one page with its steps,
 * which the player plays and replays, and its macros. Its `lang` is the language it is written in, the learner's.
 */
const lessonFields = { lang: languageTag, ...taughtPageFields }

const schemas = { page: pageObjects, board: placed('board', { ...kindFields, lesson: lessonFields }) }

/** The schema of a board object in placement `placement`. */
export const boardObject = <P extends BoardPlacement>(placement: P): Placed<P> => schemas[placement] as unknown as Placed<P>

/** An object as it sits in placement `P`. */
export type BoardObject<P extends BoardPlacement = BoardPlacement> = P extends BoardPlacement ? z.output<Placed<P>> : never
/** The object of kind `K` in placement `P`. */
export type BoardObjectOf<K extends BoardObjectKind, P extends BoardPlacement = BoardPlacement> = Extract<BoardObject<P>, { kind: K }>

/** An object as a learner gets it: a question carries its item's view, without the key (`itemView`). */
export type LearnerObject<P extends BoardPlacement = BoardPlacement> = P extends BoardPlacement
  ? Exclude<BoardObject<P>, { kind: 'question' }> | LearnerQuestion<BoardObjectOf<'question', P>>
  : never
/** A question as a learner gets it: its item's view; none where no question may sit. */
type LearnerQuestion<Q> = Q extends unknown ? Omit<Q, 'item'> & { item: ItemView } : never
