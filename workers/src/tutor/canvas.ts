import { z } from 'zod'
import { canvasColors, canvasKinds, canvasLimits, canvasSizes, newId, type CanvasItem, type CanvasProposal, type TutorStreamEvent } from '@testready/shared'
import { badRequest, uuid } from '../platform/http'
import { tutorTool } from './tool'

/** Board items, as learners save them and the tutor proposes them; one schema for both, built from the shared limits. */
const coordinate = z.number().min(-canvasLimits.coordinate).max(canvasLimits.coordinate)
const size = z.number().min(canvasLimits.minSize).max(canvasLimits.dimension)
const segmentKinds: readonly string[] = ['line', 'arrow', 'stroke'] satisfies (typeof canvasKinds[number])[]
const shapeFields = {
  x: coordinate,
  y: coordinate,
  width: size,
  height: size,
  color: z.enum(canvasColors),
  text: z.string().max(canvasLimits.text),
  points: z.array(z.number().min(-canvasLimits.dimension).max(canvasLimits.dimension)).min(4).max(canvasLimits.points).optional()
    .describe('Line, arrow and stroke only: x,y pairs relative to the shape\'s x and y, such as [0,0,120,0].'),
}

/** Lines, arrows and strokes need an even number of points and no text; other kinds have no points. */
const checkSegment = (shape: { kind: string; points?: number[] }, context: z.RefinementCtx) => {
  const segment = segmentKinds.includes(shape.kind)
  if (segment !== !!shape.points || (shape.points && shape.points.length % 2)) {
    context.addIssue({ code: 'custom', message: 'Lines, arrows and strokes need an even number of points; other kinds have none.' })
  }
}
const normalized = <T extends { kind: string; text: string }>(shape: T) => segmentKinds.includes(shape.kind) ? { ...shape, text: '' } : shape

/** What the tutor may draw: every kind except freehand strokes. */
const drawableKinds = z.enum(canvasKinds).exclude(['stroke'])
const drawnShape = z.object({ kind: drawableKinds, ...shapeFields })
const canvasItem = z.object({ id: z.string().regex(uuid), kind: z.enum(canvasKinds), ...shapeFields }).superRefine(checkSegment).transform(normalized)
const items = z.array(canvasItem).max(canvasLimits.items)

export function readCanvasItems(value: unknown): CanvasItem[] {
  const parsed = items.safeParse(value)
  if (!parsed.success) return badRequest()
  const result: CanvasItem[] = parsed.data
  if (new Set(result.map(item => item.id)).size !== result.length ||
      new TextEncoder().encode(JSON.stringify(result)).length > canvasLimits.bytes) return badRequest()
  return result
}

const itemId = z.string().regex(uuid)
const itemIds = z.array(itemId).min(1).max(canvasLimits.proposal)
const patch = z.object({ id: itemId, ...z.object(shapeFields).omit({ points: true }).partial().shape })
const clamp = (value: number) => Math.max(-canvasLimits.coordinate, Math.min(canvasLimits.coordinate, value))

export const canvasDrawingInstructions = `The learner studies on a board. Use read_board to see the board and selection.
Use add_items, update_items, connect, arrange or remove_items when a diagram or edit helps. The learner can keep or undo your changes together.
Put a brief plain-text note in add_items under pin when there is something worth pinning. Name sources by title in that note.
Kinds are ${drawableKinds.options.join(', ')}; colors are ${canvasColors.join(', ')}.
Coordinates are pixels from the top left of each shape. Fit a new figure within about ${canvasSizes.figure.width} by ${canvasSizes.figure.height}, with short labels and room between shapes.
You can edit selected items and your new items, and remove only your new items.`

