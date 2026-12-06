import { z } from 'zod'
import { speechLimits } from './hosted-ai.ts'
import { uuidPattern } from './ids.ts'
import { storedFileLimits } from './saas.ts'

/**
 * A lecture is taught from one slide deck. Each slide uses one of a small set of designed layouts, and every text field
 * has a budget its layout can show at full size, so a slide never overflows and never becomes a wall of text. While a
 * slide is presented its narration plays beat by beat: a beat that names an element reveals and highlights it, and
 * elements no beat names show from the start.
 *
 * Text fields take inline Markdown: emphasis, inline code and `$…$` math. Formulas are TeX without delimiters.
 */
export const deckLimits = {
  slides: 16, minSlides: 4, titleChars: 70, subtitleChars: 160,
  points: 4, pointChars: 140, summaryPoints: 5, objectives: 4,
  paragraphChars: 320, captionChars: 160, altChars: 240,
  formulaChars: 200, legend: 5, symbolChars: 40, meaningChars: 90,
  exampleSteps: 6, stepChars: 180,
  columnPoints: 4, tableColumns: 4, tableRows: 6, cellChars: 70,
  diagramNodes: 8, diagramEdges: 10, nodeIdChars: 20, nodeLabelChars: 48, edgeLabelChars: 32,
  sources: 4,
  /** The longest focus name a beat can carry (see `slideFocusNames`), such as `objective:3`. */
  focusChars: 24,
  /** Each beat is read aloud in one speech request (see `narrationLimits`). */
  beats: 8, beatChars: Math.min(700, speechLimits.textChars), minNarrationWords: 25, maxNarrationWords: 230,
  narrationChars: 2400,
} as const

/**
 * A deck's prepared narration: for each slide whose every beat has its clip, the clips of its beats in beat order. Clips
 * are synthesized once, when the deck is prepared or published, so playback starts at once and each beat's reveal follows
 * its own clip. Slides without clips have no audio.
 */
export type LectureNarration = Record<string, string[]>

/**
 * A narration clip is named by the SHA-256 (hex) of what decides its audio: the speech provider, model and voice, the
 * site's content language and the beat's text. Unchanged beats are never synthesized again and identical beats share a clip.
 */
export const narrationClip = /^[0-9a-f]{64}$/

export const narrationLimits = {
  /** Every beat of the largest deck, so one request prepares a whole deck. */
  clips: deckLimits.slides * deckLimits.beats,
  /** Speech requests in flight at once while a deck is prepared. */
  concurrency: 4,
  /** A clip never changes under its name, so the browser may keep it. */
  browserCacheSeconds: storedFileLimits.cacheSeconds,
} as const

/** A slide is drawn on a fixed 16:9 page and scaled to fit wherever it is shown. */
export const slidePage = { width: 1280, height: 720 } as const

const text = (max: number) => z.string().trim().min(1).max(max)
const id = z.string().regex(uuidPattern)

const slideReference = z.strictObject({ materialId: id, revision: z.number().int().nonnegative(), sectionId: z.string().min(1).max(120) })

const nodeId = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).max(deckLimits.nodeIdChars)
/** A flow diagram the slide draws itself: labelled nodes joined by labelled arrows, laid out across or down the page. */
const slideDiagram = z.strictObject({
  kind: z.literal('diagram'),
  direction: z.enum(['across', 'down']),
  nodes: z.array(z.strictObject({ id: nodeId, label: text(deckLimits.nodeLabelChars), shape: z.enum(['box', 'round', 'decision']) }))
    .min(2).max(deckLimits.diagramNodes),
  edges: z.array(z.strictObject({ from: nodeId, to: nodeId, label: z.string().trim().max(deckLimits.edgeLabelChars) })).max(deckLimits.diagramEdges),
}).refine(diagram => {
  const nodes = new Set(diagram.nodes.map(node => node.id))
  return nodes.size === diagram.nodes.length && diagram.edges.every(edge => nodes.has(edge.from) && nodes.has(edge.to) && edge.from !== edge.to)
}, { message: 'Node ids must be distinct and every arrow must join two different nodes of the diagram', params: { deck: 'diagram_links' } })

