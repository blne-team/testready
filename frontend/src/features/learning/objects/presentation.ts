import { h, type VNode } from 'vue'
import type { FigurePose } from '@testready/shared'
import { drawing } from './drawing'

/** The same pose applies to a board object and to a named part inside a vector illustration. */
export function figureStyle(pose?: FigurePose) {
  if (!pose) return
  const { x = 0, y = 0, rotate = 0, scale = 1, scaleX, scaleY, opacity } = pose
  const [xOrigin, yOrigin] = pose.pivot ?? [scaleX === undefined ? 50 : 0, scaleY === undefined ? 50 : 100]
  return {
    transform: `translate(${x}%, ${y}%) rotate(${rotate}deg) scale(${scale * (scaleX ?? 1)}, ${scale * (scaleY ?? 1)})`,
    transformOrigin: `${xOrigin}% ${yOrigin}%`, opacity,
  }
}

/** A second stroke reveals the route without hiding the underlying drawing. */
export function traceStroke(fraction: number) {
  return { pathLength: 1, 'stroke-dasharray': `${fraction} 1`, class: 'stroke-board-accent', 'stroke-width': drawing.width * 2, fill: 'none' }
}

/**
 * A named part of an SVG figure (an illustration's element, an image's region) in its pose, with what marks it drawn
 * `under` and `over` it, which move with it. Only the part reads the animation clock, so its artwork and the rest of the
 * figure stay mounted. A trace overlays a second stroke, copied from the part's own shape.
 */
export function MovingPart({ sample, shape, under = [], over = [] }: { sample: () => FigurePose; shape: VNode; under?: VNode[]; over?: VNode[] }) {
  const pose = sample()
  const layers = [...under, shape]
  if (pose.trace) {
    const { id: _id, class: _class, ...geometry } = shape.props!
    layers.push(h(shape.type as string, { ...geometry, ...traceStroke(pose.trace) }))
  }
  return h('g', { style: { transformBox: 'fill-box', ...figureStyle(pose) } }, [...layers, ...over])
}
