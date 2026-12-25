import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { reducedMotion } from '../motion'
import { boardLayout, cameraFlightMs, boardBounds, selectionBox, type BoardArea } from './board-map'

type View = { x: number; y: number; zoom: number }
type Point = { x: number; y: number }

const { margin, minZoom, maxZoom, wheelZoom } = boardLayout
const sameView = (a: View, b: View) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 1e-4
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

export interface BoardCameraOptions {
  /** How far up from the bottom edge controls float over the board, in pixels; what the camera shows is centred above them. */
  coveredBottom: () => number
  /** What a board holds, which it opens showing all of when no page asked to show anything. */
  content: () => BoardArea[]
  /** The tutor's current drawing, including its changes to selected items. */
  preview: () => BoardArea[]
  /** Called when two fingers take over the board to pinch, so the gesture under way stops. */
  onPinch: () => void
}

/**
 * The board's camera: the part of the world the board shows (`view`: the screen position of the world's origin and the
 * zoom), and every way it moves. One pointer path pans and pinches: the board hands it the pointers that pan (the Pan
 * tool, Space, the middle button, a finger on the background) and every touch, and two touches pinch wherever they are.
 * The wheel pans, and zooms with Ctrl or Cmd; the zoom controls zoom about the middle. `showBox` glides to fit a box and
 * keeps it fitted while the board or the controls over it resize, until the learner moves the view.
 */
