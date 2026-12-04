<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Stage, Layer, Group, Rect, Ellipse, Line, Arrow, Text } from 'vue-konva/core'
import 'konva/lib/shapes/Rect'
import 'konva/lib/shapes/Ellipse'
import 'konva/lib/shapes/Line'
import 'konva/lib/shapes/Arrow'
import 'konva/lib/shapes/Text'
import type { KonvaEventObject } from 'konva/lib/Node'
import type { Layer as KonvaLayer } from 'konva/lib/Layer'
import type { Stage as KonvaStage } from 'konva/lib/Stage'
import { canvasLimits, type CanvasItem, type CanvasShape } from '@testready/shared'
import { boardColors, canvasPalette, documentLayout, snapshotSide } from './canvas-map'
import { canvasToJpegDataUrl } from '@/ui/image'
import { useI18nStore } from '@/i18n/store'

/**
 * The board: drawn items on a Konva stage, and reading cards (the lesson, opened materials) laid out in the same world to
 * the left of the drawings. Dragging or scrolling the background pans; ctrl/cmd + wheel, a pinch and the zoom controls
 * zoom. Over a card, the wheel and touch scroll the card's text and the text can be selected.
 */
const props = defineProps<{
  editing?: string
  items: CanvasItem[]
  previewIds: ReadonlyMap<string, CanvasItem>
  selected: string[]
  tool: 'select' | 'pan' | 'pen'
  /** Whether the board shows reading cards; they are laid out by the parent in the `documents` slot. */
  documents?: boolean
}>()
const emit = defineEmits<{
  select: [id: string, multiple: boolean]
  edit: [id: string]
  clear: []
  move: [id: string, x: number, y: number]
  stroke: [item: CanvasShape]
}>()

const i18n = useI18nStore()
const { margin, minZoom, maxZoom, wheelZoom, maxDocumentWidth, minDocumentWidth } = documentLayout
const surface = ref<HTMLElement>()
const stage = ref<{ getNode: () => KonvaStage }>()
const layer = ref<{ getNode: () => KonvaLayer }>()
const size = ref({ width: 360, height: 500 })
const view = ref<{ x: number; y: number; zoom: number }>({ x: margin, y: margin, zoom: 1 })
const ink = shallowRef<CanvasShape>()
const reading = ref<HTMLElement>()
const readingSize = ref({ width: 0, height: 0 })
const pinching = ref(false)
let pinch: { distance: number } | undefined
let middleDrag: { id: number; x: number; y: number } | undefined
let resize: ResizeObserver | undefined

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
  keepCardsInView = !!hasDocuments.value && cardsVisible(previous)
  if (getComputedStyle(surface.value!).direction === 'rtl') view.value = { ...view.value, x: view.value.x + next.width - previous.width }
  // Cards narrower than the board keep their width; otherwise they follow it and settle when measured again.
  if (cardWidthFor(previous.width) === cardWidthFor(next.width)) void nextTick(settleCards)
  else cardsResized = !!hasDocuments.value
})

/** Whether the board opened with reading cards (a lesson): it then starts on them. */
const startsOnCards = props.documents
let cardsShown = false
/** Set when the board's size changes the cards' width, so their new size is not mistaken for a card opening. */
let cardsResized = false

// The lesson's cards start in view. A card opening is revealed where it appears, nearest the learner's work, without
// moving what is already in view; a card closing leaves the view as it is.
watch(() => readingSize.value.width, (width, previous) => {
  if (!width) return
  if (!previous && startsOnCards && !cardsShown) focusReading()
  else if (cardsResized) {
    // Cards grow and shrink from their start edge; the view follows so they stay where they were.
    cardsResized = false
    view.value = { ...view.value, x: view.value.x + (width - previous) * view.value.zoom }
  }
  else if (width > previous && reading.value?.lastElementChild instanceof HTMLElement) {
    const card = reading.value.lastElementChild
    reveal({ x: readingBounds.value.x + card.offsetLeft, y: margin + card.offsetTop, width: card.offsetWidth, height: card.offsetHeight })
  }
  cardsShown = true
  settleCards()
})

const config = computed(() => ({
  ...size.value, x: view.value.x, y: view.value.y, scaleX: view.value.zoom, scaleY: view.value.zoom,
  draggable: props.tool !== 'pen' && !pinching.value,
}))
const rendered = computed(() => ink.value ? [...props.items, { id: 'drawing', ...ink.value }] : props.items)
// Bound to the stylesheet: the background grid and the reading world follow the view.
const gridSize = computed(() => `${24 * view.value.zoom}px ${24 * view.value.zoom}px`)
const gridPosition = computed(() => `${view.value.x}px ${view.value.y}px`)
const worldTransform = computed(() => `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.zoom})`)
const readingLeft = computed(() => `${readingBounds.value.x}px`)
const readingTop = computed(() => `${margin}px`)
const cardWidth = computed(() => `${documentWidth.value}px`)
const cardHeight = computed(() => `${documentHeight.value}px`)

