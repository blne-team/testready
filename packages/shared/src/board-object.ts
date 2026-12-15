import { z } from 'zod'
import { authoredIdPattern } from './ids.ts'
import { itemText } from './item.ts'
import { plotText } from './plot.ts'
import { materialReference } from './material.ts'
import { issueParams } from './schema-issues.ts'

/**
 * The one object model of a board (design/learning.md §5.3). Everything on a board is an object with an `id` and a
 * `kind`: a lesson's authored content on its pages, a learner's own items, and the tutor's drawings. Kinds fall into four
 * families. Where an object sits is its placement:
 *
 * - `page`: on a lesson page, in one of the page's regions (`region`). In a figure region its `box` is in percent of the
 *   region, so a figure stays exact at any size; in a flow region it has no box and stacks in order.
 * - `board`: on the board layer, at its `box` in board units (a learner's items over and around a lesson's pages, a
 *   learner's own board, the tutor's proposals).
 *
 * Each kind lists the placements it may take (`objectPlacements`), and `boardObject(placement)` is the schema of an object
 * in that placement: one definition of every kind, its fields and its rules, whichever container holds it. This module holds
 * the model's vocabulary (kinds, placements, palette, bounds, ids and boxes) and how an object reads as text;
 * `board-object-schema.ts` holds the schemas, which check a plot's expressions with mathjs, so only what validates objects
 * loads the parser.
 */
export const boardObjectFamilies = {
  /** Words: real HTML text, readable and selectable. Note, text and callout words are Markdown. */
  content: ['heading', 'text', 'label', 'callout', 'note'],
  /** Lines and shapes drawn inside their box. */
  drawing: ['rectangle', 'ellipse', 'line', 'arrow', 'path', 'stroke'],
  /** A stored image, or a material's original in a viewer. */
  media: ['image', 'document'],
  /** A figure drawn from data: functions and points on axes (plot.ts). */
  figure: ['plot'],
  /** Something the learner answers: a question holding one item (item.ts). */
  activity: ['question'],
  /** A page in the lesson format on the board layer, which the player plays step by step: a page the tutor taught. */
  lesson: ['lesson'],
} as const

export type BoardObjectFamily = keyof typeof boardObjectFamilies
export type BoardObjectKind = typeof boardObjectFamilies[BoardObjectFamily][number]
export const boardObjectKinds = Object.values(boardObjectFamilies).flat() as BoardObjectKind[]
/** The family of each kind. */
export const boardObjectFamily = Object.fromEntries(Object.entries(boardObjectFamilies)
  .flatMap(([family, kinds]) => kinds.map(kind => [kind, family]))) as Record<BoardObjectKind, BoardObjectFamily>

const boardPlacements = ['page', 'board'] as const
export type BoardPlacement = typeof boardPlacements[number]

/**
 * Where each kind may sit. Headings, callouts, paths and questions are authored on lesson pages; notes, freehand strokes,
 * document viewers and taught pages belong to the board layer, where learners and the tutor work.
 */
export const objectPlacements = {
  heading: ['page'],
  text: ['page', 'board'],
  label: ['page', 'board'],
  callout: ['page'],
  note: ['board'],
  rectangle: ['page', 'board'],
  ellipse: ['page', 'board'],
  line: ['page', 'board'],
  arrow: ['page', 'board'],
  path: ['page'],
  stroke: ['board'],
  image: ['page', 'board'],
  document: ['board'],
  plot: ['page', 'board'],
  question: ['page'],
  lesson: ['board'],
} as const satisfies Record<BoardObjectKind, readonly BoardPlacement[]>

/** The kinds that may take placement `P`. */
export type KindAt<P extends BoardPlacement> = {
  [K in BoardObjectKind]: P extends typeof objectPlacements[K][number] ? K : never
}[BoardObjectKind]

/**
 * The board's named colours, one palette for lessons, learners and the tutor. The page and the plain board each give
 * every name its own shade (the `--board-*` theme tokens), so a colour reads on either.
 */
