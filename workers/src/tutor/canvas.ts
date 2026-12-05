import { z } from 'zod'
import {
  authoredCanvasKinds, canvasColors, canvasKinds, canvasLimits, canvasMediaKinds, canvasSizes, materialDocumentLimits, recordingLimits, newId, type CanvasItem, type CanvasProposal, type TutorStreamEvent,
} from '@testready/shared'
import { uuid } from '../platform/http'
import { collisions } from './board-layout'
import { tutorTool } from './tool'

/** Board items, as learners save them and the tutor proposes them; one schema for both, built from the shared limits. */
const coordinate = z.number().min(-canvasLimits.coordinate).max(canvasLimits.coordinate)
const size = z.number().min(canvasLimits.minSize).max(canvasLimits.dimension)
const segmentKinds: readonly string[] = ['line', 'arrow', 'stroke'] satisfies (typeof canvasKinds[number])[]
const mediaKinds: readonly string[] = canvasMediaKinds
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
const mediaFields = {
  media: z.string().regex(uuid).optional().describe('Image and clip only: the image id from generate_image, or the lecture recording id.'),
  startMs: z.number().int().min(0).max(recordingLimits.durationMs).optional().describe('Clip only: where playback starts.'),
}

/** A question of one release of a practice set, as a quiz card or a written lecture step names it. */
export const questionRef = z.object({ slug: z.string().regex(uuid), version: z.number().int().min(1), id: z.string().regex(uuid) })

/** A page of a published material revision's document, as a slides player shows it and a written lecture step names it. */
export const documentRef = z.object({ materialId: z.string().regex(uuid), revision: z.number().int().min(0) })
export const documentPage = z.number().int().min(1).max(materialDocumentLimits.pages)

/** A quiz card's question; only a lecture's author places quizzes, and the Worker checks the question exists on save. */
const quizField = { question: questionRef.optional() }

/**
 * A slides player's document and page, and a note's anchor to a player on the same board. The Worker checks that a lecture
 * canvas shows only documents its author can read; a learner's board shows whatever the learner can read when it loads.
 */
const documentFields = {
  document: documentRef.optional(),
  page: documentPage.optional(),
  anchor: z.object({
    item: z.string().regex(uuid),
    page: documentPage.optional(),
    timeMs: z.number().int().min(0).max(recordingLimits.durationMs).optional(),
  }).optional(),
}

type ShapeParts = { kind: string; points?: number[]; media?: string; startMs?: number; question?: object; document?: object; page?: number }
/** What is wrong with a shape's parts for its kind, if anything. */
function shapeProblem({ kind, points, media, startMs, question, document, page }: ShapeParts) {
  if ((kind === 'quiz') !== !!question) return 'A quiz needs its question; other kinds have none.'
  if ((kind === 'slides') !== !!document || (kind === 'slides') !== (page !== undefined)) return 'A slides player needs its document and page; other kinds have neither.'
  if (segmentKinds.includes(kind) !== !!points || (points && points.length % 2)) {
    return 'Lines, arrows and strokes need an even number of points; other kinds have none.'
  }
  if (mediaKinds.includes(kind) !== !!media || (kind === 'clip') !== (startMs !== undefined)) {
    return 'Images and clips need media, and clips a startMs; other kinds have neither.'
  }
}
const checkShape = (shape: ShapeParts, context: z.RefinementCtx) => {
  const problem = shapeProblem(shape)
  if (problem) context.addIssue({ code: 'custom', message: problem })
}
/** Lines, arrows and strokes have no text; a clip is at least large enough to show its player. */
const normalized = <T extends { kind: string; text: string; width: number; height: number }>(shape: T) =>
  segmentKinds.includes(shape.kind) ? { ...shape, text: '' }
  : shape.kind === 'clip' ? { ...shape, width: Math.max(shape.width, canvasSizes.clip.width), height: Math.max(shape.height, canvasSizes.clip.height) }
  : shape

/** What the tutor may draw: every kind except freehand strokes and the steps and quizzes only a lecture's author places. */
const drawableKinds = z.enum(canvasKinds).exclude(['stroke', 'slides', ...authoredCanvasKinds])
const drawnShape = z.object({ kind: drawableKinds, ...shapeFields, ...mediaFields })
const itemShape = { id: z.string().regex(uuid), ...shapeFields, ...mediaFields, ...documentFields }
/** How a lecture is presented: a step's narration and the order in which its items appear. */
const presentationFields = {
  narration: z.string().max(canvasLimits.narration).optional(),
  cue: z.number().int().min(1).max(canvasLimits.cues).optional(),
}
const learnerItem = z.object({ kind: z.enum(canvasKinds).exclude([...authoredCanvasKinds]), ...itemShape }).superRefine(checkShape).transform(normalized)
const authoredItem = z.object({ kind: z.enum(canvasKinds), ...itemShape, ...quizField, ...presentationFields })
  .superRefine((item, context) => {
    checkShape(item, context)
    if (item.narration !== undefined && item.kind !== 'step') context.addIssue({ code: 'custom', message: 'Only a step has narration.' })
  }).transform(normalized)
