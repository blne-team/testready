import { boardLimits, newId, type BoardItem } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { collisions } from '../../src/tutor/board-layout'

type Box = BoardItem['box']
function item(kind: 'text' | 'label' | 'note' | 'ellipse' | 'rectangle', box: Partial<Box> = {}): BoardItem {
  const placed = { id: newId(), box: { x: 0, y: 0, width: 20, height: 20, ...box }, color: 'ink' } as const
  return kind === 'ellipse' || kind === 'rectangle' ? { ...placed, kind, fill: false, dashed: false } : { ...placed, kind, text: '' }
}
/** A line, arrow or stroke through points in percent of its box. */
function drawn(kind: 'line' | 'arrow' | 'stroke', box: Box, points: number[]): BoardItem {
  const placed = { id: newId(), box, color: 'ink', points } as const
  return kind === 'stroke' ? { ...placed, kind } : { ...placed, kind, dashed: false }
}

describe('board layout collisions', () => {
  it('requires positive box overlap and allows words fully inside an ellipse', () => {
    const shape = item('ellipse', { width: 40, height: 40 })
    const contained = item('text', { x: 20, y: 20 })
    const label = item('label', { x: 10, y: 10 })
    const outside = item('text', { x: 20, y: 21 })
    const touching = item('note', { x: 40 })
    expect(collisions([shape, contained, label, outside, touching], id => id === shape.id, [])).toEqual([[shape.id, outside.id]])
  })

  it('finds interior crossings of polylines placed in percent of their box and ignores edge and corner contacts', () => {
    const box = item('note', { x: 10, y: 10 })
    const onEdge = drawn('line', { x: 0, y: 10, width: 40, height: 16 }, [0, 0, 100, 0])
    const atCorner = drawn('arrow', { x: 0, y: 0, width: 20, height: 20 }, [0, 100, 100, 0])
    // From (40, 40) up to (40, 20), then left to (0, 20).
    const crossing = drawn('arrow', { x: 0, y: 20, width: 40, height: 20 }, [100, 100, 100, 0, 0, 0])
    expect(collisions([onEdge, atCorner, crossing, box], () => true, [])).toEqual([[crossing.id, box.id]])
  })

  it('exempts an attached line but counts a stroke with the same endpoints', () => {
    const box = item('rectangle', { x: 10, y: 10 })
    const points = [0, 100, 100, 100, 50, 100]
    const place = { x: 0, y: 0, width: 20, height: 20 }
    const line = drawn('line', place, points)
    const stroke = drawn('stroke', place, points)
    expect(collisions([box, line, stroke], () => true, [])).toEqual([[box.id, stroke.id]])
  })

  it('count overlaps with the lesson\'s objects at their measured boxes, which never move, first', () => {
    const label = item('label', { x: 100, y: 100, width: 80, height: 30 })
    const heading = { id: 'title', kind: 'heading' as const, box: { x: 90, y: 90, width: 300, height: 40 } }
    // A lesson arrow at its measured box crosses only what its points cross.
    const arrow = { id: 'flow', kind: 'arrow' as const, box: { x: 0, y: 200, width: 400, height: 10 }, points: [0, 50, 100, 50] }
    const below = item('note', { x: 150, y: 190, width: 60, height: 30 })
    expect(collisions([label, below], () => true, [heading, arrow])).toEqual([['title', label.id], ['flow', below.id]])
    // Two lesson objects never collide with each other, nor with items nobody changed.
    expect(collisions([label], () => false, [heading, { ...heading, id: 'other' }])).toEqual([])
  })

  it('caps results in board order', () => {
    const changed = item('text')
    const labels = Array.from({ length: boardLimits.collisions + 1 }, () => item('text'))
    expect(collisions([changed, ...labels], id => id === changed.id, [])).toEqual(
      labels.slice(0, boardLimits.collisions).map(label => [changed.id, label.id]),
    )
  })
})