export const boardColors = ['ink', 'yellow', 'green', 'blue', 'red', 'violet'] as const
export type BoardColor = typeof boardColors[number]

/** How a step can mark an object, and the tones of a callout. */
export const boardMarks = ['underline', 'circle', 'highlight'] as const
export const calloutTones = ['note', 'key', 'warning'] as const
export type BoardMark = typeof boardMarks[number]

/**
 * Bounds of one object, wherever it sits. A board-placed box lies within `coordinate` of the origin and is between
 * `minSize` and `dimension` wide and tall. `points` counts the numbers of a line, arrow or stroke (x, y pairs); a pen
 * stroke longer or wider than one item holds goes on in the next stroke item, from where the last one ends.
 * `textChars` bounds the Markdown of a text, note or callout, on a board and on a lesson page alike (a page scrolls what
 * outgrows its region). `altChars` bounds a description, long enough for a figure's full text alternative, and an object
 * cites at most `cites` sections. `pathChars` bounds a path's `d`, enough for a detailed traced figure.
 */
export const boardObjectLimits = {
  idChars: 40, headingChars: 120, textChars: 8000, labelChars: 80, altChars: 2000, cites: 32,
  points: 2000, pathChars: 50_000,
  coordinate: 1_000_000, dimension: 2400, minSize: 16,
} as const

/** The id an author gives an object, region, page or step of a lesson; unique in the whole lesson. */
export const lessonId = z.string().regex(authoredIdPattern).max(boardObjectLimits.idChars)
const coordinate = z.number().min(-boardObjectLimits.coordinate).max(boardObjectLimits.coordinate)
const side = z.number().min(boardObjectLimits.minSize).max(boardObjectLimits.dimension)
/** A box on the board, in board units. */
export const boardBox = z.strictObject({ x: coordinate, y: coordinate, width: side, height: side })
export type BoardBox = z.infer<typeof boardBox>
/**
 * The box an object takes on the board as the browser lays it out and measures it, in board units: a lesson object's
 * place on its page, which only the browser knows (a flow region stacks its objects by their rendered size). It may be
 * smaller than an item, down to nothing for an object scrolled out of its region.
 */
export const measuredBox = z.strictObject({
  x: coordinate, y: coordinate, width: z.number().min(0).max(boardObjectLimits.dimension), height: z.number().min(0).max(boardObjectLimits.dimension),
})
export type MeasuredBox = z.infer<typeof measuredBox>
/** The part of a board in view, in board units: any size, as a board zoomed out shows much of it at once. */
export const boardView = z.strictObject({
  x: coordinate, y: coordinate, width: z.number().min(0).max(2 * boardObjectLimits.coordinate), height: z.number().min(0).max(2 * boardObjectLimits.coordinate),
})
export type BoardView = z.infer<typeof boardView>
/** An area of the board as a `BoardView`, within the board's bounds. */
export function boardViewOf({ x, y, width, height }: { x: number; y: number; width: number; height: number }): BoardView {
  const { coordinate } = boardObjectLimits
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
  return { x: clamp(x, -coordinate, coordinate), y: clamp(y, -coordinate, coordinate), width: clamp(width, 0, 2 * coordinate), height: clamp(height, 0, 2 * coordinate) }
}


/**
 * A published material revision whose original a document viewer shows, and a page of it, from 1: a PDF's page, or the
 * section of that number of any other format (an audio or video section plays from its moment).
 */
export const documentRef = materialReference.pick({ materialId: true, revision: true })
/** A page of a material's original, from 1; a document has as many pages as its file holds. */
export const documentPageNumber = z.int().min(1)
/** One page of a material's original: what a document viewer shows, and what a learner may ask the tutor about. */
export const documentPageRef = documentRef.extend({ page: documentPageNumber }).strict()
export type DocumentRef = z.infer<typeof documentRef>
export type DocumentPageRef = z.infer<typeof documentPageRef>

/** A language tag, such as `en` or `pt-BR`. */
export const languageTag = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)


