export const canvasKinds = ['note', 'text', 'rectangle', 'ellipse', 'line', 'arrow', 'stroke', 'image', 'clip', 'slides', 'step', 'quiz'] as const
/**
 * Kinds only a lecture's author places. A step is a titled frame around one stage of the lecture; learners go through steps
 * in reading order (top to bottom, then left to right). A quiz asks one question of the collection's question bank, which
 * the learner answers on the canvas and the Worker grades.
 */
export const authoredCanvasKinds = ['step', 'quiz'] as const satisfies readonly (typeof canvasKinds[number])[]
export const canvasColors = ['ink', 'blue', 'mint', 'amber', 'violet'] as const
export type CanvasKind = typeof canvasKinds[number]
export type CanvasColor = typeof canvasColors[number]
/** Kinds that show media: an image stored with the board, or the lecture's recording played from a moment. */
export const canvasMediaKinds = ['image', 'clip'] as const satisfies readonly CanvasKind[]

/**
 * Board bounds. A step's narration is at most `narration` characters, and its items appear in at most `cues` steps of a
 * presentation. `selected` items go with a question; a tutor proposal adds or edits at most `proposal` items and pins a
 * plain-text note of at most `tutorNote` characters. A proposal not kept on the board within `proposalTtlMs` expires.
 * Items are at least `minSize` and at most `dimension` wide and tall. Each board tool result lists up to `collisions`
 * overlapping item pairs.
 */
export const canvasLimits = {
  items: 240, text: 8000, narration: 3000, cues: 40, points: 400, selected: 24, proposal: 32, tutorNote: 280, collisions: 20, bytes: 240_000,
  coordinate: 1_000_000, dimension: 2400, minSize: 16, layoutGap: 24, proposalTtlMs: 30 * 60_000,
} as const

/**
 * Images on a board: at most `perBoard` on a learner's board, each at most `bytes`, as large as an inline tutor image. A new
 * image counts for `claimMs`, long enough to be placed or proposed by the tutor; after that only images on the board count,
 * and images neither on the board nor in a tutor proposal are removed.
 */
export const boardImageLimits = { perBoard: 24, bytes: 2_100_000, claimMs: 60 * 60_000 } as const

const columns = 3
const card = { width: 360, height: 220 }

/**
 * The size of a note, including one the tutor pins, the area the tutor keeps a new figure within, the smallest a clip
 * is shown at, so its caption and player have room, and the cards and heading of a board laid out for the learner (a
 * lecture planned by the AI or a Mistake board), `columns` cards to a row under a heading as wide as the row, a quiz card
 * two cards wide, and the frame of a step.
 */
export const canvasSizes = {
  note: { width: 240, height: 156 }, figure: { width: 500, height: 350 }, clip: { width: 280, height: 190 },
  columns, card, heading: { width: card.width * columns + canvasLimits.layoutGap * (columns - 1), height: 72 },
  quiz: { width: 744, height: 260 },
  /** A slides player: a 16:9 page with its controls below. */
  slides: { width: 744, height: 470 },
  /** A clip on a laid-out lecture, twice the smallest size so the recording can be watched in place. */
  lectureClip: { width: 560, height: 380 },
  /** A box of a step's diagram, and the label over an arrow: its height, and how far above the arrow's middle it starts. */
  diagramNode: { width: 240, height: 96 }, arrowLabel: { height: 40, offset: 44 },
  /** The shortest key point card: half a note, so a one-line point still reads as a card. */
  keyPoint: { minHeight: 78 },
  /** The padding inside a step frame and the height of its title band. */
  step: { padding: 32, title: 64 },
  /**
   * How laid-out text is measured: about one character per `charWidth` pixels, `lineHeight` pixels a line, `padding`
   * above and below, and never shorter than `minHeight`.
   */
  text: { charWidth: 9, lineHeight: 24, padding: 32, minHeight: 64 },
} as const

export interface CanvasShape {
  kind: CanvasKind
  x: number
  y: number
  width: number
  height: number
  text: string
  color: CanvasColor
  points?: number[]
  /** An image's board image id, or a clip's lecture recording id. Media items use `text` as their description. */
  media?: string
  /** Where a clip starts in the lecture recording. */
  startMs?: number
  /** A quiz's question: one question of a practice set release in the lecture's collection. */
  question?: QuizQuestionRef
  /** A slides player's document: a published revision of a study material that keeps its original document. */
  document?: { materialId: string; revision: number }
  /** The page a slides player opens at, from 1. */
  page?: number
  /**
   * What a note is about: a slides player or recording clip on the same board (`item`), at a page or a moment of it.
   * Opening the note shows the player there, and the player shows the notes about the page or moment it is at.
   */
  anchor?: { item: string; page?: number; timeMs?: number }
  /** A step's narration: what the lecture says, read aloud or captioned, while the step is presented. */
  narration?: string
  /**
   * When an item inside a step appears as the step is presented, in ascending order from 1; items without a cue show
   * from the start. Only a lecture's author sets cues.
   */
  cue?: number
}

export interface QuizQuestionRef {
  slug: string
  version: number
  id: string
}

export interface CanvasItem extends CanvasShape {
  id: string
}

export interface LearningCanvas {
  revision: number | null
  /** The learner's own items. */
  items: CanvasItem[]
  /** A lecture's published canvas, shown under the learner's items; the learner does not move or edit it. */
  base?: CanvasItem[]
  tutorItems?: TutorCanvasItem[]
}

export type TutorCanvasAction = 'note' | 'drawing'
/** Keep a note at a place or a drawing as proposed, edit one kept item, or (null) discard a proposed drawing. */
export type TutorCanvasChange = { x: number; y: number } | { keep: true } | { item: CanvasItem } | null

export interface TutorCanvasItem {
  outputId: string
  action: TutorCanvasAction
  item: CanvasItem
}

/** What the tutor proposes for the board: a short note to pin, new shapes, and edits of selected items. */
export interface CanvasProposal {
  note?: string
  shapes: CanvasItem[]
  updates: CanvasItem[]
}

/** Reading order on a canvas: top to bottom, then left to right. */
export const readingOrder = (a: CanvasShape, b: CanvasShape) => a.y - b.y || a.x - b.x

/** Whether `item` lies wholly inside step `frame`, below its title band. Paths can run in either direction from their origin. */
function inFrame(item: CanvasShape, frame: CanvasShape) {
  const xs = item.points?.filter((_, index) => index % 2 === 0) ?? [0, item.width]
  const ys = item.points?.filter((_, index) => index % 2 === 1) ?? [0, item.height]
  return item.x + Math.min(...xs) >= frame.x && item.x + Math.max(...xs) <= frame.x + frame.width &&
    item.y + Math.min(...ys) >= frame.y + canvasSizes.step.title && item.y + Math.max(...ys) <= frame.y + frame.height
}

/**
 * The steps of a lecture canvas in reading order, each with the items it holds in the order they appear (by cue, then
 * reading order) and its cues. An item belongs to the first step, in reading order, that wholly contains it.
 */
export function lectureSteps<T extends CanvasItem>(items: T[]) {
  const frames = items.filter(item => item.kind === 'step').sort(readingOrder)
  const ordered = items.filter(item => item.kind !== 'step').sort((a, b) => (a.cue ?? 0) - (b.cue ?? 0) || readingOrder(a, b))
  const assigned = new Set<string>()
  return frames.map(frame => {
    const content = ordered.filter(item => !assigned.has(item.id) && inFrame(item, frame))
    content.forEach(item => assigned.add(item.id))
    return { frame, items: content, cues: [...new Set(content.flatMap(item => item.cue ?? []))] }
  })
}