/**
 * What a slide shows beside or instead of its text: a diagram, a formula, an image stored with the lecture (an upload or
 * an illustration the site generated), a page of a study material's original document, or the lecture recording from a
 * moment.
 */
export const slideVisual = z.discriminatedUnion('kind', [
  slideDiagram,
  z.strictObject({ kind: z.literal('formula'), tex: text(deckLimits.formulaChars) }),
  z.strictObject({ kind: z.literal('image'), media: id, alt: text(deckLimits.altChars) }),
  z.strictObject({ kind: z.literal('page'), materialId: id, revision: z.number().int().nonnegative(), page: z.number().int().positive() }),
  z.strictObject({ kind: z.literal('clip'), startMs: z.number().int().min(0) }),
])

/** A short boxed remark: a rule to apply, a common mistake to avoid, or a tip. */
const slideCallout = z.strictObject({ tone: z.enum(['rule', 'mistake', 'tip']), text: text(deckLimits.paragraphChars) })

/**
 * The elements of a slide a beat can name: each `single` element by its name, and each `numbered` part as `name:N`, counted
 * from 0 (`point:0`, `row:3`). Which of them a slide has depends on its layout and content (see `slideFocus`).
 */
const slideFocusNames = {
  single: ['title', 'subtitle', 'visual', 'callout', 'formula', 'problem', 'check', 'note', 'caption'],
  numbered: ['objective', 'point', 'step', 'legend', 'column', 'row'],
} as const
type SingleFocus = typeof slideFocusNames.single[number]
type NumberedFocus = typeof slideFocusNames.numbered[number]
export type SlideFocusName = SingleFocus | NumberedFocus
/** The focus names as instructions to a model or an agent list them. */
export const slideFocusSummary = `${slideFocusNames.single.join(', ')}, or zero-based ${slideFocusNames.numbered.map(name => `${name}:N`).join(', ')}`

/** One stretch of narration and the element it is about (see `slideFocus`), or null for the slide as a whole. */
const slideBeat = z.strictObject({ say: text(deckLimits.beatChars), focus: z.string().max(deckLimits.focusChars).nullable() })

const common = {
  title: text(deckLimits.titleChars),
  narration: z.array(slideBeat).min(1).max(deckLimits.beats),
}
const points = (max: number) => z.array(text(deckLimits.pointChars)).min(1).max(max)

/** Builds the nine slide layouts for saved slides and for the drafter's labelled result. */
export function slideLayouts<Identity extends { id?: z.ZodString }, Source extends z.ZodType, Visual extends z.ZodType, Question extends z.ZodType>(
  identity: Identity, source: Source, visual: Visual, question: Question,
) {
  const fields = { ...identity, ...common, sources: z.array(source).max(deckLimits.sources) }
  return z.discriminatedUnion('layout', [
    /** The opening slide: what the lecture is about and what the learner will be able to do. */
    z.strictObject({ ...fields, layout: z.literal('title'), subtitle: z.string().trim().max(deckLimits.subtitleChars), objectives: points(deckLimits.objectives) }),
    /** One idea: up to four points, with an optional visual and callout. */
    z.strictObject({ ...fields, layout: z.literal('concept'), points: points(deckLimits.points), visual: visual.nullable(), callout: slideCallout.nullable() }),
    /** A formula large, each symbol explained, and when to use it. */
    z.strictObject({ ...fields, layout: z.literal('formula'), tex: text(deckLimits.formulaChars),
      legend: z.array(z.strictObject({ symbol: text(deckLimits.symbolChars), meaning: text(deckLimits.meaningChars) })).min(1).max(deckLimits.legend),
      note: z.string().trim().max(deckLimits.paragraphChars) }),
    /** A worked example: the problem, each step of the reasoning, and the check that confirms the answer. */
    z.strictObject({ ...fields, layout: z.literal('example'), problem: text(deckLimits.paragraphChars),
      steps: z.array(text(deckLimits.stepChars)).min(2).max(deckLimits.exampleSteps), check: text(deckLimits.paragraphChars),
      visual: visual.nullable() }),
    /** Two things side by side. */
    z.strictObject({ ...fields, layout: z.literal('compare'),
      columns: z.array(z.strictObject({ heading: text(deckLimits.titleChars), points: points(deckLimits.columnPoints) })).length(2) }),
    /** A small table, such as values to look up or cases to tell apart. */
    z.strictObject({ ...fields, layout: z.literal('table'), header: z.array(text(deckLimits.cellChars)).min(2).max(deckLimits.tableColumns),
      rows: z.array(z.array(z.string().trim().max(deckLimits.cellChars)).min(2).max(deckLimits.tableColumns)).min(1).max(deckLimits.tableRows),
      note: z.string().trim().max(deckLimits.paragraphChars) })
      .refine(value => {
        const { rows, header } = value as { rows: string[][]; header: string[] }
        return rows.every(row => row.length === header.length)
      }, { message: 'Every row needs one cell per column', params: { deck: 'table_row_width' } }),
    /** A visual that fills the slide, with a caption. */
    z.strictObject({ ...fields, layout: z.literal('visual'), visual, caption: z.string().trim().max(deckLimits.captionChars) }),
    /** A question of the collection's practice sets for the learner to answer before moving on. */
    z.strictObject({ ...fields, layout: z.literal('quiz'),
      question }),
    /** What to remember. */
    z.strictObject({ ...fields, layout: z.literal('summary'), points: points(deckLimits.summaryPoints) }),
  ])
}

