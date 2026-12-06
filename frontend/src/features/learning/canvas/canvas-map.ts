import { canvasSizes, type CanvasColor, type CanvasItem, type CanvasKind } from '@testready/shared'

/** Colours of drawn items. They are painted on the board's canvas, so they are values rather than theme classes. */
export const canvasPalette: Record<CanvasColor, { stroke: string; fill: string }> = {
  ink: { stroke: '#344054', fill: '#eef1f6' },
  blue: { stroke: '#245fba', fill: '#e5efff' },
  mint: { stroke: '#197555', fill: '#e1f7ed' },
  amber: { stroke: '#835200', fill: '#fff2c7' },
  violet: { stroke: '#6944a7', fill: '#f0e9fb' },
}

/** Card and snapshot backgrounds. Selections take the theme's primary colour, which the stage reads from the page. */
export const boardColors = { textCard: 'rgba(255,255,255,.92)', snapshotBackground: '#ffffff' } as const

/** The selection box: how far the pointer moves before a drag selects, its outline width and the opacity of its fill. */
export const selectionBox = { dragDistance: 4, strokeWidth: 1, fillOpacity: .12 } as const
export const pointerButtons = { primary: 0, middle: 1 } as const

/** How much one press of the zoom controls zooms out or in. */
export const zoomFactor = { out: .85, in: 1.18 } as const
export const defaultItemColors: Partial<Record<CanvasKind, CanvasColor>> & { shape: CanvasColor } = {
  note: 'amber', shape: 'blue',
}

/**
 * Board geometry in world units: the gap around cards and items, the background grid's spacing, the zoom range, how
 * strongly the wheel zooms and the width range of reading cards.
 */
export const documentLayout = {
  margin: 24, grid: 24, minZoom: .2, maxZoom: 3, maxPlayerControlsZoom: 2.5, wheelZoom: .0015, maxDocumentWidth: 760, minDocumentWidth: 200,
} as const

/**
 * How items are drawn, in world units: outline widths and corner radius; a pen stroke's starting box and the least
 * movement it records; an arrow's tip and how near a line the pointer still hits it; a note's text padding; and how far a
 * note's link to its moment sits from the note's edge.
 */
export const itemStyle = {
  outline: 1.4, selectedOutline: 3, cornerRadius: 6, inkStart: 16, inkStep: 3, arrowTip: 9, lineHit: 18, notePadding: 12,
  anchorInset: 8,
} as const

/** Default sizes of new items; an added image fits within `image`. */
export const itemSizes = {
  note: canvasSizes.note, shape: { width: 132, height: 70 }, segment: 124, image: { width: 360, height: 270 },
} as const

/** Media on the board: the caption band above a clip's player, in world units. */
export const boardMedia = { captionHeight: 28 } as const

/**
 * Kinds the tutor reads from their data: text, and clips by their moment in the recording. A selection with any other
 * kind also goes to the tutor as a picture.
 */
export const describedKinds: readonly CanvasKind[] = ['note', 'text', 'clip', 'slides']

/** Actual path endpoints can lie to the left or above the item's origin. */
export function drawingBounds(item: CanvasItem) {
  const { x, y, width, height, points } = item
  if (!points?.length) return { x, y, width, height }
  const xs = points.filter((_, index) => index % 2 === 0)
  const ys = points.filter((_, index) => index % 2 === 1)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  return { x: x + left, y: y + top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
}

export function canvasBounds(items: Pick<CanvasItem, 'x' | 'y' | 'width' | 'height'>[]) {
  const x = Math.min(...items.map(item => item.x))
  const y = Math.min(...items.map(item => item.y))
  const right = Math.max(...items.map(item => item.x + item.width))
  const bottom = Math.max(...items.map(item => item.y + item.height))
  return { x, y, width: right - x, height: bottom - y }
}
