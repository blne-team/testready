import { canvasLimits, newId, type CanvasItem } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { collisions } from '../src/tutor/board-layout'

function item(kind: CanvasItem['kind'], fields: Partial<CanvasItem> = {}): CanvasItem {
  return { id: newId(), kind, color: 'ink', text: '', x: 0, y: 0, width: 20, height: 20, ...fields }
}

describe('board layout collisions', () => {
  it('requires positive box overlap and allows text fully inside an ellipse', () => {
    const shape = item('ellipse', { width: 40, height: 40 })
    const contained = item('text', { x: 20, y: 20 })
    const outside = item('text', { x: 20, y: 21 })
    const touching = item('note', { x: 40 })
    expect(collisions([shape, contained, outside, touching], id => id === shape.id)).toEqual([[shape.id, outside.id]])
  })

  it('finds interior crossings of relative polylines and ignores edge and corner contacts', () => {
    const box = item('note', { x: 10, y: 10 })
    const onEdge = item('line', { y: 10, points: [0, 0, 40, 0] })
    const atCorner = item('arrow', { points: [0, 20, 20, 0] })
    const crossing = item('arrow', { x: 40, y: 20, points: [0, 20, 0, 0, -40, 0] })
    expect(collisions([onEdge, atCorner, crossing, box], () => true)).toEqual([[crossing.id, box.id]])
  })

  it('exempts an attached line but counts a stroke with the same endpoints', () => {
    const box = item('rectangle', { x: 10, y: 10 })
    const points = [0, 20, 20, 20, 10, 20]
    const line = item('line', { points })
    const stroke = item('stroke', { points })
    expect(collisions([box, line, stroke], () => true)).toEqual([[box.id, stroke.id]])
  })

  it('caps results in board order', () => {
    const changed = item('text')
    const labels = Array.from({ length: canvasLimits.collisions + 1 }, () => item('text'))
    expect(collisions([changed, ...labels], id => id === changed.id)).toEqual(
      labels.slice(0, canvasLimits.collisions).map(label => [changed.id, label.id]),
    )
  })
})
