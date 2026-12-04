import { z } from 'zod'
import { canvasColors, canvasKinds, canvasLimits, canvasSizes, type CanvasItem, type CanvasProposal } from '@testready/shared'
import { badRequest, uuid } from '../platform/http'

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
const drawnShape = z.object({ kind: drawableKinds, ...shapeFields }).superRefine(checkSegment).transform(normalized)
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

export const canvasProposalSchema = z.object({
  note: z.string().trim().min(1).max(canvasLimits.tutorNote)
    .describe(`A plain-text sticky note for the board, at most ${canvasLimits.tutorNote} characters: the answer in brief, naming its sources by title. No Markdown.`),
  shapes: z.array(drawnShape).max(canvasLimits.proposal).optional()
    .describe('New shapes, only when a drawing materially helps or the learner asks for one.'),
  updates: z.array(canvasItem).max(canvasLimits.proposal).optional()
    .describe('Edited selected items: each keeps its id from selectedCanvasItems and gives all of its shape fields.'),
})

export const canvasDrawingInstructions = `The learner studies on a board. selectedCanvasItems in the turn data are the board items they selected; an attached image may show them.
Write your reply first, then call propose_canvas once in the same response with a short note the learner can pin to the board.
Add shapes only when a diagram or an edit materially helps the answer, and honour explicit drawing and editing requests. Kinds are ${drawableKinds.options.join(', ')}; colors are ${canvasColors.join(', ')}.
Coordinates are pixels from the top left; x and y are the top left of a box or ellipse. Keep a new figure within about ${canvasSizes.figure.width} by ${canvasSizes.figure.height}, with short labels and space between shapes.
To edit a selected item, include it in updates with its unchanged id and all its updated fields. Propose at most ${canvasLimits.proposal} shapes and updates together.`

/**
 * The tutor's board proposal for one reply. Shapes and edits of selected items accumulate up to the proposal limit;
 * edits of items that were not selected are rejected. The latest note is kept.
 */
export function canvasProposalTool(selected: CanvasItem[]) {
  const selection = new Set(selected.map(item => item.id))
  const attached: CanvasProposal = { shapes: [], updates: [] }
  return {
    attached,
    propose({ note, shapes = [], updates = [] }: z.output<typeof canvasProposalSchema>) {
      attached.note = note
      let accepted = 0
      let rejected = 0
      const room = () => canvasLimits.proposal - attached.shapes.length - attached.updates.length
      for (const shape of shapes) {
        if (room() > 0) {
          attached.shapes.push(shape)
          accepted++
        } else rejected++
      }
      for (const update of updates) {
        if (selection.has(update.id) && !attached.updates.some(item => item.id === update.id) && room() > 0) {
          attached.updates.push(update)
          accepted++
        } else rejected++
      }
      return { accepted, rejected }
    },
  }
}

/** The proposal to attach to a reply, when it has anything to keep on the board. */
export function proposalFor(attached: CanvasProposal): CanvasProposal | undefined {
  return attached.note || attached.shapes.length || attached.updates.length
    ? { ...(attached.note && { note: attached.note.replace(/\[\[source:\d+\]\]/gi, '').trim() }), shapes: [...attached.shapes], updates: [...attached.updates] }
    : undefined
}
