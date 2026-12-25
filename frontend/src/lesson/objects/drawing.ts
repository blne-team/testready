import type { ComponentKinds } from '@testready/shared'

export type DrawingKind = ComponentKinds<{ family: 'drawing' }>

/**
 * How drawings are drawn, in pixels of their box: the stroke width, dash pattern, corner radius and the inset that keeps a
 * stroke inside its box; the arrowhead's length (a share of the box's shorter side, within bounds) and spread; a filled
 * shape's opacity; and the pen and highlighter, smoothed by perfect-freehand (the pen thins as it speeds up; the
 * highlighter is wide, keeps its width and is translucent). A stroke is drawn to its last point (`last`), so a long stroke
 * the board keeps in several items reads as one line where one item ends and the next begins. A marked part of a figure
 * is outlined at the stroke width or glows under a wide translucent stroke (`mark`), and a trace is twice the width.
 */
export const drawing = {
  width: 3, dash: '8 7', radius: 4, inset: 2, fillOpacity: 0.2,
  head: { ratio: 0.14, min: 9, max: 18, spread: 0.45 },
  pen: { size: 4, thinning: 0.55, smoothing: 0.5, streamline: 0.45, simulatePressure: true, last: true },
  highlighter: { size: 22, thinning: 0, smoothing: 0.5, streamline: 0.45, simulatePressure: false, last: true },
  highlighterOpacity: 0.38,
  mark: { glow: 20, glowOpacity: 0.6 },
} as const
