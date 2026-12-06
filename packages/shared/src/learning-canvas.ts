import { slidePage } from './lecture-deck.ts'
import { storedFileLimits } from './saas.ts'

/**
 * What a canvas holds. A lecture teaches from its slide deck (`lecture-deck.ts`), which the lecture canvas shows at
 * `canvasSizes.deck`; the canvas around it holds the author's and the learner's own items.
 */
export const canvasKinds = ['note', 'text', 'rectangle', 'ellipse', 'line', 'arrow', 'stroke', 'image', 'clip', 'slides'] as const
export const canvasColors = ['ink', 'blue', 'mint', 'amber', 'violet'] as const
export type CanvasKind = typeof canvasKinds[number]
export type CanvasColor = typeof canvasColors[number]
/** Kinds that show media: an image stored with the board, or the lecture's recording played from a moment. */
export const canvasMediaKinds = ['image', 'clip'] as const satisfies readonly CanvasKind[]

/**
 * Board bounds. `selected` items go with a question; a tutor proposal adds or edits at most `proposal` items and pins a
 * plain-text note of at most `tutorNote` characters. A proposal not kept on the board within `proposalTtlMs` expires.
 * Items are at least `minSize` and at most `dimension` wide and tall. Each board tool result lists up to `collisions`
 * overlapping item pairs.
 */
export const canvasLimits = {
  items: 240, text: 8000, points: 400, selected: 24, proposal: 32, tutorNote: 280, collisions: 20, bytes: 240_000,
  coordinate: 1_000_000, dimension: 2400, minSize: 16, layoutGap: 24, proposalTtlMs: 30 * 60_000,
} as const

/**
 * Images on a board: at most `perBoard` on a learner's board, each at most `bytes`, as large as an inline tutor image. A new
 * image counts for `claimMs`, long enough to be placed or proposed by the tutor; after that only images on the board count,
 * and images neither on the board nor in a tutor proposal are removed.
 */
export const boardImageLimits = { perBoard: 24, bytes: storedFileLimits.imageBytes, claimMs: storedFileLimits.imageClaimMs } as const

/**
 * Images authors add to a lecture, for its canvas and its deck's slides: at most `perLecture` (room for every slide of the
 * largest deck and the canvas around it), each at most `bytes`. A new image counts for `claimMs`, long enough to be
 * placed; after that only images the lecture's draft or publication uses count, and the others are removed.
 */
export const lectureImageLimits = { perLecture: 40, bytes: storedFileLimits.imageBytes, claimMs: storedFileLimits.imageClaimMs } as const

const columns = 3
const card = { width: 360, height: 220 }
/** The height of the controls a lecture's deck player shows below its slide. */
const deckControlsHeight = 64

/**
 * The size of a note, including one the tutor pins, the area the tutor keeps a new figure within, the smallest a clip
 * is shown at, so its caption and player have room, the cards and heading of a board laid out for the learner (a Mistake
 * board), `columns` cards to a row under a heading as wide as the row, and where a lecture's deck sits on its canvas.
 */
export const canvasSizes = {
  note: { width: 240, height: 156 }, figure: { width: 500, height: 350 }, clip: { width: 280, height: 190 },
  columns, card, heading: { width: card.width * columns + canvasLimits.layoutGap * (columns - 1), height: 72 },
  /** A slides player: a 16:9 page with its controls below. */
  slides: { width: 744, height: 470 },
  /** A lecture's deck player at the canvas origin: a slide at its full design size (`slidePage`) with its controls below. */
  deck: { x: 0, y: 0, width: slidePage.width, height: slidePage.height + deckControlsHeight },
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
  /** A slides player's document: a published revision of a study material that keeps its original document. */
  document?: { materialId: string; revision: number }
  /** The page a slides player opens at, from 1. */
  page?: number
  /**
   * What a note is about: a slides player or recording clip on the same board (`item`), at a page or a moment of it, or a
   * slide of the lecture's deck (`slide`). Opening the note shows the player there, and the player shows the notes about
   * the page, moment or slide it is at.
   */
  anchor?: { item: string; page?: number; timeMs?: number } | { slide: string }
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
