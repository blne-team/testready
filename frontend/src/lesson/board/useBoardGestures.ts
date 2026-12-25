import { shallowRef } from 'vue'
import { boardObjectLimits, newId, type BoardItem } from '@testready/shared'
import { defaultItemColors, itemStyle, selectionBox, type BoardArea, type BoardTool } from './board-map'
import type { BoardCamera } from './useBoardCamera'

export type StrokeItem = Extract<BoardItem, { kind: 'stroke' }>
type Point = { x: number; y: number }

/**
 * A stroke through world points: its box is the points' bounds (at least the smallest item size, the stroke centred in
 * it), and its points are in percent of that box.
 */
function strokeOf(world: number[], marker: boolean, id: string): StrokeItem {
  const xs = world.filter((_, index) => index % 2 === 0)
  const ys = world.filter((_, index) => index % 2 === 1)
  const span = (values: number[]) => Math.max(...values) - Math.min(...values)
  const width = Math.max(boardObjectLimits.minSize, span(xs))
  const height = Math.max(boardObjectLimits.minSize, span(ys))
  const x = Math.min(...xs) - (width - span(xs)) / 2
  const y = Math.min(...ys) - (height - span(ys)) / 2
  const round = (value: number) => Number(value.toFixed(itemStyle.pointDecimals))
  const points = world.map((value, index) => round(index % 2 ? (value - y) / height * 100 : (value - x) / width * 100))
  return {
    id, kind: 'stroke', box: { x, y, width, height }, points,
    ...marker ? { color: defaultItemColors.highlighter, highlighter: true } : { color: defaultItemColors.other },
  }
}

/**
 * The world points of a pen stroke as consecutive strokes, each within the bounds of one item (`boardObjectLimits.points`
 * numbers in a box at most `boardObjectLimits.dimension` wide and tall), each starting where the one before ends so the
 * stroke reads as one line however long it is. A step wider than half an item is drawn through points in between.
 */
export function strokesOf(world: number[], marker: boolean, makeId: () => string): StrokeItem[] {
  const { dimension, points: numbers } = boardObjectLimits
  const step = dimension / 2
  const dense: Point[] = []
  for (let index = 0; index < world.length; index += 2) {
    const point = { x: world[index]!, y: world[index + 1]! }
    const last = dense.at(-1)
    const parts = last ? Math.ceil(Math.max(Math.abs(point.x - last.x), Math.abs(point.y - last.y)) / step) : 1
    for (let part = 1; part < parts; part++) dense.push({ x: last!.x + (point.x - last!.x) * part / parts, y: last!.y + (point.y - last!.y) * part / parts })
    dense.push(point)
  }
  const runs: Point[][] = []
  let run: Point[] = []
  let bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
  for (const point of dense) {
    const next = { left: Math.min(bounds.left, point.x), right: Math.max(bounds.right, point.x), top: Math.min(bounds.top, point.y), bottom: Math.max(bounds.bottom, point.y) }
    if (run.length * 2 + 2 > numbers || next.right - next.left > dimension || next.bottom - next.top > dimension) {
      const end = run.at(-1)!
      runs.push(run)
      run = [end]
      bounds = { left: end.x, right: end.x, top: end.y, bottom: end.y }
      next.left = Math.min(end.x, point.x); next.right = Math.max(end.x, point.x)
      next.top = Math.min(end.y, point.y); next.bottom = Math.max(end.y, point.y)
    }
    run.push(point)
    bounds = next
  }
  if (run.length > 1) runs.push(run)
  return runs.map(part => strokeOf(part.flatMap(point => [point.x, point.y]), marker, makeId()))
}

export interface BoardGestureOptions {
  camera: BoardCamera
  tool: () => BoardTool
  readonly: () => boolean
  /** The id of the learner's item drawn at a point of the board (in surface pixels), if any. */
  itemAt: (point: Point) => string | undefined
  /** The learner's items wholly inside a box of the world, in reading order. */
  itemsWithin: (box: BoardArea) => string[]
  /** Whether the eraser may take an item: any of the learner's items, never a proposal. */
  erasable: (id: string) => boolean
  /** A stroke drawn, in as many items as its length takes. */
  onStroke: (strokes: StrokeItem[]) => void
  onErase: (ids: string[]) => void
  onSelectBox: (ids: string[], multiple: boolean) => void
  onClear: () => void
}

