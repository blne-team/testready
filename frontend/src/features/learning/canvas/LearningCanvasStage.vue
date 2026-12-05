<script setup lang="ts">
import { fittedSize, itemText, textInset } from './itemText'
import { clipSource, isVideo, pageAt } from './playerLocation'
import { readingOrder } from '@testready/shared'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Stage, Layer, Group, Rect, Ellipse, Line, Arrow, Text } from 'vue-konva/core'
import './konvaShapes'
import { Easings, Tween } from 'konva/lib/Tween'
import type { KonvaEventObject } from 'konva/lib/Node'
import type { Layer as KonvaLayer } from 'konva/lib/Layer'
import type { Stage as KonvaStage } from 'konva/lib/Stage'
import { canvasLimits, canvasSizes, formatMediaTime, type CanvasItem, type CanvasShape } from '@testready/shared'
import { boardColors, boardMedia, canvasBounds as bounds, canvasPalette, documentLayout, drawingBounds, pointerButtons, selectionBox, snapshotSide } from './canvas-map'
import BoardImage from './BoardImage.vue'
import BoardClipPlayer from './BoardClipPlayer.vue'
import BoardSlidesPlayer from './BoardSlidesPlayer.vue'
import BoardAnchorBadge from './BoardAnchorBadge.vue'
import type { useSlideDecks } from './slide-decks'
import type { BoardRecording } from '../useLearningCanvas'
import { canvasToJpegDataUrl } from '@/ui/image'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'

/**
 * The board: drawn items on a Konva stage, and reading cards (the lecture, opened materials) laid out in the same world to
 * the left of the drawings. In Select mode, a mouse or pen drag on the background selects items; touch, the Pan tool,
 * Space, the middle button and the wheel pan. Ctrl/cmd + wheel, a pinch and the zoom controls zoom. Over a card, the wheel
 * and touch scroll the card's text and the text can be selected. Clips play in native players laid over their frames.
 */
const props = defineProps<{
  editing?: string
  items: CanvasItem[]
  previewIds: ReadonlyMap<string, CanvasItem>
  selected: string[]
  tool: 'select' | 'pan' | 'pen'
  /** Whether the board shows reading cards; they are laid out by the parent in the `documents` slot. */
  documents?: boolean
  presentationFrame?: CanvasItem
  presentationFocus?: CanvasItem
  openingFrame?: CanvasItem
  readingZoom?: boolean
  emptyMessage?: MessageKey
  outsideSteps?: ReadonlySet<string>
  quizStates?: ReadonlyMap<string, boolean | null>
  label: string
  readonly?: boolean
  lockedIds: ReadonlySet<string>
  imageUrl?: (image: string) => string
  documentUrl: (document: { materialId: string; revision: number }) => string
  /** The lecture recording that clips play, when the board has one. */
  recording?: BoardRecording
  slidePages: ReadonlyMap<string, number>
  slideTitle: (item: CanvasItem) => string
  acquireDeck: ReturnType<typeof useSlideDecks>
  notesByPlayer: ReadonlyMap<string, CanvasItem[]>
  canAnnotate?: boolean
  slideAskBusy?: boolean
  canAskSlides?: (item: CanvasItem) => boolean
  canJumpToAnchor: (anchor: NonNullable<CanvasItem['anchor']>) => boolean
}>()
const emit = defineEmits<{
  select: [id: string, multiple: boolean]
  selectBox: [ids: string[], multiple: boolean]
  edit: [id: string]
  clear: []
  move: [id: string, x: number, y: number]
  stroke: [item: CanvasShape]
  mediaInteract: []
  slidePage: [id: string, page: number]
  addNote: [anchor: NonNullable<CanvasItem['anchor']>]
  revealNotes: [anchor: NonNullable<CanvasItem['anchor']>]
  jumpToAnchor: [anchor: NonNullable<CanvasItem['anchor']>]
  askSlide: [item: CanvasItem]
}>()

const i18n = useI18nStore()
const { margin, minZoom, maxZoom, wheelZoom, maxDocumentWidth, minDocumentWidth } = documentLayout
const surface = ref<HTMLElement>()
const stage = ref<{ getNode: () => KonvaStage }>()
const layer = ref<{ getNode: () => KonvaLayer }>()
const size = ref({ width: 0, height: 0 })
const view = ref<{ x: number; y: number; zoom: number }>({ x: margin, y: margin, zoom: 1 })
const ink = shallowRef<CanvasShape>()
/** The item being dragged; a clip's player hides until its frame is dropped. */
const dragging = ref<string>()
const marqueeBox = shallowRef<Box>()
let marquee: { id: number; start: { x: number; y: number }; clientX: number; clientY: number } | undefined
const reading = ref<HTMLElement>()
const readingSize = ref({ width: 0, height: 0 })
const pinching = ref(false)
let pinch: { distance: number } | undefined
let middleDrag: { id: number; x: number; y: number } | undefined
let resize: ResizeObserver | undefined
let camera = 0
const expandedSlide = ref<string>()
const clipPlayers = new Map<string, InstanceType<typeof BoardClipPlayer>>()
const animations = new Map<string, Tween>()
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
/**
 * Presentation motion. A step is framed whole when it reads at `readableZoom` or larger; otherwise the camera keeps each
 * item in view as it appears (see `followRevealed`), so text stays readable.
 */
