import { canvasLimits, canvasSizes, type CanvasColor, type CanvasKind } from '@testready/shared'

/** Colours of drawn items. They are painted on the board's canvas, so they are values rather than theme classes. */
export const canvasPalette: Record<CanvasColor, { stroke: string; fill: string }> = {
  ink: { stroke: '#344054', fill: '#eef1f6' },
  blue: { stroke: '#245fba', fill: '#e5efff' },
  mint: { stroke: '#197555', fill: '#e1f7ed' },
  amber: { stroke: '#835200', fill: '#fff2c7' },
  violet: { stroke: '#6944a7', fill: '#f0e9fb' },
}

export const boardColors = { selection: '#157cdd', textCard: 'rgba(255,255,255,.92)', snapshotBackground: '#ffffff' } as const

/**
 * Board geometry in world units: the gap around cards and items, the zoom range, how strongly the wheel zooms, the width
 * range of reading cards and the room an item needs beside them.
 */
export const documentLayout = {
  margin: 24, minZoom: .2, maxZoom: 3, wheelZoom: .0015, maxDocumentWidth: 760, minDocumentWidth: 200, sideColumn: 300,
} as const

/** Default sizes of new items. */
export const itemSizes = {
  note: canvasSizes.note, shape: { width: 132, height: 70 }, segment: 124, minimum: canvasLimits.minSize,
} as const

/** Kinds the tutor reads as text; a selection with any other kind also goes to the tutor as a picture. */
export const textKinds: readonly CanvasKind[] = ['note', 'text']
/** The longest side, in pixels, of the picture of selected items sent to the tutor. */
export const snapshotSide = 1600