/** Board items with distinct ids that fit the canvas size limit. */
const boardItems = <T extends z.ZodType<CanvasItem>>(item: T) => z.array(item).max(canvasLimits.items)
  .refine(items => new Set(items.map(entry => entry.id)).size === items.length)
  .refine(items => new TextEncoder().encode(JSON.stringify(items)).length <= canvasLimits.bytes)

/**
 * The items of a board in a request body: a learner's on their own boards and layers (`learner`), and an author's on a
 * lecture canvas, which also has steps and quizzes (`author`). `learnerItem` is one learner item, such as a kept tutor item
 * a learner edits.
 */
export const canvasItemsInput = { learner: boardItems(learnerItem), author: boardItems(authoredItem), learnerItem }

const itemId = z.string().regex(uuid)
const itemIds = z.array(itemId).min(1).max(canvasLimits.proposal)
const patch = z.object({ id: itemId, ...z.object(shapeFields).omit({ points: true }).partial().shape })
const clamp = (value: number) => Math.max(-canvasLimits.coordinate, Math.min(canvasLimits.coordinate, value))

export const canvasDrawingInstructions = `The learner studies on a board. Use read_board to see the board and selection.
Use add_items, update_items, connect, arrange or remove_items when a drawing adds something one sentence cannot; if a slide page or lecture step already shows it, point to that page or step instead of redrawing it. The learner can keep or undo your changes together.
Put a brief plain-text note in add_items under pin when there is something worth pinning. Name sources by title in that note.
Kinds are ${drawableKinds.options.join(', ')}; colors are ${canvasColors.join(', ')}.
Coordinates are pixels from the top left of each shape. Fit a new figure within about ${canvasSizes.figure.width} by ${canvasSizes.figure.height}, with short labels and room between shapes.
To show a picture, call generate_image and place the image id it returns with an image item. On a lecture with a recording, a clip item plays the recording (its id) from startMs; give it a short caption as text.
Each board result lists collisions as pairs of overlapping item ids, with at least one item you added or edited. Move or resize your items to clear collisions before you finish, and keep labels off lines and arrows.
You can edit selected items and your new items, and remove only your new items.
You can read the text of selected items and of items you add, but not of other items or freehand strokes; ask the learner to select what they want you to see, or to type or attach a picture of handwritten working.
Point at a learner's item with a note, shape or arrow beside it rather than changing their text.
Build a drawing one block at a time, and in your reply explain the blocks in the order you drew them. Label every arrow with a short text item beside it that says what the arrow means.
In a wiring or circuit diagram, place the nodes and terminals first, then connect the intended endpoints; mark each junction with a ${canvasLimits.minSize}-pixel ellipse, and keep wires that cross without connecting visibly apart.
Do not let a sketch imply a size or value it does not state, and keep the words on the board in agreement with your reply.`

/** Media the tutor can place: images it generated in this turn, and the lecture recording that clips play from. */
export interface BoardMedia {
  generatedImages?: readonly string[]
  recording?: { id: string; durationMs: number }
}

/** Work on an authorized board copy. The streamed snapshot contains just the changes to preview. */
export function boardTools(items: CanvasItem[], selection: string[], onEvent: (event: TutorStreamEvent) => void, media: BoardMedia = {}) {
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
    const items = [...working.values()]
    return {
      board: items.map(({ points: _points, text, ...item }) => ({
        ...item, selected: selected.has(item.id), ...(selected.has(item.id) || !original.has(item.id) ? { text } : {}),
      })),
      collisions: collisions(items, id => original.get(id) !== working.get(id)),
    }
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

  /** Images come from this turn's generate_image or the board itself; clips play the lecture recording within its length. */
  function mediaProblem({ kind, media: id, startMs = 0 }: ShapeParts) {
    const { generatedImages = [], recording } = media
    if (kind === 'image' && ![...generatedImages, ...[...working.values()].map(item => item.media)].includes(id)) {
      return 'Use an image id that generate_image returned in this turn or an image already on the board.'
    }
    if (kind !== 'clip') return
    if (!recording) return 'This board has no recording to play.'
    if (id !== recording.id || startMs > recording.durationMs) return 'Use the lecture recording id and a startMs within its length.'
  }

  const canEdit = (id: string) => working.has(id) && (!original.has(id) || selected.has(id))
  const tools = [
    tutorTool('read_board', 'Read the working board, the learner’s selection, and collision pairs involving items you added or edited.', z.object({}), summary),
    tutorTool('add_items', 'Draw new board items or write a plain-text note to pin.', z.object({
      items: z.array(drawnShape).max(canvasLimits.proposal).optional(),
      pin: z.string().min(1).max(canvasLimits.tutorNote).optional(),
    }), ({ items = [], pin }) => {
      const added = new Map(working)
      for (const shape of items) {
        const problem = shapeProblem(shape) ?? mediaProblem(shape)
        if (problem) return { ...summary(), error: problem }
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