const transitions = { focusMs: 330, revealSeconds: .22, readableZoom: .6 }


/** The widest a reading card gets: the board's width at the default zoom, within comfortable reading limits. */
const cardWidthFor = (boardWidth: number) => Math.min(maxDocumentWidth, Math.max(minDocumentWidth, boardWidth - margin * 2))
const documentWidth = computed(() => cardWidthFor(size.value.width))
/** Cards fit the board's height at the default zoom, so long text scrolls inside them. */
const documentHeight = computed(() => Math.max(minDocumentWidth, size.value.height - margin * 2))
const readingBounds = computed(() => ({ x: -readingSize.value.width - margin, y: margin, ...readingSize.value }))
const hasDocuments = computed(() => props.documents && readingSize.value.width > 0)

/** Whether the cards lie wholly inside a board of the given size at the current view. */
function cardsVisible(board: { width: number; height: number }) {
  const { x, y, width, height } = readingBounds.value
  const left = view.value.x + x * view.value.zoom
  const top = view.value.y + y * view.value.zoom
  return left >= 0 && top >= 0 && left + width * view.value.zoom <= board.width + 1 && top + height * view.value.zoom <= board.height + 1
}

/** Set when the board resizes with its cards in full view, until the cards have settled to the new width. */
let keepCardsInView = false
function settleCards() {
  if (keepCardsInView && !cardsVisible(size.value)) focusReading()
  keepCardsInView = false
}

// The board resizes with the window and the tutor panel. The world point at its start edge stays put, so what was
// visible stays visible; cards that were in full view stay in full view.
watch(size, (next, previous) => {
  if (!previous.width || next.width === previous.width && next.height === previous.height) return
  if (props.presentationFrame) { focusPresentation(false); return }
  keepCardsInView = !!hasDocuments.value && cardsVisible(previous)
  if (getComputedStyle(surface.value!).direction === 'rtl') view.value = { ...view.value, x: view.value.x + next.width - previous.width }
  // Cards narrower than the board keep their width; otherwise they follow it and settle when measured again.
  if (cardWidthFor(previous.width) === cardWidthFor(next.width)) void nextTick(settleCards)
  else cardsResized = !!hasDocuments.value
})

/** Set when the board's size changes the cards' width, so their new size is not mistaken for a card opening. */
let cardsResized = false
const openedWithDocuments = props.documents
let readingOpened = false

watch(() => readingSize.value.width, (width, previous) => {
  if (!width || !size.value.width) return
  if (!previous && (props.openingFrame || (openedWithDocuments && !readingOpened))) {
    if (!readingOpened && !props.items.length) focusReading()
    cardsResized = false
  } else if (cardsResized) {
    cardsResized = false
    if (keepCardsInView) view.value = { ...view.value, x: view.value.x + (width - previous) * view.value.zoom }
  } else if (width > previous && reading.value?.lastElementChild instanceof HTMLElement) {
    const card = reading.value.lastElementChild
    reveal({ x: readingBounds.value.x + card.offsetLeft, y: margin + card.offsetTop, width: card.offsetWidth, height: card.offsetHeight })
  }
  readingOpened = true
  settleCards()
})

const config = computed(() => ({
  ...size.value, x: view.value.x, y: view.value.y, scaleX: view.value.zoom, scaleY: view.value.zoom,
  draggable: props.tool !== 'pen' && !pinching.value,
}))
const rendered = computed(() => [
  ...props.items.filter(item => item.kind === 'step'),
  ...props.items.filter(item => item.kind !== 'step'),
  ...ink.value ? [{ id: 'drawing', ...ink.value }] : [],
])
// Bound to the stylesheet: the background grid and the reading world follow the view.
const gridSize = computed(() => `${24 * view.value.zoom}px ${24 * view.value.zoom}px`)
const gridPosition = computed(() => `${view.value.x}px ${view.value.y}px`)
// Keep paging controls usable when a slide is fitted to a narrow screen.
const slideControlsZoom = computed(() => Math.max(1, Math.min(documentLayout.maxPlayerControlsZoom, 1 / view.value.zoom)))
const worldTransform = computed(() => `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.zoom})`)
const readingLeft = computed(() => `${readingBounds.value.x}px`)
const readingTop = computed(() => `${margin}px`)
const cardWidth = computed(() => `${documentWidth.value}px`)
const cardHeight = computed(() => `${documentHeight.value}px`)

function measureSurface(width: number, height: number) {
  if (width <= 0 || height <= 0) return
  const first = !size.value.width
  size.value = { width: Math.round(width), height: Math.round(height) }
  if (!first) return
  if (props.presentationFrame) focusPresentation(false)
  else if (props.openingFrame) focusFrame(props.openingFrame, false)
  else if (props.readingZoom && props.items.length) {
    const { x, y } = drawingBounds([...props.items].sort(readingOrder)[0]!)
    moveTo({ x: margin - x, y: margin - y, zoom: 1 }, false)
  } else if (props.items.length) center(bounds(props.items))
  else if (hasDocuments.value) focusReading()
}

