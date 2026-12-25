import { z } from 'zod'
import {
  boardBox, boardColors, boardMarks, boardComponents, boardObjectKinds, boardObjectLimits, boardObjectText, calloutTones,
  documentPageNumber, documentRef, languageTag, lessonId, lessonMacros, lessonPartAttribute,
  boxedKind, isDriver, motions, percentField, wordsField, type BoardObjectKind, type BoardPlacement, type ComponentKinds, type KindAt, type Motion,
} from './board-object.ts'
import { readIllustration, illustrationLimits, illustrationPartMotion } from './illustration.ts'
import { modelFields, modelPartMotion } from './board-model.ts'
import { lessonMedia } from '../lesson/lesson-media.ts'
import { inOneClip, moment, phrasePlace, unspokenText, type Moment, type Phrase } from '../lesson/lesson-moments.ts'
import {
  motionAddress, allowsTransition, cueEnd, scenarioFields, scenarioState, controlFields, motionCue, motionLimits, allowsTrack, placedTrack, quantityFields,
} from '../lesson/lesson-motion.ts'
import { refusedAs } from '../base/errors.ts'
import { issueParams } from '../base/schema-issues.ts'
import { authoredIdChars, uuidPattern } from '../base/ids.ts'
import { item, type ItemView } from '../questions/item.ts'
import { materialReference } from '../content/material.ts'
import { namedExpression, pagePlotFields, plotFields } from './plot-expression.ts'
import { expressionNames, plotExpressionChars, plotLimits } from './plot.ts'

/**
 * The schemas of the board object model (`board-object.ts`): `boardObject(placement)`, one definition of every kind, its
 * fields and its rules, whichever container holds it. A lesson page (`lessonPageOf`) is defined here too, because a page
 * the tutor teaches on a learner's board is itself a board object. A plot's expressions are checked with mathjs
 * (`plot-expression.ts`), so this module is imported only where objects are validated: the Worker, and the browser's lesson
 * import and plot drawing.
 */

const uuid = z.string().regex(uuidPattern)
const percent = percentField
const words = wordsField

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

/** A stored lecture file an object shows, named by its id; `alt` describes it, or `decorative` says it only decorates. */
const mediaFields = { media: uuid, decorative: z.literal(true).optional() }

/** The fields of each kind, the same in every placement; a page adds an image's named parts (`pageKindFields`). */
const kindFields = {
  scenario: { text: words(boardObjectLimits.labelChars), ...scenarioFields },
  /** An SVG drawing in the illustration vocabulary (`readIllustration`), which the page check reads once with its parts. */
  illustration: { alt: words(boardObjectLimits.altChars), svg: words(illustrationLimits.chars) },
  /** A 3D model the learner turns, of named parts made of simple shapes. */
  model: modelFields,
  control: { text: words(boardObjectLimits.labelChars), ...controlFields },
  heading: { text: words(boardObjectLimits.headingChars) },
  /** Markdown with inline and display math. */
  text: { text: z.string().max(boardObjectLimits.textChars), color },
  /** A short plain label, such as a name on a figure. */
  label: { text: z.string().max(boardObjectLimits.labelChars), color },
  callout: { text: words(boardObjectLimits.textChars), tone: z.enum(calloutTones) },
  /**
   * A number the page works out, under its name (`text`): an expression (`value`) of the controls that have a range and of
   * the readouts before it, each by its id. It follows the narration and the learner alike.
   */
  readout: { text: words(boardObjectLimits.labelChars), value: namedExpression, ...quantityFields },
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
  image: mediaFields,
  /**
   * A stored Lottie animation of the lecture, named by its id, described by `alt` or `decorative` as an image is. A cue or
   * binding on its `value` sets its playhead (0 its first frame, 1 its last), so it plays with the narration or a control;
   * without one it plays at its own speed, once or, with `loop`, again and again, and still where motion is reduced.
   */
  animation: { ...mediaFields, loop: z.literal(true).optional() },
  /** A viewer of a published material revision's original, open at `page` (`documentPageNumber`). */
  document: { document: documentRef, page: documentPageNumber },
  /** Functions of `x` and sets of points on one pair of axes. */
  plot: plotFields(graphColor),
  /** A question: one item, which learners answer on the board and the Worker grades. */
  question: { item },
} satisfies Record<Exclude<BoardObjectKind, 'lesson'>, z.ZodRawShape>