/**
 * What a press does on the board besides panning: in Select mode a mouse or pen drag on the background draws the
 * selection box; the pen and the highlighter draw a stroke, and the eraser takes the items it goes over, faded until it
 * lifts. One pointer at a time; a pinch cancels it.
 */
export function useBoardGestures(options: BoardGestureOptions) {
  const { camera } = options
  /** The stroke being drawn: its points in world units, and how it is drawn. */
  const ink = shallowRef<{ points: number[]; highlighter: boolean }>()
  /** The items the eraser has gone over in the current gesture. */
  const erasing = shallowRef<Set<string>>()
  const marqueeBox = shallowRef<BoardArea>()
  let pointer: { id: number; kind: 'marquee' | 'ink' | 'eraser'; start: Point; clientX: number; clientY: number } | undefined

  const world = (event: PointerEvent) => camera.worldPoint(camera.surfacePoint(event.clientX, event.clientY))

  function cancel() {
    pointer = undefined
    ink.value = undefined
    erasing.value = undefined
    marqueeBox.value = undefined
  }

  function eraseAt(event: PointerEvent) {
    const id = options.itemAt(camera.surfacePoint(event.clientX, event.clientY))
    if (!erasing.value || !id || !options.erasable(id) || erasing.value.has(id)) return
    erasing.value = new Set([...erasing.value, id])
  }

  /** Starts the tool's gesture for a pointer on the board's background; says whether it took the pointer. */
  function press(event: PointerEvent, surface: HTMLElement) {
    const tool = options.tool()
    const at = world(event)
    const kind = tool === 'pen' || tool === 'highlighter' ? 'ink' : tool === 'eraser' ? 'eraser' : tool === 'select' ? 'marquee' : undefined
    if (!kind || !event.isPrimary || (kind !== 'marquee' && options.readonly())) return false
    if (kind === 'ink') {
      if (Math.abs(at.x) > boardObjectLimits.coordinate || Math.abs(at.y) > boardObjectLimits.coordinate) return false
      ink.value = { points: [at.x, at.y], highlighter: tool === 'highlighter' }
    }
    if (kind === 'eraser') {
      erasing.value = new Set()
      eraseAt(event)
    }
    pointer = { id: event.pointerId, kind, start: at, clientX: event.clientX, clientY: event.clientY }
    surface.setPointerCapture(event.pointerId)
    // Cancel the compatibility mouse events, which would start Konva's own handling.
    event.preventDefault()
    return true
  }

  function move(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return
    if (pointer.kind === 'eraser') {
      eraseAt(event)
      return
    }
    const at = world(event)
    if (pointer.kind === 'marquee') {
      if (!marqueeBox.value && Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) < selectionBox.dragDistance) return
      const { start } = pointer
      marqueeBox.value = { x: Math.min(start.x, at.x), y: Math.min(start.y, at.y), width: Math.abs(at.x - start.x), height: Math.abs(at.y - start.y) }
      return
    }
    const line = ink.value
    if (!line || Math.hypot(at.x - line.points.at(-2)!, at.y - line.points.at(-1)!) < itemStyle.inkStep) return
    if (Math.abs(at.x) > boardObjectLimits.coordinate || Math.abs(at.y) > boardObjectLimits.coordinate) return
    ink.value = { ...line, points: [...line.points, at.x, at.y] }
  }

  function release(event: PointerEvent) {
    if (pointer?.id !== event.pointerId) return
    const { kind } = pointer
    if (event.type !== 'pointercancel') move(event)
    const box = marqueeBox.value
    const erased = erasing.value
    const line = ink.value
    cancel()
    if (event.type === 'pointercancel') return
    if (kind === 'marquee') {
      if (box) options.onSelectBox(options.itemsWithin(box), event.shiftKey)
      else options.onClear()
    } else if (kind === 'eraser') {
      if (erased?.size) options.onErase([...erased])
    } else if (line && line.points.length > 2) options.onStroke(strokesOf(line.points, line.highlighter, newId))
  }

  return { ink, erasing, marqueeBox, press, move, release, cancel }
}