onMounted(() => {
  const element = surface.value
  if (!element) return
  const { width, height } = element.getBoundingClientRect()
  measureSurface(width, height)
  resize = new ResizeObserver(entries => {
    for (const { target, contentRect: { width, height } } of entries) {
      if (target === element) measureSurface(width, height)
      if (target === reading.value) readingSize.value = { width: Math.round(width), height: Math.round(height) }
    }
  })
  resize.observe(element)
  if (reading.value) resize.observe(reading.value)
})
watch(reading, (element, previous) => {
  if (previous) resize?.unobserve(previous)
  if (element) resize?.observe(element)
  else readingSize.value = { width: 0, height: 0 }
}, { flush: 'post' })
onUnmounted(() => {
  resize?.disconnect()
  cancelAnimationFrame(camera)
  animations.forEach(tween => tween.destroy())
})

watch(() => props.presentationFrame, (frame, previous) => {
  if (frame) {
    if (!previous || frame.id !== previous.id || frame.x !== previous.x || frame.y !== previous.y ||
        frame.width !== previous.width || frame.height !== previous.height) focusPresentation(true)
  } else if (previous) {
    focusFrame(props.openingFrame ?? previous, false)
  }
})
watch(() => props.presentationFocus?.id, () => {
  if (props.presentationFrame) focusPresentation(true)
})

watch(() => props.items, (items, previous) => {
  const ids = new Set(items.map(item => item.id))
  for (const [id, tween] of animations) {
    if (ids.has(id)) continue
    tween.destroy()
    animations.delete(id)
  }
  if (!props.presentationFrame) return
  const existing = new Set(previous.map(item => item.id))
  const revealed = items.filter(item => item.cue && !existing.has(item.id))
  if (revealed.length && !props.presentationFocus) followRevealed(props.presentationFrame, revealed)
  if (reducedMotion()) return
  const layerNode = layer.value?.getNode()
  for (const item of revealed) {
    const node = layerNode?.getChildren(child => child.id() === item.id)[0]
    if (!node) continue
    node.opacity(0)
    const tween = new Tween({
      node, opacity: 1, duration: transitions.revealSeconds, easing: Easings.EaseOut,
      onFinish() { tween.destroy(); animations.delete(item.id) },
    })
    animations.set(item.id, tween)
    tween.play()
  }
}, { flush: 'post' })

function point() {
  const location = stage.value?.getNode().getPointerPosition()
  return location && worldPoint(location)
}

function worldPoint({ x, y }: { x: number; y: number }) {
  return { x: (x - view.value.x) / view.value.zoom, y: (y - view.value.y) / view.value.zoom }
}

function zoomBy(factor: number, origin = { x: size.value.width / 2, y: size.value.height / 2 }) {
  cancelAnimationFrame(camera)
  if (!size.value.width) return
  const old = view.value
  const minimum = props.presentationFrame ? Math.min(minZoom, centeredView(props.presentationFrame).zoom) : minZoom
  const zoom = Math.max(minimum, Math.min(maxZoom, old.zoom * factor))
  view.value = { x: origin.x - (origin.x - old.x) * zoom / old.zoom, y: origin.y - (origin.y - old.y) * zoom / old.zoom, zoom }
}

function surfacePoint(clientX: number, clientY: number) {
  const rect = surface.value!.getBoundingClientRect()
  return { x: clientX - rect.left, y: clientY - rect.top }
}

/** The scrollable card under the pointer, when it can still scroll in the wheel's direction. */
function scrollingCard(event: WheelEvent) {
  const card = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-board-scroll]') : null
  if (!card || card.scrollHeight <= card.clientHeight + 1) return { card: null, canScroll: false }
  const canScroll = event.deltaY > 0 ? card.scrollTop + card.clientHeight < card.scrollHeight - 1 : card.scrollTop > 0
  return { card, canScroll }
}

function wheel(event: WheelEvent) {
  if (!surface.value) return
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    zoomBy(Math.exp(-event.deltaY * wheelZoom), surfacePoint(event.clientX, event.clientY))
    return
  }
  const { card, canScroll } = scrollingCard(event)
  if (canScroll) return
  event.preventDefault()
  // A card scrolled to its end keeps the wheel, so reading never turns into panning by surprise.
  if (card) return
  cancelAnimationFrame(camera)
  const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY]
  view.value = { ...view.value, x: view.value.x - dx, y: view.value.y - dy }
}

const touchDistance = (touches: TouchList) => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY)

function touchStart(event: TouchEvent) {
  if (event.touches.length !== 2) return
  resetMarquee()
  pinch = { distance: touchDistance(event.touches) }
  pinching.value = true
  stage.value?.getNode().stopDrag()
}