/**
 * A named region of a lesson image: a photographed part, a detail of a slide or a figure's label. Its box is in percent of
 * the image itself, not of the object's box, so it stays on its feature however the image is fitted. It shows while a step
 * emphasizes it or a cue or control presents it, and `text` names it for screen readers and the tutor.
 */
const imagePart = z.strictObject({ id: lessonId, text: words(boardObjectLimits.labelChars), shape: z.enum(['rectangle', 'ellipse']), box: percentBox })
const imageParts = z.array(imagePart).min(1).max(boardObjectLimits.imageParts)
  .superRefine((parts, context) => parts.forEach((part, p) => {
    if (parts.findIndex(other => other.id === part.id) !== p) {
      context.addIssue({ code: 'custom', path: [p, 'id'], message: `The id "${part.id}" is used twice`, params: issueParams('id_taken', { id: part.id }) })
    }
  }))
/** A lesson page's kinds: an image on a page can name its parts, and a plot the page's quantities. */
const pageKindFields = { ...kindFields, image: { ...kindFields.image, parts: imageParts.optional() }, plot: pagePlotFields(graphColor) }

type PlacementShape<P extends BoardPlacement> = P extends 'page' ? typeof placementFields.page : typeof placementFields.board
type Strict<S> = { [F in keyof S]: S[F] } extends infer T extends z.core.$ZodShape ? z.ZodObject<T, z.core.$strict> : never
type Shape<K extends BoardObjectKind, P extends BoardPlacement, F> = Omit<PlacementShape<P> & typeof commonFields, keyof F> & { kind: z.ZodLiteral<K> } & F
/**
 * The schema of each kind in each placement. A page holds no taught page, so the page placement is typed from the plain
 * kinds alone, and a taught page's own objects (page objects) can be typed before the board placement that holds it.
 */
type PageMember<K extends BoardObjectKind> = K extends Exclude<BoardObjectKind, 'lesson'> ? Strict<Shape<K, 'page', typeof pageKindFields[K]>> : never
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
  const members = boardObjectKinds.filter(kind => boardComponents[kind][placement])
    .map(kind => z.strictObject({ ...placementFields[placement], ...commonFields, kind: z.literal(kind), ...fields[kind] }))
  return z.discriminatedUnion('kind', members as unknown as [z.ZodObject, ...z.ZodObject[]]) as unknown as Placed<P>
}
const pageObjects: PagePlaced = placed('page', pageKindFields)