/**
 * A lesson's own bounds. A lesson holds any number of pages, regions, objects and steps; each object keeps the bounds of
 * its kind (`boardObjectLimits`, `itemLimits`, `plotLimits`), and a step's narration may be of any length, said in as many
 * clips as it needs (`narrationLimits`). `macros` and `macroChars` bound the TeX macros a lesson defines for all its
 * formulas and each definition; KaTeX bounds what they expand to (`maxExpand`).
 */
const lessonLimits = { macros: 500, macroChars: 2000 } as const

/**
 * A part of a formula a step can emphasize: the author wraps it in `\htmlData{part=name}{...}`, and `name` follows the
 * id rules. Only this one attribute is honoured; formulas trust no other HTML.
 */
export const lessonPartAttribute = 'part'

/** TeX macros for every formula of a lesson, such as `{ "\\R": "\\mathbb{R}" }`. */
export const lessonMacros = z.record(z.string().regex(/^\\[A-Za-z]+$/), z.string().trim().min(1).max(lessonLimits.macroChars))
  .refine(value => Object.keys(value).length <= lessonLimits.macros,
    { message: `A lesson defines at most ${lessonLimits.macros} macros`, params: issueParams('macros_many') })

/** Kinds that need a box, so a page places them in a figure region: drawings and figures. */
export const boxedKind = (kind: BoardObjectKind) => boardObjectFamily[kind] === 'drawing' || boardObjectFamily[kind] === 'figure'

/**
 * What `boardObjectText` reads of an object, by kind: every board object has these fields, as stored and as a learner
 * gets it (a question's item with or without its key).
 */
type ObjectWords =
  | { kind: typeof boardObjectFamilies.content[number]; text: string }
  | { kind: 'question'; item: Parameters<typeof itemText>[0] }
  | ({ kind: 'plot'; alt?: string } & Parameters<typeof plotText>[0])
  | { kind: 'lesson'; page: { steps: { say: string }[] } }
  | { kind: Exclude<BoardObjectKind, typeof boardObjectFamilies.content[number] | 'question' | 'plot' | 'lesson'>; alt?: string }

/** The words of one object, as the tutor, search and screen readers read them. */
export function boardObjectText(item: ObjectWords): string {
  switch (item.kind) {
    case 'heading': case 'label': case 'text': case 'callout': case 'note': return item.text
    case 'question': return itemText(item.item)
    case 'plot': return [item.alt, plotText(item)].filter(Boolean).join('\n')
    case 'lesson': return item.page.steps.map(step => step.say).filter(Boolean).join('\n')
    default: return item.alt ?? ''
  }
}

/**
 * Pieces of `text` of at most `max` characters, in order, joined back into `text`: whole segments of `granularity` (in
 * `language`) packed together, and a segment longer than `max` in pieces of the next finer granularity, down to characters.
 */
function packed(text: string, max: number, language: string | undefined, granularity: 'sentence' | 'word' | 'grapheme'): string[] {
  if (text.length <= max) return [text]
  const finer = { sentence: 'word', word: 'grapheme', grapheme: undefined } as const
  const parts: string[] = []
  let part = ''
  for (const { segment } of new Intl.Segmenter(language, { granularity }).segment(text)) {
    const pieces = segment.length > max && finer[granularity] ? packed(segment, max, language, finer[granularity]) : [segment]
    for (const piece of pieces) {
      if (part.length + piece.length > max) {
        parts.push(part)
        part = ''
      }
      part += piece
    }
  }
  return part ? [...parts, part] : parts
}

/**
 * Words for the board as the text items or notes they take, in order: one when they fit one item
 * (`boardObjectLimits.textChars`), else as many as they need, split between sentences of their `language`, so none of
 * them is left out. An excerpt the learner takes and a Mistake board's cards are laid out with it.
 */
export const boardTextParts = (text: string, language?: string) =>
  packed(text, boardObjectLimits.textChars, language, 'sentence').map(part => part.trim()).filter(Boolean)
