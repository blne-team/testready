import { canvasColors, canvasKinds, canvasLimits, type CanvasItem, type CanvasShape } from '../../../packages/shared/src/learning-canvas'
import type { TutorReply } from '../../../packages/shared/src/tutor-media'
import { badRequest, uuid } from '../platform/http'

const finite = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

function readShape(raw: unknown): CanvasShape | null {
  const data = record(raw)
  if (!data) return null
  const { x, y, width, height, text, points } = data
  const kind = canvasKinds.find(item => item === data.kind)
  const color = canvasColors.find(item => item === data.color)
  const coordinate = canvasLimits.coordinate
  if (!kind || !color || !finite(x, -coordinate, coordinate) || !finite(y, -coordinate, coordinate) ||
      !finite(width, 16, canvasLimits.dimension) || !finite(height, 16, canvasLimits.dimension) ||
      typeof text !== 'string' || text.length > canvasLimits.text) return null
  if (kind === 'stroke' || kind === 'line' || kind === 'arrow') {
    if (!Array.isArray(points) || points.length < 4 || points.length > canvasLimits.points || points.length % 2 ||
        !points.every(point => finite(point, -canvasLimits.dimension, canvasLimits.dimension))) return null
    return { kind, x, y, width, height, color, text: '', points }
  }
  return { kind, x, y, width, height, text, color }
}

function readItem(value: unknown): CanvasItem | null {
  const id = record(value)?.id
  if (typeof id !== 'string' || !uuid.test(id)) return null
  const shape = readShape(value)
  return shape && { id, ...shape }
}

export function readCanvasItems(value: unknown): CanvasItem[] {
  if (!Array.isArray(value) || value.length > canvasLimits.items) return badRequest()
  const items = value.map(item => readItem(item) ?? badRequest())
  if (new Set(items.map(item => item.id)).size !== items.length ||
      new TextEncoder().encode(JSON.stringify(items)).length > canvasLimits.bytes) return badRequest()
  return items
}

export const canvasDrawingInstructions = `Decide whether a diagram or an edit to the canvas would materially help answer the learner. Honor explicit drawing and editing requests.
For a straightforward question, answer in text and omit the canvas block. When a visual or an edit helps, propose an editable drawing.
At the end of your answer, put one JSON object in a fenced code block marked canvas. Use {"shapes":[],"updates":[]}.
Each shape has kind, x, y, width, height, color and text. Coordinates start at the top left in pixels.
Kinds are rectangle, ellipse, note, text, arrow and line. Colors are ink, blue, mint, amber and violet.
Keep new figures compact (about 500 by 350), use short readable labels, and leave space between shapes.
Use x and y for the top left of a box or ellipse. Arrow and line also require points such as [0,0,120,0] relative to x and y, and empty text.
To edit a selected item, include its unchanged id and all of its updated shape fields in updates. Use only IDs in selectedCanvasItems.
You may add shapes without IDs. Include at most 24 objects. Supply a short textual explanation with relevant source citations.`

export function readCanvasProposal(reply: TutorReply, selected: CanvasItem[]): TutorReply {
  const pattern = /(?:```|~~~)canvas[ \t]*\r?\n([\s\S]*?)\r?\n(?:```|~~~)/i
  const match = pattern.exec(reply.explanation)
  if (!match) return reply
  const explanation = reply.explanation.replace(pattern, '').trim()
  let value: Record<string, unknown> | null
  try {
    value = record(JSON.parse(match[1]!))
  } catch {
    return { ...reply, explanation }
  }
  const shapes = Array.isArray(value?.shapes) ? value.shapes : []
  const updates = Array.isArray(value?.updates) ? value.updates : []
  if (shapes.length + updates.length > canvasLimits.proposal) return { ...reply, explanation }
  const selection = new Set(selected.map(item => item.id))
  const figures = shapes.flatMap(shape => {
    const item = readShape(shape)
    return item ? [item] : []
  })
  const edits = new Map<string, CanvasItem>()
  for (const update of updates) {
    const item = readItem(update)
    if (item && selection.has(item.id)) edits.set(item.id, item)
  }
  return { ...reply, explanation, ...(figures.length || edits.size ? { canvas: { shapes: figures, updates: [...edits.values()] } } : {}) }
}