onMounted(() => {
  if (!surface.value) return
  resize = new ResizeObserver(entries => {
    for (const { target, contentRect: { width, height } } of entries) {
      const dimensions = { width: Math.round(width), height: Math.round(height) }
      if (target === surface.value && width && height) size.value = dimensions
      if (target === reading.value) readingSize.value = dimensions
    }
  })
  resize.observe(surface.value)
})
watch(reading, (element, previous) => {
  if (previous) resize?.unobserve(previous)
  if (element) resize?.observe(element)
  else readingSize.value = { width: 0, height: 0 }
}, { flush: 'post' })
onUnmounted(() => resize?.disconnect())

function point() {
  const location = stage.value?.getNode().getPointerPosition()
  return location && { x: (location.x - view.value.x) / view.value.zoom, y: (location.y - view.value.y) / view.value.zoom }
}

function zoomBy(factor: number, origin = { x: size.value.width / 2, y: size.value.height / 2 }) {
  const old = view.value
  const zoom = Math.max(minZoom, Math.min(maxZoom, old.zoom * factor))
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
  const [dx, dy] = event.shiftKey && !event.deltaX ? [event.deltaY, 0] : [event.deltaX, event.deltaY]
  view.value = { ...view.value, x: view.value.x - dx, y: view.value.y - dy }
}

const touchDistance = (touches: TouchList) => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY)

function touchStart(event: TouchEvent) {
  if (event.touches.length !== 2) return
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
  pinching.value = false
}

function clear(event: KonvaEventObject<MouseEvent | TouchEvent>) {
  if (props.tool === 'select' && event.target === stage.value?.getNode()) emit('clear')
}

function pan(event: KonvaEventObject<DragEvent>) {
  if (event.target !== stage.value?.getNode()) return
  view.value = { ...view.value, x: event.target.x(), y: event.target.y() }
}

/** The middle mouse button pans from anywhere, including over a card. */
function startMiddleDrag(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || event.button !== 1) return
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

function center(item: Box) {
  const zoom = Math.min(1, size.value.width / (item.width + 60), size.value.height / (item.height + 60))
  view.value = { zoom, x: size.value.width / 2 - (item.x + item.width / 2) * zoom, y: size.value.height / 2 - (item.y + item.height / 2) * zoom }
}

