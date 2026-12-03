export const canvasKinds = ['note', 'text', 'rectangle', 'ellipse', 'line', 'arrow', 'stroke'] as const
export const canvasColors = ['ink', 'blue', 'mint', 'amber', 'violet'] as const
export type CanvasKind = typeof canvasKinds[number]
export type CanvasColor = typeof canvasColors[number]

export const canvasLimits = {
  items: 240, text: 8000, points: 400, selected: 8, proposal: 32, bytes: 240_000,
  coordinate: 1_000_000, dimension: 2400,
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
export type TutorCanvasChange = { x: number; y: number } | { item: CanvasItem } | null

export interface TutorCanvasItem {
  outputId: string
  action: TutorCanvasAction
  item: CanvasItem
}

export interface CanvasProposal {
  shapes: CanvasShape[]
  updates: CanvasItem[]
}