export function useBoardCamera(surface: Readonly<Ref<HTMLElement | null | undefined>>, options: BoardCameraOptions) {
  const size = ref({ width: 0, height: 0 })
  const view = ref<View>({ x: margin, y: margin, zoom: 1 })
  /** The box the camera was last asked to show, and the view that showed it. */
  let shown: { box: BoardArea; view: View } | undefined
  let flight = 0

  /** Stops the camera's flight, as soon as the learner moves the view themselves. */
  function land() {
    cancelAnimationFrame(flight)
    flight = 0
  }
  onScopeDispose(land)

  // The transcript has its own part of the world. Its position never becomes a drawing destination.
  const manual = ref(0)
  let work: BoardArea | undefined
  function readConversation() {
    const restore = rememberView()
    work = visibleWorld()
    return () => {
      work = undefined
      restore()
    }
  }

  const usableHeight = () => Math.max(0, size.value.height - options.coveredBottom())

  /** The view that fits a box, centred in the part of the board no floating control covers. */
  function centeredView(box: BoardArea) {
    const width = size.value.width
    const height = usableHeight()
    const zoom = Math.min(1, Math.max(1, width - margin * 2) / box.width, Math.max(1, height - margin * 2) / box.height)
    return { zoom, x: width / 2 - (box.x + box.width / 2) * zoom, y: height / 2 - (box.y + box.height / 2) * zoom }
  }

  function center(box: BoardArea) {
    if (size.value.width) view.value = centeredView(box)
  }

  const following = () => shown && (flight || sameView(view.value, shown.view))
  // Follow the drawing as it grows until the learner moves the camera or returns to a lesson frame.
  let drawing: BoardArea | undefined
  let beforeDrawing: (() => void) | undefined

  /** A page can take the learner back even after they keep it and the preview is gone. */
  function rememberView() {
    const box = following() ? shown?.box : undefined
    const previous = { ...view.value }
    return () => {
      if (box) showBox(box)
      else {
        land()
        shown = undefined
        view.value = previous
      }
    }
  }

  /** Undo follows the camera. Explicit Back also works after Keep or a manual pan. */
  function undoPreview(explicit = false) {
    if (!beforeDrawing || (!explicit && (!drawing || shown?.box !== drawing || !following()))) return false
    beforeDrawing()
    beforeDrawing = undefined
    return true
  }

  watch(options.preview, boxes => {
    if (!boxes.length) {
      drawing = undefined
      return
    }
    if (drawing && (shown?.box !== drawing || !following())) return
    if (!drawing) beforeDrawing = rememberView()
    const box = boardBounds(boxes)
    if (drawing && drawing.x === box.x && drawing.y === box.y && drawing.width === box.width && drawing.height === box.height) return
    drawing = box
    showBox(box)
  }, { flush: 'post' })

  /** Keeps a box the camera was asked to show fitted while it still shows it (or flies to it). Says whether it did. */
  function refitShown() {
    if (!shown || !following()) return false
    land()
    view.value = centeredView(shown.box)
    shown.view = view.value
    return true
  }

  function measure(width: number, height: number) {
    if (width <= 0 || height <= 0) return
    const previous = size.value
    size.value = { width: Math.round(width), height: Math.round(height) }
    if (!previous.width) {
      // A board opens where its page asked to show, else showing everything on it, as drawing apps open a document.
      const content = options.content()
      if (shown) showBox(shown.box, false)
      else if (content.length) showBox(boardBounds(content), false)
      return
    }
    if (size.value.width === previous.width && size.value.height === previous.height || refitShown()) return
    // The world point at the board's start edge stays put, so what was visible stays visible.
    if (getComputedStyle(surface.value!).direction === 'rtl') view.value = { ...view.value, x: view.value.x + size.value.width - previous.width }
  }
  useResizeObserver(surface, ([entry]) => { if (entry) measure(entry.contentRect.width, entry.contentRect.height) })
  watch(options.coveredBottom, () => { if (size.value.width) refitShown() })

  const worldPoint = ({ x, y }: Point) => ({ x: (x - view.value.x) / view.value.zoom, y: (y - view.value.y) / view.value.zoom })

  function surfacePoint(clientX: number, clientY: number) {
    const rect = surface.value!.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  function panBy(dx: number, dy: number) {
    manual.value++
    view.value = { ...view.value, x: view.value.x + dx, y: view.value.y + dy }
  }

  function zoomBy(factor: number, origin = { x: size.value.width / 2, y: size.value.height / 2 }) {
    if (!size.value.width) return
    land()
    manual.value++
    const old = view.value
    const zoom = Math.max(minZoom, Math.min(maxZoom, old.zoom * factor))
    view.value = { x: origin.x - (origin.x - old.x) * zoom / old.zoom, y: origin.y - (origin.y - old.y) * zoom / old.zoom, zoom }
  }

  /** Moves the camera to fit a box, gliding there unless `animate` is false or the learner prefers reduced motion. */
  function showBox(box: BoardArea, animate = true) {
    land()
    if (!size.value.width) {
      shown = { box, view: view.value }
      return
    }
    const target = centeredView(box)
    shown = { box, view: target }
    const from = view.value
    if (!animate || reducedMotion.value || sameView(from, target)) {
      view.value = target
      return
    }
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / cameraFlightMs)
      const eased = 1 - (1 - t) ** 3
      const along = (a: number, b: number) => a + (b - a) * eased
      view.value = { x: along(from.x, target.x), y: along(from.y, target.y), zoom: along(from.zoom, target.zoom) }
      flight = t < 1 ? requestAnimationFrame(step) : 0
    }
    flight = requestAnimationFrame(step)
  }

  /** The part of the world in view, inside the board's margin. */
  function visibleWorld(): BoardArea {
    const { zoom } = view.value
    return {
      x: (margin - view.value.x) / zoom, y: (margin - view.value.y) / zoom,
      width: Math.max(0, size.value.width - margin * 2) / zoom, height: Math.max(0, usableHeight() - margin * 2) / zoom,
    }
  }

  /** Whether a box overlaps what the board shows. */
  function onScreen({ x, y, width, height }: BoardArea) {
    if (!size.value.width) return false
    const start = worldPoint({ x: 0, y: 0 })
    const end = worldPoint({ x: size.value.width, y: size.value.height })
    return x < end.x && y < end.y && x + width > start.x && y + height > start.y
  }

  /** Brings boxes into full view with the smallest move, zooming out only when they are larger than the board. */
  function reveal(boxes: BoardArea[]) {
    if (!size.value.width || !boxes.length) return
    const box = boardBounds(boxes)
    const room = { width: size.value.width - margin * 2, height: usableHeight() - margin * 2 }
    const zoom = Math.max(minZoom, Math.min(view.value.zoom, room.width / box.width, room.height / box.height))
    if (zoom < view.value.zoom) {
      center(box)
      return
    }
    // Only a box that crosses the board's edge moves into view, and then to the margin when there is room for it.
    const shift = (start: number, length: number, offset: number, extent: number) => {
      const from = offset + start * zoom
      const to = from + length * zoom
      const pad = Math.max(0, Math.min(margin, (extent - length * zoom) / 2))
      return from < 0 ? pad - from : to > extent ? extent - pad - to : 0
    }
    view.value = {
      zoom,
      x: view.value.x + shift(box.x, box.width, view.value.x, size.value.width),
      y: view.value.y + shift(box.y, box.height, view.value.y, usableHeight()),
    }
  }

  /** Fits everything given in view, or returns to the origin when there is nothing. */
  function fit(boxes: BoardArea[]) {
    manual.value++
    land()
    shown = undefined
    if (boxes.length) showBox(boardBounds(boxes), false)
    else view.value = { x: margin, y: margin, zoom: 1 }
  }

  function wheel(event: WheelEvent) {
    event.preventDefault()
    land()
    if (event.ctrlKey || event.metaKey) {
      zoomBy(Math.exp(-event.deltaY * wheelZoom), surfacePoint(event.clientX, event.clientY))
      return
    }
    const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY]
    panBy(-dx, -dy)
  }

  /** Every finger on the board, where it last was; two of them pinch. */
  const touches = new Map<number, Point>()
  const pinching = ref(false)
  /** The one pointer that pans, where it last was, and whether it has moved far enough to be a drag. */
  let panning: { id: number; at: Point; from: Point; moved: boolean } | undefined

  /**
   * Takes a pointer that went down on the board: every finger, to pinch with a second one, and the pointer that pans when
   * `pans` says so. Returns whether the camera took it.
   */
  function press(event: PointerEvent, pans: boolean) {
    const at = { x: event.clientX, y: event.clientY }
    if (event.pointerType === 'touch') touches.set(event.pointerId, at)
    if (touches.size === 2) {
      land()
      panning = undefined
      pinching.value = true
      for (const id of touches.keys()) if (surface.value?.hasPointerCapture(id) === false) surface.value.setPointerCapture(id)
      options.onPinch()
      return true
    }
    if (!pans || touches.size > 2) return false
    land()
    panning = { id: event.pointerId, at, from: at, moved: false }
    surface.value?.setPointerCapture(event.pointerId)
    return true
  }

  function move(event: PointerEvent) {
    const at = { x: event.clientX, y: event.clientY }
    if (pinching.value && touches.has(event.pointerId)) {
      const [first, second] = [...touches.values()]
      touches.set(event.pointerId, at)
      const [nextFirst, nextSecond] = [...touches.values()]
      if (!first || !second || !nextFirst || !nextSecond) return
      const before = middle(first, second)
      const after = middle(nextFirst, nextSecond)
      panBy(after.x - before.x, after.y - before.y)
      const rect = surface.value!.getBoundingClientRect()
      zoomBy(distance(nextFirst, nextSecond) / Math.max(1, distance(first, second)), { x: after.x - rect.left, y: after.y - rect.top })
      return
    }
    if (touches.has(event.pointerId)) touches.set(event.pointerId, at)
    if (panning?.id !== event.pointerId) return
    if (!panning.moved && distance(at, panning.from) < selectionBox.dragDistance) return
    panning.moved = true
    panBy(at.x - panning.at.x, at.y - panning.at.y)
    panning.at = at
  }

  /** Lets go of a pointer; says whether it was a pan that moved, so a press that did not move can be a tap. */
  function release(event: PointerEvent) {
    touches.delete(event.pointerId)
    if (touches.size < 2) pinching.value = false
    if (panning?.id !== event.pointerId) return false
    const moved = panning.moved
    panning = undefined
    return moved
  }

  return {
    size, view, manual, pinching, land, center, showBox, readConversation, workView: () => work ?? visibleWorld(), usableHeight, panBy, undoPreview, reveal, fit, zoomBy, visibleWorld, onScreen, worldPoint, surfacePoint, wheel,
    press, move, release,
    gridSize: computed(() => `${boardLayout.grid * view.value.zoom}px ${boardLayout.grid * view.value.zoom}px`),
    gridPosition: computed(() => `${view.value.x}px ${view.value.y}px`),
    worldTransform: computed(() => `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.zoom})`),
  }
}

export type BoardCamera = ReturnType<typeof useBoardCamera>