function bounds(content: Box[]) {
  const x = Math.min(...content.map(item => item.x))
  const y = Math.min(...content.map(item => item.y))
  const right = Math.max(...content.map(item => item.x + item.width))
  const bottom = Math.max(...content.map(item => item.y + item.height))
  return { x, y, width: right - x, height: bottom - y }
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
function freeSpot(item: { width: number; height: number }) {
  const area = visibleWorld()
  const taken: Box[] = [...props.items, ...(hasDocuments.value ? [readingBounds.value] : [])]
  const step = margin * 2
  const clamp = (value: number) => Math.round(Math.max(-canvasLimits.coordinate, Math.min(value, canvasLimits.coordinate - canvasLimits.dimension)))
  for (let y = area.y; y + item.height <= area.y + area.height; y += step) {
    for (let x = area.x; x + item.width <= area.x + area.width; x += step) {
      if (!taken.some(box => overlaps(box, { x, y, ...item }))) return { x: clamp(x), y: clamp(y) }
    }
  }
  return { x: clamp(area.x + (area.width - item.width) / 2), y: clamp(area.y + (area.height - item.height) / 2) }
}

/** Brings the reading cards back to the board's start at the default zoom. */
function focusReading() {
  view.value = { x: readingSize.value.width + margin * 2, y: 0, zoom: 1 }
}

function fit() {
  const content = [...(hasDocuments.value ? [readingBounds.value] : []), ...props.items]
  if (content.length) center(bounds(content))
  else view.value = { x: margin, y: margin, zoom: 1 }
}

function startStroke() {
  if (props.tool !== 'pen') return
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
  const edit = () => { if (props.tool === 'select') emit('edit', item.id) }
  const select = (event: KonvaEventObject<MouseEvent | TouchEvent>) => onItemClick(item, event)
  return {
    id: item.id, x: item.x, y: item.y, draggable: props.tool === 'select' && !props.previewIds.has(item.id), listening: props.tool === 'select' && !props.previewIds.has(item.id),
    opacity: props.previewIds.has(item.id) ? 0.75 : 1,
    onClick: select, onTap: select, onDblclick: edit, onDbltap: edit,
    onDragend: (event: KonvaEventObject<DragEvent>) => onItemMove(item, event),
  }
}

function outline(item: CanvasItem) {
  const selected = props.selected.includes(item.id)
  return { stroke: selected ? boardColors.selection : canvasPalette[item.color].stroke, strokeWidth: selected ? 3 : 1.4, fill: canvasPalette[item.color].fill }
}

function segment(item: CanvasItem) {
  return {
    points: item.points, stroke: outline(item).stroke, fill: outline(item).stroke, strokeWidth: outline(item).strokeWidth + 1,
    lineCap: 'round', lineJoin: 'round', hitStrokeWidth: 18, pointerLength: 9, pointerWidth: 9,
  }
}

/** Item text starts at its normal size and shrinks to fit its box, down to a still readable size. */
const itemText = { font: 'system-ui', note: 16, label: 15, min: 10, lineHeight: 1.25 } as const
const measure = document.createElement('canvas').getContext('2d')!
const fittedSizes = new Map<string, number>()

/** The largest size at which the text, wrapped at words, fits the box without breaking a word. */
function fittedSize(text: string, width: number, height: number, size: number) {
  const key = `${size}|${width}|${height}|${text}`
  const known = fittedSizes.get(key)
  if (known) return known
  const words = text.split(/\s+/).filter(Boolean)
  let fitted: number = itemText.min
  for (let candidate = size; candidate > itemText.min; candidate--) {
    measure.font = `${candidate}px ${itemText.font}`
    const space = measure.measureText(' ').width
    let lines = 1
    let line = 0
    const fits = words.every(word => {
      const wordWidth = measure.measureText(word).width
      if (wordWidth > width) return false
      if (line && line + space + wordWidth > width) {
        lines++
        line = wordWidth
      } else line += (line ? space : 0) + wordWidth
      return true
    })
    if (fits && lines * candidate * itemText.lineHeight <= height) {
      fitted = candidate
      break
    }
  }
  fittedSizes.set(key, fitted)
  return fitted
}

function textStyle(item: CanvasItem) {
  const note = item.kind === 'note'
  const spacing = note ? 12 : 6
  const width = item.width - spacing * 2
  const height = item.height - spacing * 2
  return {
    x: spacing, y: spacing, width, height, text: props.editing === item.id ? '' : item.text,
    fontFamily: itemText.font, fontSize: fittedSize(item.text, width, height, note ? itemText.note : itemText.label), lineHeight: itemText.lineHeight,
    fill: canvasPalette[item.color].stroke, align: note || item.kind === 'text' ? 'left' : 'center',
    verticalAlign: note || item.kind === 'text' ? 'top' : 'middle', ellipsis: true, listening: false,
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

defineExpose({ zoomBy, fit, revealItems, center, focusReading, freeSpot, snapshot })
</script>

<template>
  <div ref="surface" class="board-surface absolute inset-0 min-w-0 overflow-hidden bg-muted"
    :class="{ 'cursor-grab active:cursor-grabbing': tool === 'pan', 'cursor-crosshair': tool === 'pen' }"
    role="region" :aria-label="i18n.t('canvasBoard')" @wheel="wheel" @touchstart="touchStart" @touchmove="touchMove" @touchend="touchEnd"
    @touchcancel="touchEnd" @pointerdown="startMiddleDrag" @pointermove="moveMiddleDrag" @pointerup="endMiddleDrag" @pointercancel="endMiddleDrag">
    <!-- Only the drawing surface takes over touch; cards keep native scrolling and text selection. -->
    <div class="absolute inset-0 touch-none">
    <Stage ref="stage" :config="config" @dragmove="pan" @dragend="pan" @click="clear" @tap="clear"
      @pointerdown="startStroke" @pointermove="extendStroke" @pointerup="endStroke" @pointercancel="endStroke" @pointerleave="endStroke">
      <Layer ref="layer">
        <Group v-for="item in rendered" :key="item.id" :config="groupConfig(item)">
          <Arrow v-if="item.kind === 'arrow'" :config="segment(item)" />
          <Line v-else-if="item.kind === 'line' || item.kind === 'stroke'" :config="segment(item)" />
          <template v-else>
            <Ellipse v-if="item.kind === 'ellipse'" :config="{ x: item.width / 2, y: item.height / 2, radiusX: item.width / 2, radiusY: item.height / 2, ...outline(item) }" />
            <Rect v-else :config="{ width: item.width, height: item.height, cornerRadius: 6, ...outline(item),
              ...(item.kind === 'text' && !selected.includes(item.id) ? { fill: boardColors.textCard, strokeWidth: 0 } : {}) }" />
            <Text :config="textStyle(item)" />
          </template>
        </Group>
      </Layer>
    </Stage>
    </div>
    <div class="board-world pointer-events-none absolute start-0 top-0 size-0 origin-top-left" dir="ltr">
      <div v-if="documents" ref="reading" class="board-reading absolute flex w-max items-start gap-6"
        :class="tool === 'select' ? 'pointer-events-auto' : 'pointer-events-none'">
        <slot name="documents" />
      </div>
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
.board-world { transform: v-bind(worldTransform); }
.board-reading { left: v-bind(readingLeft); top: v-bind(readingTop); }
</style>