function touchMove(event: TouchEvent) {
  if (!pinch || event.touches.length !== 2) return
  event.preventDefault()
  const distance = touchDistance(event.touches)
  const [first, second] = [event.touches[0]!, event.touches[1]!]
  zoomBy(distance / pinch.distance, surfacePoint((first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2))
  pinch.distance = distance
}

function touchEnd(event: TouchEvent) {
  if (event.touches.length >= 2) return
  pinch = undefined
  if (!event.touches.length) pinching.value = false
}

function clear(event: KonvaEventObject<MouseEvent | TouchEvent>) {
  if (props.tool === 'select' && !pinching.value && event.target === stage.value?.getNode()) emit('clear')
}

function startPointer(event: KonvaEventObject<PointerEvent>) {
  if (props.tool === 'pen') {
    startStroke()
    return
  }
  const { evt } = event
  if (props.tool !== 'select' || pinching.value || event.target !== stage.value?.getNode() ||
      !evt.isPrimary || evt.button !== pointerButtons.primary || (evt.pointerType !== 'mouse' && evt.pointerType !== 'pen')) return

  const { pointerId, clientX, clientY } = evt
  marquee = { id: pointerId, start: worldPoint(surfacePoint(clientX, clientY)), clientX, clientY }
  surface.value!.setPointerCapture(pointerId)
  // Cancel the compatibility mousedown that would start Konva's stage drag.
  evt.preventDefault()
}

function moveMarquee(event: PointerEvent) {
  const drag = marquee
  if (!drag || drag.id !== event.pointerId) return
  if (!marqueeBox.value && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < selectionBox.dragDistance) return
  const end = worldPoint(surfacePoint(event.clientX, event.clientY))
  marqueeBox.value = {
    x: Math.min(drag.start.x, end.x), y: Math.min(drag.start.y, end.y),
    width: Math.abs(end.x - drag.start.x), height: Math.abs(end.y - drag.start.y),
  }
}

function resetMarquee() {
  marquee = undefined
  marqueeBox.value = undefined
}
watch(() => props.tool, resetMarquee)

function finishMarquee(event: PointerEvent) {
  if (marquee?.id !== event.pointerId) return
  moveMarquee(event)
  const box = marqueeBox.value
  resetMarquee()
  if (!box) {
    emit('clear')
    return
  }
  const node = layer.value!.getNode()
  const shapes = new Map(props.items.map(item => [item.id, item]))
  const ids = node.getChildren(child => !props.previewIds.has(child.id()))
    .flatMap(child => {
      const shape = shapes.get(child.id())
      return shape ? [{ ...shape, ...child.getClientRect({ relativeTo: node, skipStroke: true }) }] : []
    })
    .filter(item => item.x >= box.x && item.y >= box.y &&
      item.x + item.width <= box.x + box.width && item.y + item.height <= box.y + box.height)
    .sort(readingOrder)
    .map(item => item.id)
  emit('selectBox', ids, event.shiftKey)
}

function cancelMarquee(event: PointerEvent) {
  if (marquee?.id === event.pointerId) resetMarquee()
}

function pan(event: KonvaEventObject<DragEvent>) {
  if (event.target !== stage.value?.getNode()) return
  cancelAnimationFrame(camera)
  view.value = { ...view.value, x: event.target.x(), y: event.target.y() }
}

/** The middle mouse button pans from anywhere, including over a card. */
function startMiddleDrag(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || event.button !== pointerButtons.middle) return
  cancelAnimationFrame(camera)
  middleDrag = { id: event.pointerId, x: event.clientX, y: event.clientY }
  surface.value?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function moveMiddleDrag(event: PointerEvent) {
  const pointer = middleDrag
  if (!pointer || pointer.id !== event.pointerId) return
  view.value = { ...view.value, x: view.value.x + event.clientX - pointer.x, y: view.value.y + event.clientY - pointer.y }
  middleDrag = { id: pointer.id, x: event.clientX, y: event.clientY }
}

function endMiddleDrag(event: PointerEvent) {
  if (middleDrag?.id === event.pointerId) middleDrag = undefined
}

type Box = Pick<CanvasShape, 'x' | 'y' | 'width' | 'height'>

function centeredView(item: Box) {
  const zoom = Math.min(1, Math.max(1, size.value.width - margin * 2) / item.width,
    Math.max(1, size.value.height - margin * 2) / item.height)
  return { zoom, x: size.value.width / 2 - (item.x + item.width / 2) * zoom, y: size.value.height / 2 - (item.y + item.height / 2) * zoom }
}

function center(item: Box) {
  moveTo(centeredView(item), false)
}

function focusFrame(frame: Box, animate: boolean) {
  const whole = centeredView(frame)
  if (whole.zoom >= transitions.readableZoom) {
    moveTo(whole, animate)
    return
  }
  const zoom = Math.max(transitions.readableZoom, Math.min(1, (size.value.width - margin * 2) / frame.width))
  moveTo({ zoom, x: Math.max(margin, (size.value.width - frame.width * zoom) / 2) - frame.x * zoom,
    y: margin - frame.y * zoom }, animate)
}

function focusPresentation(animate: boolean) {
  if (props.presentationFocus) moveTo(centeredView(props.presentationFocus), animate)
  else if (props.presentationFrame) focusFrame(props.presentationFrame, animate)
}

/**
 * Keeps what a presented step just revealed in view. A step that fits is shown whole. A taller one is read like a page:
 * fitted to its width and scrolled down to the new items. On a board too narrow to read even its width, such as a phone,
 * the camera follows the new items themselves.
 */
function followRevealed(frame: Box, revealed: Box[]) {
  if (centeredView(frame).zoom >= transitions.readableZoom) return
  const shown = bounds(revealed)
  const zoom = Math.min(1, size.value.width / (frame.width + margin * 2))
  if (zoom < transitions.readableZoom) return moveTo(centeredView(shown), true)
  // Scroll down only as far as the new items need, as a reader would, never above the step's top.
  const current = view.value.zoom === zoom ? view.value.y : margin - frame.y * zoom
  const visible = (top: number) => shown.y * zoom + top >= margin && (shown.y + shown.height) * zoom + top <= size.value.height - margin
  const reach = shown.height * zoom > size.value.height - margin * 2
    ? margin - shown.y * zoom : size.value.height - margin - (shown.y + shown.height) * zoom
  const y = visible(current) ? current : Math.min(reach, margin - frame.y * zoom)
  moveTo({ zoom, x: size.value.width / 2 - (frame.x + frame.width / 2) * zoom, y }, true)
}

function moveTo(target: { x: number; y: number; zoom: number }, animate: boolean) {
  if (!size.value.width) return
  cancelAnimationFrame(camera)
  if (!animate || reducedMotion()) {
    view.value = target
    return
  }
  const start = view.value
  const began = performance.now()
  function moveCamera(now: number) {
    const progress = Math.min(1, (now - began) / transitions.focusMs)
    const ease = 1 - (1 - progress) ** 3
    view.value = {
      x: start.x + (target.x - start.x) * ease,
      y: start.y + (target.y - start.y) * ease,
      zoom: start.zoom + (target.zoom - start.zoom) * ease,
    }
    if (progress < 1) camera = requestAnimationFrame(moveCamera)
  }
  camera = requestAnimationFrame(moveCamera)
}

/** The part of the world in view, inside the board's margin. */
function visibleWorld(): Box {
  const { zoom } = view.value
  return {
    x: (margin - view.value.x) / zoom, y: (margin - view.value.y) / zoom,
    width: Math.max(0, size.value.width - margin * 2) / zoom, height: Math.max(0, size.value.height - margin * 2) / zoom,
  }
}

/** Brings a box into full view with the smallest move, zooming out only when it is larger than the board. */
function reveal(box: Box) {
  if (!size.value.width) return
  cancelAnimationFrame(camera)
  const room = { width: size.value.width - margin * 2, height: size.value.height - margin * 2 }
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
    y: view.value.y + shift(box.y, box.height, view.value.y, size.value.height),
  }
}

