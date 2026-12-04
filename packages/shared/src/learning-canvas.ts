export const canvasKinds = ['note', 'text', 'rectangle', 'ellipse', 'line', 'arrow', 'stroke'] as const
export const canvasColors = ['ink', 'blue', 'mint', 'amber', 'violet'] as const
export type CanvasKind = typeof canvasKinds[number]
export type CanvasColor = typeof canvasColors[number]

/**
 * Board bounds. `selected` items go with a question; a tutor proposal adds or edits at most `proposal` items and pins a
 * plain-text note of at most `tutorNote` characters. A proposal not kept on the board within `proposalTtlMs` expires.
 * Items are at least `minSize` and at most `dimension` wide and tall.
 */
export const canvasLimits = {
  items: 240, text: 8000, points: 400, selected: 8, proposal: 32, tutorNote: 280, bytes: 240_000,
  coordinate: 1_000_000, dimension: 2400, minSize: 16, layoutGap: 24, proposalTtlMs: 30 * 60_000,
} as const

/** The size of a note, including one the tutor pins, and the area the tutor keeps a new figure within. */
export const canvasSizes = { note: { width: 240, height: 156 }, figure: { width: 500, height: 350 } } as const

export interface CanvasShape {
  kind: CanvasKind
  x: number
  y: number
  width: number
  height: number
  text: string
  color: CanvasColor
  points?: number[]
}

export interface CanvasItem extends CanvasShape {
  id: string
}

export interface LearningCanvas {
  revision: number | null
  items: CanvasItem[]
  tutorItems?: TutorCanvasItem[]
}

export type TutorCanvasAction = 'note' | 'drawing'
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