/** A part of a page, with its box in percent of the page. */
const region = z.strictObject({ id: lessonId, kind: z.enum(['figure', 'flow']), box: percentBox })
/** When in its step an operation happens; at the step's start when not given. */
const when = { at: moment.optional() }
const op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), id: lessonId, ...when }),
  /** Marks an object, or with `part` one of its named parts (`objectParts`: a formula's tagged term, a figure's element, an image's part). */
  z.strictObject({ op: z.literal('emphasize'), id: lessonId, mark: z.enum(boardMarks), part: lessonId.optional(), ...when }),
  z.strictObject({ op: z.literal('erase'), id: lessonId, ...when }),
])
const step = z.strictObject({
  id: lessonId,
  /**
   * What is said while the step plays. Empty for a silent step. Narration of any length is said in as many clips as it
   * needs (`narrationLimits`).
   */
  say: z.string().trim(),
  /**
   * The step's words as captions and the tutor read them, where they are written otherwise than they are said: a rule
   * number the voice says in words, a formula read aloud. Without it they read `say` (`stepWords`).
   */
  caption: z.string().trim().min(1).optional(),
  /** In the order they happen. */
  ops: z.array(op),
  cues: z.array(motionCue).min(1).max(motionLimits.cuesPerStep).optional(),
  /**
   * What the step points at: from its moment on, everything else on the page steps back, until the next entry or the end
   * of the step. An entry without objects brings the whole page forward again. A question the step asks never steps back.
   */
  focus: z.array(z.strictObject({ objects: z.array(lessonId), ...when })).min(1).optional(),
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
  const issue: PageIssue = problem =>
    context.addIssue({ code: 'custom', ...problem })
  const unique = (id: string, path: (string | number)[]) => {
    if (ids.has(id)) issue({ path, message: `The id "${id}" is used twice`, params: issueParams('id_taken', { id }) })
    ids.add(id)
  }
  unique(page.id, at('id'))
  const regions = new Map<string, LessonRegion>()
  page.regions.forEach((part, r) => { unique(part.id, at('regions', r, 'id')); regions.set(part.id, part) })
  const objects = new Map<string, z.output<PagePlaced>>()
  const partsOf = objectParts()
  page.objects.forEach((item, o) => {
    unique(item.id, at('objects', o, 'id'))
    objects.set(item.id, item)
    if (item.kind === 'illustration' && !partsOf(item)) {
      issue({ path: at('objects', o, 'svg'), message: 'Use SVG drawing elements with local definitions only', params: issueParams('illustration') })
    }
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
    if (item.kind in lessonMedia && 'media' in item) {
      if (!item.alt === !item.decorative) {
        issue(item.decorative
          ? { path: at('objects', o, 'alt'), message: `A decorative ${item.kind} has no alt text`, params: issueParams('alt_unwanted') }
          : { path: at('objects', o, 'alt'), message: `An ${item.kind} needs alt text, or \`decorative: true\` when it only decorates`, params: issueParams('alt_needed') })
      }
    }
    else if (boardComponents[item.kind].family === 'content' && !boardObjectText(item).trim()) {
      issue({ path: at('objects', o, 'text'), message: 'This object has no words', params: issueParams('words_missing') })
    }
  })
  const validateMotion = pageMotion(page.objects, objects, partsOf, issue, prefix)
  const validateQuantities = pageQuantities(page.objects, issue, prefix)
  const inFlow = (id: string) => regions.get(objects.get(id)?.region ?? '')?.kind === 'flow'
  const added = new Set<string>()
  page.steps.forEach((item, s) => {
    unique(item.id, at('steps', s, 'id'))
    item.ops.forEach((action, a) => {
      const path = at('steps', s, 'ops', a)
      const id = { id: action.id }
      if (!objects.has(action.id)) issue({ path, message: `This page has no object "${action.id}"`, params: issueParams('object_missing', id) })
      else if (action.op === 'emphasize' && action.part && !partsOf(objects.get(action.id)!)?.has(action.part)) {
        issue({ path: [...path, 'part'], message: `"${action.id}" has no part "${action.part}"`,
          params: issueParams('part_missing', { ...id, part: action.part }) })
      }
      else if (action.op === 'add' && added.has(action.id)) issue({ path, message: `"${action.id}" is already on the board`, params: issueParams('already_added', id) })
      else if (action.op !== 'add' && !added.has(action.id)) issue({ path, message: `"${action.id}" is not on the board yet`, params: issueParams('not_added', id) })
      if (action.op === 'add') added.add(action.id)
      if (action.op === 'erase') added.delete(action.id)
    })
    const timing = stepTiming(item, inFlow, problem => issue({ ...problem, path: at('steps', s, ...problem.path) }))
    validateMotion(item, s, added, timing)
    /** When each object the step adds appears. */
    const appears = new Map(item.ops.flatMap(action => action.op === 'add' && action.at !== undefined ? [[action.id, timing(action.at) ?? 0] as const] : []))
    item.focus?.forEach((point, f) => point.objects.forEach((id, o) => {
      const path = at('steps', s, 'focus', f, 'objects', o)
      if (!objects.has(id)) issue({ path, message: `This page has no object "${id}"`, params: issueParams('object_missing', { id }) })
      else if (!added.has(id)) issue({ path, message: `"${id}" is not on the board yet`, params: issueParams('not_added', { id }) })
      else if ((appears.get(id) ?? 0) > (point.at === undefined ? 0 : timing(point.at) ?? 0)) {
        issue({ path, message: `"${id}" is not on the board yet at this moment`, params: issueParams('moment_order') })
      }
    }))
    validateQuantities(s, added)
    if (item.ask) {
      const target = objects.get(item.ask)
      if (target?.kind !== 'question') issue({ path: at('steps', s, 'ask'), message: 'A step asks a question of its page', params: issueParams('ask_not_question') })
      else if (!added.has(item.ask)) {
        issue({ path: at('steps', s, 'ask'), message: 'The question a step asks must be on the board by then', params: issueParams('ask_not_added') })
      }
    }
  })
}

/** The moments of a step in the order of its narration, by the characters said before them; undefined for a phrase it lacks. */
type StepOrder = (moment: Moment) => number | undefined

/**
 * Checks when things happen in a step (design/lesson-timing.md): its phrases are in its narration, which then is written as
 * it is spoken; it uses phrases or shares of the step, never both, as only the audio could order them; operations stand
 * in the order they happen; a timed erase leaves a gap only where nothing moves up to fill it; and an object is erased for
 * good. Everything follows from the text alone, so a lesson is the same with and without its audio.
 */
function stepTiming({ say, ops, cues = [], focus = [] }: z.output<typeof step>, inFlow: (id: string) => boolean, issue: PageIssue): StepOrder {
  const phrases: { phrase: Phrase; path: (string | number)[] }[] = []
  const shares: (string | number)[][] = []
  const read = (value: Moment | undefined, ...path: (string | number)[]) => {
    if (typeof value === 'object') phrases.push({ phrase: value, path })
    // The step's start and end are the same whichever way its other moments are given.
    else if (value !== undefined && value !== 0 && value !== 1) shares.push(path)
  }
  ops.forEach((action, a) => read(action.at, 'ops', a, 'at'))
  cues.forEach((cue, c) => {
    read(cue.at, 'cues', c, 'at')
    if ('until' in cue) read(cue.until, 'cues', c, 'until')
  })
  focus.forEach((point, f) => read(point.at, 'focus', f, 'at'))
  const [first] = shares
  if (phrases.length && first) issue({ path: first, message: 'Time a step by phrases of its narration or by shares of it, not both', params: issueParams('moment_mixed') })
  for (const { phrase, path } of phrases) {
    const place = phrasePlace(say, phrase)
    if (!('problem' in place)) continue
    issue(place.problem === 'phrase_repeated'
      ? { path, message: `The narration says "${phrase.said}" ${place.times} times: say which with nth`, params: issueParams('phrase_repeated', { said: phrase.said, times: String(place.times) }) }
      : { path, message: `The narration does not say "${phrase.said}"${place.closest && `; it says "${place.closest}"`}`,
        params: issueParams(place.closest ? 'phrase_near' : 'phrase_missing', { said: phrase.said, ...place.closest && { closest: place.closest } }) })
  }
  const unspoken = phrases.length ? unspokenText(say) : undefined
  if (unspoken) {
    issue({ path: ['say'], message: `Write "${unspoken}" as it is spoken, and as it is read in caption`, params: issueParams('say_not_spoken', { text: unspoken }) })
  }
  const order: StepOrder = value => {
    // A silent step has no text to place its shares in; their own order is enough.
    if (typeof value === 'number') return value * (say.length || 1)
    const place = phrasePlace(say, value)
    return 'problem' in place ? undefined : value.edge === 'end' ? place.to : place.from
  }
  let pointed = 0
  focus.forEach((point, f) => {
    const place = point.at === undefined ? 0 : order(point.at)
    if (place === undefined) return
    if (place < pointed) issue({ path: ['focus', f, 'at'], message: 'List what the step points at in the order it happens', params: issueParams('moment_order') })
    pointed = Math.max(pointed, place)
  })
  const timed = phrases.length > 0 || shares.length > 0
  const erased = new Set<string>()
  let latest = 0
  ops.forEach((action, a) => {
    const place = action.at === undefined ? 0 : order(action.at)
    if (place !== undefined) {
      if (place < latest) issue({ path: ['ops', a, 'at'], message: 'List operations in the order they happen', params: issueParams('moment_order') })
      latest = Math.max(latest, place)
    }
    if (action.op === 'erase') {
      erased.add(action.id)
      if (place && inFlow(action.id)) issue({ path: ['ops', a, 'at'], message: 'Erase an object of a flow region at the start of a step, as what is below moves up', params: issueParams('erase_in_flow') })
    }
    if (timed && action.op === 'add' && erased.has(action.id)) {
      issue({ path: ['ops', a], message: `"${action.id}" is erased in this timed step: add it again in a later one`, params: issueParams('object_readded', { id: action.id }) })
    }
  })
  return order
}

type PageIssue = (problem: { path: (string | number)[]; message: string; params: ReturnType<typeof issueParams> }) => void
type PageObject = z.output<PagePlaced>

const formulaPart = new RegExp(String.raw`\\htmlData\{${lessonPartAttribute}=(${authoredIdChars})\}`, 'g')

/**
 * The named parts of an object, read once per object of a page: the tagged terms of its formulas, the ids of an
 * illustration's elements, and the parts an image or a model lists. Undefined for an illustration its vocabulary does not read.
 */
function objectParts() {
  const read = new Map<string, ReadonlyMap<string, Motion> | undefined>()
  function partsOf(item: PageObject): ReadonlyMap<string, Motion> | undefined {
    switch (item.kind) {
      case 'illustration': {
        const drawing = readIllustration(item.svg)
        return drawing && new Map([...drawing.parts].map(([id, tag]) => [id, illustrationPartMotion(tag)]))
      }
      case 'image': return new Map(item.parts?.map(part => [part.id, motions.moves]))
      // The page check also runs on a model whose own fields failed.
      case 'model': return new Map(item.parts?.map(part => [part.id, modelPartMotion(part)]))
      default: return new Map([...boardObjectText(item).matchAll(formulaPart)].map(([, id]) => [id!, motions.still]))
    }
  }
  return (item: PageObject) => {
    if (!read.has(item.id)) read.set(item.id, partsOf(item))
    return read.get(item.id)
  }
}

type Driver = Extract<PageObject, { kind: 'control' | 'scenario' }>
/** Everything a driver sets: what moves in step with it, then what it has computed. The page check also runs on a control whose own fields failed. */
const linksOf = (item: Driver) => [...item.bindings ?? [], ...item.kind === 'control' ? item.computed ?? [] : []]
/** Where the driver's link `index` (`linksOf`) is in it. */
const linkPath = (item: Driver, index: number) => index < item.bindings.length ? ['bindings', index] : ['computed', index - item.bindings.length]

/** The page's expressions, each with the object that uses it, where it is and the quantities it names. */
function expressionsOf(item: PageObject): { path: (string | number)[]; names: string[] }[] {
  const named = (value: unknown, path: (string | number)[], ofX = false) => typeof value === 'string' ? [{ path, names: expressionNames(value, ofX) }] : []
  switch (item.kind) {
    case 'readout': return named(item.value, ['value'])
    case 'control': return (item.computed ?? []).flatMap((link, index) => named(link.value, ['computed', index, 'value']))
    case 'plot': return (item.graphs ?? []).flatMap((graph, index) => 'fn' in graph ? named(graph.fn, ['graphs', index, 'fn'], true)
      : 'at' in graph ? graph.at.flatMap((value, axis) => named(value, ['graphs', index, 'at', axis])) : [])
    default: return []
  }
}

/**
 * Checks what the page works out: an expression names controls that have a range, and readouts that stand before a readout
 * using them, so that no number depends on itself; all of them are on the board while it is used; a plot of quantities
 * keeps its own `y`, as its curves change; a point is dragged by a control it names alone; and a control changes something.
 */
function pageQuantities(items: PageObject[], issue: PageIssue, prefix: (string | number)[]) {
  const places = new Map(items.map((item, index) => [item.id, index]))
  /** The quantities each object needs on the board. */
  const needs = new Map<string, Set<string>>()
  const used = new Set<string>()
  const ranged = (id: string) => {
    const item = items[places.get(id) ?? -1]
    return item?.kind === 'control' && !!item.range
  }
  items.forEach((item, o) => {
    const at = (...path: (string | number)[]) => [...prefix, 'objects', o, ...path]
    for (const { path, names } of expressionsOf(item)) {
      for (const name of names) {
        used.add(name)
        const source = items[places.get(name) ?? -1]
        const known = ranged(name) || (source?.kind === 'readout' && (item.kind !== 'readout' || places.get(name)! < o))
        if (known) needs.set(item.id, (needs.get(item.id) ?? new Set()).add(name))
        else issue({ path: at(...path), message: `No control with a range and no earlier readout of this page is called "${name}"`, params: issueParams('quantity_missing', { name }) })
      }
    }
    if (item.kind !== 'plot') return
    if (!item.y && needs.has(item.id)) issue({ path: at('y'), message: 'A plot of the page\'s quantities needs its own y range', params: issueParams('plot_needs_range') })
    item.graphs?.forEach((graph, g) => {
      if ('at' in graph && graph.drag && !graph.at.some(ranged)) {
        issue({ path: at('graphs', g, 'drag'), message: 'A point is dragged along an axis given by the name of a control alone', params: issueParams('point_drag') })
      }
    })
  })
  items.forEach((item, o) => {
    if (item.kind === 'control' && !linksOf(item).length && !used.has(item.id)) {
      issue({ path: [...prefix, 'objects', o], message: 'This control changes nothing: give it bindings, or name it in an expression', params: issueParams('control_unused') })
    }
  })
  return (s: number, added: ReadonlySet<string>) => {
    for (const [user, names] of needs) {
      if (!added.has(user)) continue
      const missing = [...names].find(name => !added.has(name))
      if (missing) issue({ path: [...prefix, 'steps', s, 'ops'], message: `"${user}" uses "${missing}", which is not on the board`, params: issueParams('quantity_off', { id: user, name: missing }) })
    }
  }
}

/** Validate the static graph once and track which controls own each property as the page changes. */
function pageMotion(items: PageObject[], objects: ReadonlyMap<string, PageObject>, partsOf: ReturnType<typeof objectParts>,
  issue: PageIssue, prefix: (string | number)[]) {
  function compatible(target: PageObject, track: Parameters<typeof allowsTrack>[1], part?: string) {
    return allowsTrack(part ? partsOf(target)?.get(part) ?? [] : boardComponents[target.kind].motion, track)
  }
  const states = new Map<string, string>()
  const writers = new Map<string, string>()
  const readers = new Map<string, Set<string>>()
  items.forEach((item, o) => {
    if (!isDriver(item)) return
    if (item.kind === 'scenario') {
      const names = new Set(item.states.map(state => state.id))
      if (names.size !== item.states.length || item.states.some(state => state.actions.some(action => !names.has(action.to))) ||
        item.bindings.some(link => link.when.some(id => !names.has(id)))) {
        issue({ path: [...prefix, 'objects', o], message: 'Use unique state IDs and refer to them in actions and bindings', params: issueParams('scenario_state') })
      }
    }
    linksOf(item).forEach((link, b) => {
      const target = objects.get(link.object)
      // A driver sets what a page shows, never another driver, whose value is the learner's input.
      if (!target || isDriver(target) || (placedTrack(link.track) && !target.box) || !compatible(target, link.track, link.part)) {
        issue({ path: [...prefix, 'objects', o, ...linkPath(item, b)], message: 'Choose a compatible figure target', params: issueParams('motion_target') })
      } else if ('drag' in link && link.drag && (link.part || ('from' in link && link.from === link.to))) {
        issue({ path: [...prefix, 'objects', o, ...linkPath(item, b), 'drag'], message: 'The learner drags a whole object that the control moves or turns', params: issueParams('point_drag') })
      }
    })
  })

  return (item: z.output<typeof step>, s: number, added: ReadonlySet<string>, order: StepOrder) => {
    const at = (...path: (string | number)[]) => [...prefix, 'steps', s, ...path]
    const changed = new Set<string>()
    /** When each object the step adds appears; an object that was there already appears at its start. */
    const appears = new Map<string, number>()
    for (const action of item.ops) {
      if (action.op === 'add') appears.set(action.id, action.at === undefined ? 0 : order(action.at) ?? 0)
      if (action.op !== 'emphasize') changed.add(action.id)
      if (action.op === 'erase') states.delete(action.id)
    }
    // Resolve after all operations. A source and a target can be added in either order in one step.
    for (const id of changed) {
      const source = objects.get(id)
      if (!isDriver(source)) continue
      for (const link of linksOf(source)) {
        const key = `${motionAddress(link.object, link.part)}:${link.track}`
        if (writers.get(key) === id) writers.delete(key)
        readers.get(link.object)?.delete(id)
      }
    }
    for (const id of changed) {
      const source = objects.get(id)
      if (!added.has(id)) {
        if (readers.get(id)?.size) issue({ path: at('ops'), message: 'A visible control still uses this object', params: issueParams('motion_target') })
        continue
      }
      if (!isDriver(source)) continue
      for (const link of linksOf(source)) {
        const key = `${motionAddress(link.object, link.part)}:${link.track}`
        if (!added.has(link.object) || writers.has(key)) {
          issue({ path: at('ops'), message: 'A control needs a visible, compatible target and exclusive use of its track', params: issueParams('motion_target') })
        }
        if ((appears.get(link.object) ?? 0) > (appears.get(id) ?? 0)) {
          issue({ path: at('ops'), message: 'A control appears with or after what it moves', params: issueParams('moment_order') })
        }
        writers.set(key, id)
        const used = readers.get(link.object) ?? new Set<string>()
        used.add(id)
        readers.set(link.object, used)
      }
    }
    const ends = new Map<string, number>()
    item.cues?.forEach((cue, c) => {
      const path = at('cues', c)
      const target = objects.get(cue.object)
      const part = 'part' in cue ? cue.part : undefined
      const key = `${motionAddress(cue.object, part)}:${cue.track}`
      const from = order(cue.at)
      if (from !== undefined && from < (appears.get(cue.object) ?? 0)) {
        issue({ path: [...path, 'at'], message: `"${cue.object}" is not on the board yet at this moment`, params: issueParams('moment_order') })
      }
      if (cue.track === 'state') {
        // The page check also runs on an object whose own fields failed, such as a scenario without its states.
        if (!target || !compatible(target, cue.track) || !('states' in target) || !target.states.length || !added.has(cue.object) || (from !== undefined && from <= (ends.get(key) ?? -1)) ||
          !allowsTransition(scenarioState(target.states, states.get(cue.object)), cue.to) ||
          !target.states.some(state => state.id === cue.to)) {
          issue({ path, message: 'Use an available action of a visible scenario in chronological order', params: issueParams('scenario_state') })
        } else {
          states.set(cue.object, cue.to)
          if (from !== undefined) ends.set(key, from)
        }
        return
      }
      if (cue.track === 'view' && target?.kind === 'model' && !target.views?.some(view => view.id === cue.to)) {
        issue({ path: [...path, 'to'], message: `"${cue.object}" has no view "${cue.to}"`, params: issueParams('part_missing', { id: cue.object, part: cue.to }) })
      }
      if (!target || !added.has(cue.object) || (placedTrack(cue.track) && !target.box) || writers.has(key) || !compatible(target, cue.track, part)) {
        issue({ path, message: 'Choose a visible control or compatible figure object with no other control on that track', params: issueParams('motion_target') })
      }
      const end = cueEnd(cue)
      const until = end === undefined ? undefined : order(end)
      if (from === undefined || (end !== undefined && until === undefined)) return
      if (until === undefined || until <= from || from < (ends.get(key) ?? 0)) {
        issue({ path, message: end === undefined ? 'Say when this movement ends: a cue that starts at a fraction, or as a phrase ends, needs until' : 'Give each track ordered, non-overlapping intervals of positive duration', params: issueParams('motion_interval') })
      }
      // The lengths of clips are known only once they are said, so a movement's ends are measured in one clip.
      else if (typeof cue.at === 'object' && typeof end === 'object' && !inOneClip(item.say, { from, to: until })) {
        issue({ path, message: 'Shorten this movement or split the step: its narration is said in several clips, and a movement stays in one', params: issueParams('cue_across_clips') })
      }
      ends.set(key, until ?? from)
    })
  }
}

type TeachableMember = PageMember<ComponentKinds<{ page: 'teachable' }>>

/**
 * The page a taught page holds: a lesson page of the teachable kinds (`page: 'teachable'`: words, drawings, plots,
 * controls and scenarios). It asks no questions (the tutor asks in the conversation) and shows no stored lecture files,
 * which belong to their lecture.
 */
const boardLessonPage = lessonPageOf(z.discriminatedUnion('kind', pageObjects.options
  .filter(member => boardComponents[member.shape.kind.value].page === 'teachable') as
  [TeachableMember, ...TeachableMember[]]))
  .superRefine(checkLessonPage)

/** What the tutor writes of a taught page: the page, and the TeX macros of its formulas. */
const taughtPageFields = { page: boardLessonPage, macros: lessonMacros.optional() }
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