function revealItems(content: CanvasItem[]) {
  if (content.length) reveal(bounds(content))
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin

/**
 * Where a new item of the given size goes: the first free place in view, in reading order, clear of items and cards.
 * When the view has no free place, the middle of the view. The view itself does not move.
 */
function freeSpot(item: { width: number; height: number }, scene?: { frame: CanvasItem; items: CanvasItem[] }, avoidOverlap = false) {
  const frame = scene?.frame
  const area = frame ? {
    x: frame.x + canvasSizes.step.padding, y: frame.y + canvasSizes.step.title,
    width: frame.width - canvasSizes.step.padding * 2, height: frame.height - canvasSizes.step.title,
  } : visibleWorld()
  const taken: Box[] = scene?.items ?? [...props.items, ...(hasDocuments.value ? [readingBounds.value] : [])]
  const step = margin * 2
  const clamp = (value: number) => Math.round(Math.max(-canvasLimits.coordinate, Math.min(value, canvasLimits.coordinate - canvasLimits.dimension)))
  for (let y = area.y; y + item.height <= area.y + area.height; y += step) {
    for (let x = area.x; x + item.width <= area.x + area.width; x += step) {
      if (!taken.some(box => overlaps(box, { x, y, ...item }))) return { x: clamp(x), y: clamp(y) }
    }
  }
  if (frame) return undefined
  if (avoidOverlap && props.items.length) {
    const bottom = Math.max(...props.items.map(item => item.y + item.height))
    return { x: clamp(area.x), y: clamp(bottom + margin) }
  }
  return { x: clamp(area.x + (area.width - item.width) / 2), y: clamp(area.y + (area.height - item.height) / 2) }
}

/** Brings the reading cards back to the board's start at the default zoom. */
function focusReading() {
  moveTo({ x: (reading.value?.offsetWidth ?? readingSize.value.width) + margin * 2, y: 0, zoom: 1 }, false)
}

/** Prefer the step with the greatest visible area. */
function stepInView(frames: CanvasItem[]) {
  const area = visibleWorld()
  let best = 0
  let found: CanvasItem | undefined
  for (const frame of frames) {
    const width = Math.min(area.x + area.width, frame.x + frame.width) - Math.max(area.x, frame.x)
    const height = Math.min(area.y + area.height, frame.y + frame.height) - Math.max(area.y, frame.y)
    if (width > 0 && height > 0 && width * height > best) {
      best = width * height
      found = frame
    }
  }
  return found
}

function fit() {
  const content = [...(hasDocuments.value ? [readingBounds.value] : []), ...props.items]
  if (content.length) center(bounds(content))
  else view.value = { x: margin, y: margin, zoom: 1 }
}

function startStroke() {
  if (props.tool !== 'pen' || props.readonly) return
  const location = point()
  if (!location || Math.abs(location.x) > canvasLimits.coordinate || Math.abs(location.y) > canvasLimits.coordinate) return
  ink.value = { ...location, kind: 'stroke', width: 16, height: 16, text: '', color: 'ink', points: [0, 0] }
}

function extendStroke() {
  const location = point()
  const line = ink.value
  if (!location || !line?.points || line.points.length >= canvasLimits.points) return
  const dx = location.x - line.x
  const dy = location.y - line.y
  if (Math.abs(dx) > canvasLimits.dimension || Math.abs(dy) > canvasLimits.dimension ||
      Math.hypot(dx - line.points.at(-2)!, dy - line.points.at(-1)!) < 3) return
  ink.value = { ...line, points: [...line.points, dx, dy], width: Math.max(line.width, Math.abs(dx)), height: Math.max(line.height, Math.abs(dy)) }
}

function endStroke() {
  const line = ink.value
  ink.value = undefined
  if (line?.points && line.points.length > 2) emit('stroke', line)
}

function onItemClick(item: CanvasItem, event: KonvaEventObject<MouseEvent | TouchEvent>) {
  if (props.tool !== 'select') return
  event.cancelBubble = true
  emit('select', item.id, 'shiftKey' in event.evt && event.evt.shiftKey)
}

function onItemMove(item: CanvasItem, event: KonvaEventObject<DragEvent>) {
  if (props.tool !== 'select') return
  emit('move', item.id, event.target.x(), event.target.y())
}

/** An item's group, with its pointer handlers: vue-konva binds `on…` keys of a config as Konva events. */
function groupConfig(item: CanvasItem) {
  const edit = () => { if (props.tool === 'select' && !props.lockedIds.has(item.id)) emit('edit', item.id) }
  const select = (event: KonvaEventObject<MouseEvent | TouchEvent>) => onItemClick(item, event)
  return {
    id: item.id, x: item.x, y: item.y, draggable: props.tool === 'select' && !props.previewIds.has(item.id) && !props.lockedIds.has(item.id) && !props.readonly, listening: props.tool === 'select' && !props.previewIds.has(item.id),
    opacity: props.previewIds.has(item.id) ? 0.75 : 1,
    onClick: select, onTap: select, onDblclick: edit, onDbltap: edit,
    onDragstart: () => { dragging.value = item.id },
    onDragend: (event: KonvaEventObject<DragEvent>) => {
      dragging.value = undefined
      onItemMove(item, event)
    },
  }
}

function outline(item: CanvasItem) {
  const selected = props.selected.includes(item.id)
  return {
    stroke: selected ? boardColors.selection : canvasPalette[item.color].stroke, strokeWidth: selected ? 3 : 1.4,
    fill: canvasPalette[item.color].fill,
  }
}

/** Media sit on a light card so pictures and players read against any board colour. */
function mediaFrame(item: CanvasItem) {
  return { ...outline(item), fill: boardColors.textCard }
}

const playable = (item: CanvasItem) => item.kind === 'clip' && item.media === props.recording?.id
/** Clips of the board's recording, each with its player's source: the recording from the clip's start. */
const clips = computed(() => {
  const recording = props.recording
  if (!recording) return []
  return rendered.value.filter(playable).map(item => ({
    item, src: clipSource(recording.url, item.startMs), video: isVideo(recording.contentType),
  }))
})

function onScreen(item: CanvasItem) {
  if (!size.value.width) return false
  const start = worldPoint({ x: 0, y: 0 })
  const end = worldPoint({ x: size.value.width, y: size.value.height })
  return item.x < end.x && item.y < end.y && item.x + item.width > start.x && item.y + item.height > start.y
}

const slides = computed(() => props.items.flatMap(item => {
  if (item.kind !== 'slides' || !item.document || (expandedSlide.value !== item.id && !onScreen(item))) return []
  const page = pageAt(props.slidePages, item)
  const notes = props.notesByPlayer.get(item.id)?.filter(note => note.anchor?.page === page).length ?? 0
  return [{ item, page, notes, src: props.documentUrl(item.document) }]
}))
const anchored = computed(() => props.items.filter(item =>
  item.anchor && item.id !== props.editing && item.id !== dragging.value && onScreen(item),
))

function mediaCaption(item: CanvasItem) {
  const available = item.kind === 'slides' || playable(item)
  const slide = item.kind === 'slides'
  const title = slide ? props.slideTitle(item) : item.text || i18n.t('canvasClip')
  const page = pageAt(props.slidePages, item)
  return {
    x: textInset, width: item.width - textInset * 2, height: available ? boardMedia.captionHeight : item.height,
    text: slide ? i18n.t('canvasSlideCaption', { title, page }) : available ? title : i18n.t('canvasClipUnavailable'),
    fontFamily: itemText.font, fontSize: itemText.caption, fill: canvasPalette[item.color].stroke,
    verticalAlign: 'middle', align: available ? 'left' : 'center', ellipsis: true, wrap: 'none', listening: false,
  }
}

function segment(item: CanvasItem) {
  const { stroke, strokeWidth } = outline(item)
  const tip = 9
  return {
    points: item.points, stroke, fill: stroke, strokeWidth: strokeWidth + 1,
    lineCap: 'round', lineJoin: 'round', hitStrokeWidth: 18, pointerLength: tip, pointerWidth: tip,
  }
}

function titleBand(item: CanvasItem) {
  const quiz = item.kind === 'quiz'
  const result = props.quizStates?.get(item.id)
  const label = quiz ? i18n.t(result == null ? 'lectureQuiz' : result ? 'practiceCorrect' : 'practiceIncorrect') : item.text
  const inset = canvasSizes.step.padding / 2
  const height = Math.min(item.height, quiz ? boardMedia.captionHeight * 1.5 : canvasSizes.step.title)
  return {
    x: inset, width: item.width - inset * 2, height, text: label,
    fontFamily: itemText.font, fontSize: quiz ? itemText.note : 24, fontStyle: 'bold',
    fill: canvasPalette[item.color].stroke, verticalAlign: 'middle', ellipsis: true, wrap: 'none', listening: false,
  }
}

function textStyle(item: CanvasItem) {
  const note = item.kind === 'note'
  const quiz = item.kind === 'quiz'
  const spacing = quiz ? canvasSizes.step.padding / 2 : note ? 12 : textInset
  const top = quiz ? titleBand(item).height : spacing
  const width = item.width - spacing * 2
  const height = item.height - top - spacing - (item.anchor ? boardMedia.captionHeight : 0)
  const normalSize = quiz ? 21 : note ? itemText.note : itemText.label
  return {
    x: spacing, y: top, width, height, text: props.editing === item.id ? '' : item.text,
    fontFamily: itemText.font, fontSize: fittedSize(item.text, width, height, normalSize), lineHeight: itemText.lineHeight,
    fill: canvasPalette[item.color].stroke, align: note || quiz || item.kind === 'text' ? 'left' : 'center',
    verticalAlign: note || quiz || item.kind === 'text' ? 'top' : 'middle', ellipsis: true, listening: false,
  }
}

/** A picture of the given items alone, on white, at up to world scale; undefined when none of them is drawn. */
function snapshot(ids: string[]) {
  const node = layer.value?.getNode()
  if (!node) return
  const hidden = node.getChildren(child => !ids.includes(child.id()) && child.visible())
  hidden.forEach(child => child.hide())
  try {
    const box = node.getClientRect()
    if (!box.width || !box.height) return
    const padding = margin * view.value.zoom
    const pixelRatio = Math.min(1 / view.value.zoom, snapshotSide / (Math.max(box.width, box.height) + padding * 2))
    const drawn = node.toCanvas({ x: box.x - padding, y: box.y - padding, width: box.width + padding * 2, height: box.height + padding * 2, pixelRatio })
    const canvas = document.createElement('canvas')
    canvas.width = drawn.width
    canvas.height = drawn.height
    const context = canvas.getContext('2d')!
    context.fillStyle = boardColors.snapshotBackground
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(drawn, 0, 0)
    return canvasToJpegDataUrl(canvas, snapshotSide)
  } finally {
    hidden.forEach(child => child.show())
  }
}

const clipMoment = (id: string) => clipPlayers.get(id)?.moment()
const seekClip = (id: string, timeMs: number) => clipPlayers.get(id)?.seek(timeMs)

defineExpose({ clipMoment, seekClip, zoomBy, fit, stepInView, revealItems, center, focusReading, freeSpot, snapshot })
</script>

<template>
  <div ref="surface" class="board-surface absolute inset-0 min-w-0 overflow-hidden bg-muted"
    :class="{ 'cursor-grab active:cursor-grabbing': tool === 'pan', 'cursor-crosshair': tool === 'pen' }"
    role="region" :aria-label="label"
    @wheel="wheel" @touchstart="touchStart" @touchmove="touchMove" @touchend="touchEnd"
    @touchcancel="touchEnd" @pointerdown="startMiddleDrag" @pointermove="moveMiddleDrag($event); moveMarquee($event)"
    @pointerup="endMiddleDrag($event); finishMarquee($event)" @pointercancel="endMiddleDrag" @lostpointercapture="cancelMarquee">
    <!-- Only the drawing surface takes over touch; cards keep native scrolling and text selection. -->
    <div class="absolute inset-0 touch-none">
    <Stage ref="stage" :config="config" @dragmove="pan" @dragend="pan" @tap="clear"
      @pointerdown="startPointer" @pointermove="extendStroke" @pointerup="endStroke" @pointercancel="endStroke" @pointerleave="endStroke">
      <Layer ref="layer">
        <Group v-for="item in rendered" :key="item.id" :config="groupConfig(item)">
          <Arrow v-if="item.kind === 'arrow'" :config="segment(item)" />
          <Line v-else-if="item.kind === 'line' || item.kind === 'stroke'" :config="segment(item)" />
          <BoardImage v-else-if="item.kind === 'image'" :item="item" :src="imageUrl?.(item.media!) ?? ''" :frame="mediaFrame(item)"
            :unavailable="i18n.t('canvasImageUnavailable')" />
          <template v-else-if="item.kind === 'step' || item.kind === 'quiz'">
            <Rect :config="{ width: item.width, height: item.height, cornerRadius: 8, ...mediaFrame(item) }" />
            <Rect :config="{ width: item.width, height: titleBand(item).height, cornerRadius: [8, 8, 0, 0],
              fill: canvasPalette[item.color].fill, listening: false }" />
            <Text :config="titleBand(item)" />
            <Text v-if="item.kind === 'quiz'" :config="textStyle(item)" />
          </template>
          <template v-else-if="item.kind === 'clip' || item.kind === 'slides'">
            <Rect :config="{ width: item.width, height: item.height, cornerRadius: 6, ...mediaFrame(item) }" />
            <Text :config="mediaCaption(item)" />
          </template>
          <template v-else>
            <Ellipse v-if="item.kind === 'ellipse'" :config="{ x: item.width / 2, y: item.height / 2, radiusX: item.width / 2, radiusY: item.height / 2, ...outline(item) }" />
            <Rect v-else :config="{ width: item.width, height: item.height, cornerRadius: 6, ...outline(item),
              ...(item.kind === 'text' && !selected.includes(item.id) ? { fill: boardColors.textCard, strokeWidth: 0 } : {}) }" />
            <Text :config="textStyle(item)" />
          </template>
          <Text v-if="outsideSteps?.has(item.id)" :config="{ y: -(itemText.caption + 4) / view.zoom,
            scaleX: 1 / view.zoom, scaleY: 1 / view.zoom, text: i18n.t('lectureOutsideStep'),
            fontFamily: itemText.font, fontSize: itemText.caption, fontStyle: 'bold', fill: boardColors.warning, listening: false }" />
        </Group>
        <Rect v-if="marqueeBox" :config="{ ...marqueeBox, listening: false, fill: boardColors.selectionFill,
          stroke: boardColors.selection, strokeWidth: selectionBox.strokeWidth, strokeScaleEnabled: false }" />
      </Layer>
    </Stage>
    </div>
    <div v-if="emptyMessage" class="pointer-events-none absolute inset-0 grid place-items-center p-4">
      <p class="rounded-md border bg-background px-3 py-2 text-center text-sm text-muted-foreground">{{ i18n.t(emptyMessage) }}</p>
    </div>
    <div class="board-world pointer-events-none absolute left-0 top-0 size-0 origin-top-left" dir="ltr">
      <div v-if="documents" ref="reading" class="board-reading absolute flex w-max items-start gap-6"
        :class="tool === 'select' ? 'pointer-events-auto' : 'pointer-events-none'">
        <slot name="documents" />
      </div>
      <BoardClipPlayer v-for="{ item, src, video } in clips" v-show="dragging !== item.id" :key="item.id"
        :ref="el => { if (el) clipPlayers.set(item.id, el as InstanceType<typeof BoardClipPlayer>); else clipPlayers.delete(item.id) }"
        :item="item" :src="src" :video="video" :notes="notesByPlayer.get(item.id) ?? []" :can-annotate="canAnnotate"
        @play="emit('mediaInteract')" :label="item.text || i18n.t('canvasClip')"
        @note="timeMs => emit('addNote', { item: item.id, timeMs })" @reveal="timeMs => emit('revealNotes', { item: item.id, timeMs })"
        :class="[tool === 'select' ? 'pointer-events-auto' : 'pointer-events-none', { 'opacity-75': previewIds.has(item.id) }]" />
      <BoardSlidesPlayer v-for="{ item, src, page, notes } in slides" v-show="dragging !== item.id" :key="item.id"
        :item="item" :title="slideTitle(item)" :src="src" :page="page" :acquire="acquireDeck" :notes="notes"
        :can-annotate="canAnnotate" :show-ask="canAskSlides?.(item)" :can-ask="!slideAskBusy"
        :class="tool === 'select' ? 'pointer-events-auto' : 'pointer-events-none'"
        @expanded="open => { expandedSlide = open ? item.id : undefined; if (open) emit('mediaInteract') }"
        @page="emit('slidePage', item.id, $event); emit('mediaInteract')"
        @note="emit('addNote', { item: item.id, page })" @reveal="emit('revealNotes', { item: item.id, page })" @ask="emit('askSlide', item)" />
      <BoardAnchorBadge v-for="note in anchored" :key="note.id" :note="note" :disabled="!canJumpToAnchor(note.anchor!)"
        :label="note.anchor!.page !== undefined ? i18n.t('canvasSlideNumber', { n: note.anchor!.page }) : formatMediaTime(note.anchor!.timeMs ?? 0)"
        :class="tool === 'select' ? 'pointer-events-auto' : 'pointer-events-none'" @click="emit('jumpToAnchor', note.anchor!)" />
      <slot name="editor" />
    </div>
  </div>
</template>

<style scoped>
/* The board is drawn in world coordinates that follow the view, which no utility class can express. */
.board-surface {
  background-image: radial-gradient(circle, var(--border) 1px, transparent 1px);
  background-size: v-bind(gridSize);
  background-position: v-bind(gridPosition);
  --board-card-width: v-bind(cardWidth);
  --board-card-height: v-bind(cardHeight);
}
.board-world {
  transform: v-bind(worldTransform);
  --board-slide-controls-zoom: v-bind(slideControlsZoom);
}
.board-reading { left: v-bind(readingLeft); top: v-bind(readingTop); }
</style>