/** Work on an authorized board copy. The streamed snapshot contains just the changes to preview. */
export function boardTools(items: CanvasItem[], selection: string[], onEvent: (event: TutorStreamEvent) => void) {
  const original = new Map(items.map(item => [item.id, item]))
  let working = new Map(original)
  const selected = new Set(selection)
  let note: string | undefined

  function proposal(): CanvasProposal {
    const shapes: CanvasItem[] = []
    const updates: CanvasItem[] = []
    for (const [id, item] of working) {
      const before = original.get(id)
      if (!before) shapes.push(item)
      else if (before !== item) updates.push(item)
    }
    return { ...(note && { note }), shapes, updates }
  }

  function summary() {
    onEvent({ canvas: proposal() })
    return { board: [...working.values()].map(({ points: _points, text, ...item }) => ({
      ...item, selected: selected.has(item.id), ...(selected.has(item.id) || !original.has(item.id) ? { text } : {}),
    })) }
  }

  function mutate(next: Map<string, CanvasItem>, pinned = note) {
    const edited = [...next].filter(([id, item]) => original.get(id) !== item)
    if (next.size > canvasLimits.items || edited.length > canvasLimits.proposal ||
      new TextEncoder().encode(JSON.stringify(edited.map(([, item]) => item))).length > canvasLimits.bytes) {
      return { ...summary(), error: 'The drawing exceeds the board limits.' }
    }
    working = next
    note = pinned
    return summary()
  }

  const canEdit = (id: string) => working.has(id) && (!original.has(id) || selected.has(id))
  const tools = [
    tutorTool('read_board', 'Read the working board and the learner’s selection.', z.object({}), summary),
    tutorTool('add_items', 'Draw new board items or write a plain-text note to pin.', z.object({
      items: z.array(drawnShape).max(canvasLimits.proposal).optional(),
      pin: z.string().min(1).max(canvasLimits.tutorNote).optional(),
    }), ({ items = [], pin }) => {
      const added = new Map(working)
      for (const shape of items) {
        const segment = segmentKinds.includes(shape.kind)
        if (segment !== !!shape.points || (shape.points && shape.points.length % 2)) {
          return { ...summary(), error: 'Lines and arrows need complete point pairs. Other shapes have no points.' }
        }
        const id = newId()
        added.set(id, { ...normalized(shape), id })
      }
      return mutate(added, pin ? pin.replace(/\[\[source:\d+\]\]/gi, '').trim() : note)
    }),
    tutorTool('update_items', 'Edit selected or newly added items by id. Include just the fields that change.', z.object({
      items: z.array(patch).min(1).max(canvasLimits.proposal),
    }), ({ items }) => {
      if (items.some(item => !canEdit(item.id))) return { ...summary(), error: 'Only selected and newly added items can be edited.' }
      const next = new Map(working)
      for (const item of items) next.set(item.id, normalized({ ...next.get(item.id)!, ...item }))
      return mutate(next)
    }),
    tutorTool('connect', 'Draw an arrow from one item to another.', z.object({ from: itemId, to: itemId, color: z.enum(canvasColors) }),
      ({ from, to, color }) => {
        const a = working.get(from)
        const b = working.get(to)
        if (!a || !b || from === to) return { ...summary(), error: 'Use two different item ids from the board.' }
        const x1 = clamp(a.x + a.width / 2)
        const y1 = clamp(a.y + a.height / 2)
        const x2 = clamp(b.x + b.width / 2)
        const y2 = clamp(b.y + b.height / 2)
        const x = Math.min(x1, x2)
        const y = Math.min(y1, y2)
        const dx = Math.abs(x2 - x1)
        const dy = Math.abs(y2 - y1)
        if (dx > canvasLimits.dimension || dy > canvasLimits.dimension) return { ...summary(), error: 'The items are too far apart to connect.' }
        const id = newId()
        const item: CanvasItem = { id, kind: 'arrow', color, x, y, text: '',
          width: Math.max(canvasLimits.minSize, dx), height: Math.max(canvasLimits.minSize, dy), points: [x1 - x, y1 - y, x2 - x, y2 - y] }
        return mutate(new Map(working).set(id, item))
      }),
    tutorTool('arrange', 'Arrange the given selected or new items in a row or grid in the order given.', z.object({
      ids: itemIds, layout: z.enum(['row', 'grid']),
    }), ({ ids, layout }) => {
      if (ids.some(id => !canEdit(id))) return { ...summary(), error: 'Only selected and newly added items can be arranged.' }
      const ordered = [...new Set(ids)].map(id => working.get(id)!)
      const columns = layout === 'row' ? ordered.length : Math.ceil(Math.sqrt(ordered.length))
      const x = Math.min(...ordered.map(item => item.x))
      const y = Math.min(...ordered.map(item => item.y))
      const width = Math.max(...ordered.map(item => item.width)) + canvasLimits.layoutGap
      const height = Math.max(...ordered.map(item => item.height)) + canvasLimits.layoutGap
      const next = new Map(working)
      ordered.forEach((item, index) => next.set(item.id, {
        ...item, x: clamp(x + index % columns * width), y: clamp(y + Math.floor(index / columns) * height),
      }))
      return mutate(next)
    }),
    tutorTool('remove_items', 'Remove items you added in this turn.', z.object({ ids: itemIds }), ({ ids }) => {
      if (ids.some(id => !working.has(id) || original.has(id))) return { ...summary(), error: 'Only items added in this turn can be removed.' }
      const next = new Map(working)
      for (const id of ids) next.delete(id)
      return mutate(next)
    }),
  ]
  return { tools, proposal }
}
