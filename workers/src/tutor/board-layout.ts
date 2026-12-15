import { boardLimits, type BoardObjectKind, type MeasuredBox } from '@testready/shared'

/**
 * An object on the board, as collisions see it: its kind, its box in board units and, for a line, arrow or stroke, its
 * points in percent of the box. Board items and lesson objects at their measured boxes alike.
 */
export interface PlacedObject {
  id: string
  kind: BoardObjectKind
  box: MeasuredBox
  points?: number[]
}

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

interface ItemGeometry {
  kind: BoardObjectKind
  bounds: Bounds
  points?: number[]
}

function itemGeometry(item: PlacedObject): ItemGeometry {
  const { x, y, width, height } = item.box
  const bounds = { left: x, top: y, right: x + width, bottom: y + height }
  if (!item.points) return { kind: item.kind, bounds }
  // Points are x,y pairs in percent of the item's box.
  const points = item.points.map((value, index) => index % 2 ? y + value / 100 * height : x + value / 100 * width)
  return { kind: item.kind, bounds, points }
}

function contains(box: Bounds, x: number, y: number) {
  return box.left <= x && x <= box.right && box.top <= y && y <= box.bottom
}

/** Words written inside a rectangle or ellipse belong to it. */
function isLabelInShape(label: ItemGeometry, shape: ItemGeometry) {
  const { left, top, right, bottom } = label.bounds
  return (label.kind === 'text' || label.kind === 'label') && (shape.kind === 'rectangle' || shape.kind === 'ellipse') &&
    contains(shape.bounds, left, top) && contains(shape.bounds, right, bottom)
}

function segmentCrossesInterior(x1: number, y1: number, x2: number, y2: number, box: Bounds) {
  if (Math.max(x1, x2) <= box.left || Math.min(x1, x2) >= box.right ||
      Math.max(y1, y2) <= box.top || Math.min(y1, y2) >= box.bottom) return false

  // Clip the segment's parameter interval against each axis. Edge-only contact leaves no interval.
  let start = 0
  let end = 1
  if (x1 !== x2) {
    const left = (box.left - x1) / (x2 - x1)
    const right = (box.right - x1) / (x2 - x1)
    start = Math.max(start, Math.min(left, right))
    end = Math.min(end, Math.max(left, right))
  }
  if (y1 !== y2) {
    const top = (box.top - y1) / (y2 - y1)
    const bottom = (box.bottom - y1) / (y2 - y1)
    start = Math.max(start, Math.min(top, bottom))
    end = Math.min(end, Math.max(top, bottom))
  }
  return start < end
}

function pathCrossesBox(points: number[], box: Bounds, canAttach: boolean) {
  const end = points.length - 2
  if (canAttach && (contains(box, points[0]!, points[1]!) || contains(box, points[end]!, points[end + 1]!))) return false

  for (let index = 0; index < end; index += 2) {
    if (segmentCrossesInterior(points[index]!, points[index + 1]!, points[index + 2]!, points[index + 3]!, box)) return true
  }
  return false
}

function overlaps(a: ItemGeometry, b: ItemGeometry) {
  if (a.points && b.points) return false
  if (a.bounds.right <= b.bounds.left || b.bounds.right <= a.bounds.left ||
      a.bounds.bottom <= b.bounds.top || b.bounds.bottom <= a.bounds.top) return false

  if (a.points) return pathCrossesBox(a.points, b.bounds, a.kind !== 'stroke')
  if (b.points) return pathCrossesBox(b.points, a.bounds, b.kind !== 'stroke')
  return !isLabelInShape(a, b) && !isLabelInShape(b, a)
}

/**
 * Overlapping pairs in board order, each with at least one changed item: among the board's `items`, and between them and
 * `fixed` objects nothing changes (the lesson's objects on the board), which come first.
 */
export function collisions(items: PlacedObject[], changed: (id: string) => boolean, fixed: PlacedObject[]): [string, string][] {
  const layout = [
    ...fixed.map(item => ({ id: item.id, changed: false, geometry: itemGeometry(item) })),
    ...items.map(item => ({ id: item.id, changed: changed(item.id), geometry: itemGeometry(item) })),
  ]
  const pairs: [string, string][] = []
  for (let first = 0; first < layout.length; first++) {
    const a = layout[first]!
    for (let second = first + 1; second < layout.length; second++) {
      const b = layout[second]!
      if (!(a.changed || b.changed) || !overlaps(a.geometry, b.geometry)) continue
      pairs.push([a.id, b.id])
      if (pairs.length === boardLimits.collisions) return pairs
    }
  }
  return pairs
}