/** The practice question a quiz slide asks: a question of one published version of a practice set. */
const quizQuestion = z.strictObject({ slug: id, version: z.number().int().positive(), id })
export type QuizQuestionRef = z.infer<typeof quizQuestion>

const lectureSlide = slideLayouts({ id }, slideReference, slideVisual, quizQuestion)

export type LectureSlide = z.infer<typeof lectureSlide>
export type SlideLayout = LectureSlide['layout']
export type SlideVisual = z.infer<typeof slideVisual>
export type SlideDiagram = z.infer<typeof slideDiagram>
/** The visual kinds, in the order of `slideVisual`'s options. */
export const slideVisualKinds = slideVisual.options.map(option => option.shape.kind.value)

/** The elements of `slide` a beat can name (see `slideFocusNames`). */
export function slideFocus(slide: LectureSlide): string[] {
  const numbered = (name: NumberedFocus, count: number) => Array.from({ length: count }, (_, index) => `${name}:${index}` as const)
  return ((): (SingleFocus | `${NumberedFocus}:${number}`)[] => {
    switch (slide.layout) {
      case 'title': return ['title', ...slide.subtitle ? ['subtitle' as const] : [], ...numbered('objective', slide.objectives.length)]
      case 'concept': return ['title', ...numbered('point', slide.points.length), ...slide.visual ? ['visual' as const] : [], ...slide.callout ? ['callout' as const] : []]
      case 'formula': return ['title', 'formula', ...numbered('legend', slide.legend.length), ...slide.note ? ['note' as const] : []]
      case 'example': return ['title', 'problem', ...numbered('step', slide.steps.length), 'check', ...slide.visual ? ['visual' as const] : []]
      case 'compare': return ['title', ...numbered('column', slide.columns.length)]
      case 'table': return ['title', ...numbered('row', slide.rows.length), ...slide.note ? ['note' as const] : []]
      case 'visual': return ['title', 'visual', ...slide.caption ? ['caption' as const] : []]
      case 'quiz': return ['title']
      case 'summary': return ['title', ...numbered('point', slide.points.length)]
    }
  })()
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
const words = (value: string) => [...wordSegmenter.segment(value)].filter(segment => segment.isWordLike).length

/**
 * What a deck's own rules can find wrong, beyond each field's type and length. Each custom validation issue of a deck
 * carries its kind in `params.deck` (with the values its message names), so editors can show it in their own words.
 */
export type DeckProblem =
  | { deck: 'slide_ids_repeated' }
  | { deck: 'first_slide_not_title' }
  | { deck: 'question_repeated' }
  | { deck: 'focus_missing'; focus: string }
  | { deck: 'narration_too_long'; chars: number }
  | { deck: 'narration_too_short'; words: number }
  | { deck: 'narration_too_many_words'; words: number }
  | { deck: 'diagram_links' }
  | { deck: 'table_row_width' }

/** A slide's narration as one text. */
export const slideNarration = (slide: LectureSlide) => slide.narration.map(beat => beat.say).join(' ')

/** The problems with a slide's narration, each with its message: beats naming elements the slide lacks, and narration too short or too long. */
function narrationProblems(slide: LectureSlide): { problem: DeckProblem; message: string }[] {
  const focus = new Set(slideFocus(slide))
  const said = slideNarration(slide)
  const count = words(said)
  return [
    ...slide.narration.flatMap(beat => beat.focus !== null && !focus.has(beat.focus)
      ? [{ problem: { deck: 'focus_missing', focus: beat.focus } as const, message: `A beat names "${beat.focus}", which this slide does not have` }] : []),
    ...said.length > deckLimits.narrationChars ? [{ problem: { deck: 'narration_too_long', chars: deckLimits.narrationChars } as const,
      message: `The narration is longer than ${deckLimits.narrationChars} characters` }] : [],
    ...count < deckLimits.minNarrationWords ? [{ problem: { deck: 'narration_too_short', words: deckLimits.minNarrationWords } as const,
      message: `The narration is shorter than ${deckLimits.minNarrationWords} words` }] : [],
    ...count > deckLimits.maxNarrationWords ? [{ problem: { deck: 'narration_too_many_words', words: deckLimits.maxNarrationWords } as const,
      message: `The narration is longer than ${deckLimits.maxNarrationWords} words` }] : [],
  ]
}

/**
 * A lecture's deck: distinct slide ids, a title slide first, each question asked once, and narration that fits its slide.
 * A question keeps its id across its set's releases, so a question is the same in every release of its set.
 */
export const lectureDeck = z.strictObject({
  slides: z.array(lectureSlide).min(deckLimits.minSlides).max(deckLimits.slides),
}).superRefine((deck, context) => {
  const problem = (params: DeckProblem, message: string, path: (string | number)[]) => context.addIssue({ code: 'custom', message, path, params })
  const ids = new Set(deck.slides.map(slide => slide.id))
  if (ids.size !== deck.slides.length) problem({ deck: 'slide_ids_repeated' }, 'Slide ids must be distinct', ['slides'])
  if (deck.slides[0]?.layout !== 'title') problem({ deck: 'first_slide_not_title' }, 'The first slide must use the title layout', ['slides', 0])
  const asked = deck.slides.flatMap(slide => slide.layout === 'quiz' ? [`${slide.question.slug}:${slide.question.id}`] : [])
  if (new Set(asked).size !== asked.length) problem({ deck: 'question_repeated' }, 'Each question is asked at most once', ['slides'])
  deck.slides.forEach((slide, index) => narrationProblems(slide).forEach(({ problem: params, message }) =>
    problem(params, message, ['slides', index, 'narration'])))
})

export type LectureDeck = z.infer<typeof lectureDeck>

/** A slide's words as plain lines, for the tutor and for search: its title, its text and its narration. */
export function slideText(slide: LectureSlide): string {
  const visual = (value: SlideVisual | null) => !value ? [] : value.kind === 'diagram'
    ? [...value.nodes.map(node => node.label), value.edges.map(edge => `${value.nodes.find(node => node.id === edge.from)?.label} → ${value.nodes.find(node => node.id === edge.to)?.label}${edge.label ? ` (${edge.label})` : ''}`).join('; ')]
    : value.kind === 'formula' ? [value.tex] : value.kind === 'image' ? [value.alt] : []
  const body = ((): string[] => {
    switch (slide.layout) {
      case 'title': return [slide.subtitle, ...slide.objectives]
      case 'concept': return [...slide.points, ...visual(slide.visual), ...slide.callout ? [slide.callout.text] : []]
      case 'formula': return [slide.tex, ...slide.legend.map(entry => `${entry.symbol}: ${entry.meaning}`), slide.note]
      case 'example': return [slide.problem, ...slide.steps.map((step, index) => `${index + 1}. ${step}`), slide.check, ...visual(slide.visual)]
      case 'compare': return slide.columns.flatMap(column => [column.heading, ...column.points])
      case 'table': return [slide.header.join(' | '), ...slide.rows.map(row => row.join(' | ')), slide.note]
      case 'visual': return [...visual(slide.visual), slide.caption]
      case 'quiz': return []
      case 'summary': return slide.points
    }
  })()
  return [slide.title, ...body.filter(Boolean), slideNarration(slide)].join('\n')
}
