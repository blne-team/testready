import { canvasLimits, type CanvasItem } from '@testready/shared'

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

interface ItemGeometry {
  kind: CanvasItem['kind']
  bounds: Bounds
  points?: number[]
}

function itemGeometry({ kind, x, y, width, height, points }: CanvasItem): ItemGeometry {
  if (!points) return { kind, bounds: { left: x, top: y, right: x + width, bottom: y + height } }
  // Polyline points are x,y pairs relative to the item's origin.
  const absolute = points.map((value, index) => value + (index % 2 ? y : x))
  const xs = absolute.filter((_, index) => index % 2 === 0)
  const ys = absolute.filter((_, index) => index % 2 === 1)
  return { kind, bounds: { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }, points: absolute }
}

function contains(box: Bounds, x: number, y: number) {
  return box.left <= x && x <= box.right && box.top <= y && y <= box.bottom
}

function isLabelInShape(label: ItemGeometry, shape: ItemGeometry) {
  const { left, top, right, bottom } = label.bounds
  return label.kind === 'text' && (shape.kind === 'rectangle' || shape.kind === 'ellipse') &&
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
  if (canAttach && (contains(box, points[0], points[1]) || contains(box, points[end], points[end + 1]))) return false

  for (let index = 0; index < end; index += 2) {
    if (segmentCrossesInterior(points[index], points[index + 1], points[index + 2], points[index + 3], box)) return true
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

/** Report pairs in board order, omitting overlaps between two untouched items. */
export function collisions(items: CanvasItem[], changed: (id: string) => boolean): [string, string][] {
  const layout = items.map(item => ({
    id: item.id, changed: changed(item.id), geometry: itemGeometry(item),
  }))
  const pairs: [string, string][] = []
  for (let first = 0; first < layout.length; first++) {
    const a = layout[first]
    for (let second = first + 1; second < layout.length; second++) {
      const b = layout[second]
      if (!(a.changed || b.changed) || !overlaps(a.geometry, b.geometry)) continue
      pairs.push([a.id, b.id])
      if (pairs.length === canvasLimits.collisions) return pairs
    }
  }
  return pairs
}
