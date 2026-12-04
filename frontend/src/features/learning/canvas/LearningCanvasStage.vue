<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useSlots, watch } from 'vue'
import { Stage, Layer, Group, Rect, Ellipse, Line, Arrow, Text } from 'vue-konva/core'
import 'konva/lib/shapes/Rect'
import 'konva/lib/shapes/Ellipse'
import 'konva/lib/shapes/Line'
import 'konva/lib/shapes/Arrow'
import 'konva/lib/shapes/Text'
import type { KonvaEventObject } from 'konva/lib/Node'
import type { Stage as KonvaStage } from 'konva/lib/Stage'
import { canvasLimits, type CanvasItem, type CanvasShape } from '@testready/shared'
import { canvasPalette } from './canvas-map'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{
  editing?: string
  items: CanvasItem[]
  selected: string[]
  tool: 'select' | 'pan' | 'pen'
}>()
const emit = defineEmits<{
  select: [id: string, multiple: boolean]
  edit: [id: string]
  clear: []
  move: [id: string, x: number, y: number]
  stroke: [item: CanvasShape]
}>()

const i18n = useI18nStore()
const hasReading = !!useSlots().reading
const surface = ref<HTMLElement>()
const stage = ref<{ getNode: () => KonvaStage }>()
const size = ref({ width: 360, height: 500 })
const view = ref(hasReading ? { x: 360, y: 0, zoom: 1 } : { x: 24, y: 24, zoom: 1 })
const ink = shallowRef<CanvasShape>()
const reading = ref<HTMLElement>()
const readingSize = ref({ width: 0, height: 0 })
const margin = 24
let readingDrag: { id: number; x: number; y: number } | undefined
let resize: ResizeObserver | undefined

const readingWidth = computed(() => Math.min(870, Math.max(200, size.value.width - margin * 2)))
const readingBounds = computed(() => ({ x: -readingWidth.value - margin, y: margin, ...readingSize.value }))
watch(readingWidth, (width, previous) => {
  if (hasReading) view.value = { ...view.value, x: view.value.x + (width - previous) * view.value.zoom }
})
const world = computed(() => ({
  transform: `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.zoom})`,
}))
const config = computed(() => ({
  ...size.value, x: view.value.x, y: view.value.y, scaleX: view.value.zoom, scaleY: view.value.zoom,
  draggable: props.tool !== 'pen',
}))
const rendered = computed(() => ink.value ? [...props.items, { id: 'drawing', ...ink.value }] : props.items)
const grid = computed(() => ({
  backgroundSize: `${24 * view.value.zoom}px ${24 * view.value.zoom}px`,
  backgroundPosition: `${view.value.x}px ${view.value.y}px`,
}))

onMounted(() => {
  if (!surface.value) return
  resize = new ResizeObserver(entries => {
    for (const { target, contentRect: { width, height } } of entries) {
      if (!width || !height) continue
      const dimensions = { width: Math.round(width), height: Math.round(height) }
      if (target === surface.value) size.value = dimensions
      if (target === reading.value) readingSize.value = dimensions
    }
  })
  resize.observe(surface.value)
  if (reading.value) resize.observe(reading.value)
})
onUnmounted(() => resize?.disconnect())

function point() {
  const location = stage.value?.getNode().getPointerPosition()
  return location && { x: (location.x - view.value.x) / view.value.zoom, y: (location.y - view.value.y) / view.value.zoom }
}

function zoomBy(factor: number, origin = { x: size.value.width / 2, y: size.value.height / 2 }) {
  const old = view.value
  const zoom = Math.max(.2, Math.min(3, old.zoom * factor))
  view.value = { x: origin.x - (origin.x - old.x) * zoom / old.zoom, y: origin.y - (origin.y - old.y) * zoom / old.zoom, zoom }
}

function wheel(event: WheelEvent) {
  if (!surface.value) return
  event.preventDefault()
  const rect = surface.value.getBoundingClientRect()
  zoomBy(event.deltaY > 0 ? .9 : 1.11, { x: event.clientX - rect.left, y: event.clientY - rect.top })
}

function clear(event: KonvaEventObject<MouseEvent | TouchEvent>) {
  if (props.tool === 'select' && event.target === stage.value?.getNode()) emit('clear')
}

function pan(event: KonvaEventObject<DragEvent>) {
  if (event.target !== stage.value?.getNode()) return
  view.value = { ...view.value, x: event.target.x(), y: event.target.y() }
}

function center(item: Pick<CanvasShape, 'x' | 'y' | 'width' | 'height'>) {
  const zoom = Math.min(1, size.value.width / (item.width + 60), size.value.height / (item.height + 60))
  view.value = { zoom, x: size.value.width / 2 - (item.x + item.width / 2) * zoom, y: size.value.height / 2 - (item.y + item.height / 2) * zoom }
}

function bounds(content: Pick<CanvasShape, 'x' | 'y' | 'width' | 'height'>[]) {
  const x = Math.min(...content.map(item => item.x))
  const y = Math.min(...content.map(item => item.y))
  const right = Math.max(...content.map(item => item.x + item.width))
  const bottom = Math.max(...content.map(item => item.y + item.height))
  return { x, y, width: right - x, height: bottom - y }
}

function revealItems(content: CanvasItem[]) {
  if (!content.length) return
  if (!hasReading) {
    center(bounds(content))
    return
  }
  const together = bounds([readingBounds.value, ...content])
  const comfortablyFits = together.width + 60 <= size.value.width / .75 &&
    together.height + 60 <= size.value.height / .75
  center(comfortablyFits ? together : bounds(content))
}

function focusReading() {
  view.value = { x: readingWidth.value + margin * 2, y: 0, zoom: 1 }
}

function fit() {
  if (hasReading) center(bounds([readingBounds.value, ...props.items]))
  else if (props.items.length) center(bounds(props.items))
  else view.value = { x: 24, y: 24, zoom: 1 }
}

function drawingOrigin() {
  if (!hasReading) {
    const y = Math.max(0, ...props.items.map(item => item.y + item.height)) + margin
    return { x: margin, y: Math.min(canvasLimits.coordinate - canvasLimits.dimension, y) }
  }
  const side = size.value.width - readingWidth.value - margin * 2 >= 300
  const x = side ? margin : readingBounds.value.x
  const row = side ? margin : readingBounds.value.y + readingBounds.value.height
  const items = side ? props.items.filter(item => item.x + item.width >= x) : props.items
  const y = Math.max(row, ...items.map(item => item.y + item.height)) + margin
  return { x, y: Math.min(canvasLimits.coordinate - canvasLimits.dimension, y) }
}

function startReadingDrag(event: PointerEvent) {
  if (!(event.target instanceof Element) || event.target.closest('a, audio, button, input, label, summary, textarea, video') ||
      (event.pointerType === 'mouse' && event.button !== 1)) return
  readingDrag = { id: event.pointerId, x: event.clientX, y: event.clientY }
  reading.value?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function moveReadingDrag(event: PointerEvent) {
  const pointer = readingDrag
  if (!pointer || pointer.id !== event.pointerId) return
  view.value = { ...view.value, x: view.value.x + event.clientX - pointer.x, y: view.value.y + event.clientY - pointer.y }
  readingDrag = { id: pointer.id, x: event.clientX, y: event.clientY }
}

function endReadingDrag(event: PointerEvent) {
  if (readingDrag?.id === event.pointerId) readingDrag = undefined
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

function outline(item: CanvasItem) {
  const selected = props.selected.includes(item.id)
  return { stroke: selected ? '#157cdd' : canvasPalette[item.color].stroke, strokeWidth: selected ? 3 : 1.4, fill: canvasPalette[item.color].fill }
}

function segment(item: CanvasItem) {
  return {
    points: item.points, stroke: outline(item).stroke, fill: outline(item).stroke, strokeWidth: outline(item).strokeWidth + 1,
    lineCap: 'round', lineJoin: 'round', hitStrokeWidth: 18, pointerLength: 9, pointerWidth: 9,
  }
}

function textStyle(item: CanvasItem) {
  const note = item.kind === 'note'
  const spacing = note ? 12 : 6
  return {
    x: spacing, y: spacing, width: item.width - spacing * 2, height: item.height - spacing * 2, text: props.editing === item.id ? '' : item.text,
    fontFamily: 'system-ui', fontSize: note ? 16 : 15, lineHeight: 1.25,
    fill: canvasPalette[item.color].stroke, align: note || item.kind === 'text' ? 'left' : 'center',
    verticalAlign: note || item.kind === 'text' ? 'top' : 'middle', ellipsis: true, listening: false,
  }
}

defineExpose({ zoomBy, fit, revealItems, center, focusReading, drawingOrigin })
</script>

<template>
  <div ref="surface" class="canvas-surface" :class="`tool-${tool}`" :style="grid" :aria-label="i18n.t('canvasBoard')" role="region" @wheel="wheel">
    <Stage ref="stage" :config="config" @dragmove="pan" @dragend="pan" @click="clear" @tap="clear"
      @pointerdown="startStroke" @pointermove="extendStroke" @pointerup="endStroke" @pointercancel="endStroke" @pointerleave="endStroke">
      <Layer>
        <Group v-for="item in rendered" :key="item.id" :config="{ x: item.x, y: item.y, draggable: tool === 'select', listening: tool === 'select' }"
          @click="onItemClick(item, $event)" @tap="onItemClick(item, $event)" @dblclick="tool === 'select' && emit('edit', item.id)" @dbltap="tool === 'select' && emit('edit', item.id)" @dragend="onItemMove(item, $event)">
          <Arrow v-if="item.kind === 'arrow'" :config="segment(item)" />
          <Line v-else-if="item.kind === 'line' || item.kind === 'stroke'" :config="segment(item)" />
          <template v-else>
            <Ellipse v-if="item.kind === 'ellipse'" :config="{ x: item.width / 2, y: item.height / 2, radiusX: item.width / 2, radiusY: item.height / 2, ...outline(item) }" />
            <Rect v-else :config="{ width: item.width, height: item.height, cornerRadius: 6, ...outline(item),
              ...(item.kind === 'text' && !selected.includes(item.id) ? { fill: 'rgba(255,255,255,.92)', strokeWidth: 0 } : {}) }" />
            <Text :config="textStyle(item)" />
          </template>
        </Group>
      </Layer>
    </Stage>
    <div class="canvas-world" :style="world">
      <div v-if="hasReading" ref="reading" class="canvas-reading" :style="{ left: `${readingBounds.x}px`, top: `${margin}px`, width: `${readingWidth}px` }"
        @pointerdown="startReadingDrag" @pointermove="moveReadingDrag" @pointerup="endReadingDrag" @pointercancel="endReadingDrag"
        @lostpointercapture="endReadingDrag">
        <slot name="reading" />
      </div>
      <slot name="editor" />
    </div>
  </div>
</template>

<style scoped>
.canvas-surface {
  position: absolute;
  inset: 0;
  min-width: 0;
  overflow: hidden;
  background-color: #f1f5fb;
  background-image: radial-gradient(circle, #a5b6d1 1px, transparent 1px);
  touch-action: none;
}
.canvas-world { position: absolute; top: 0; left: 0; width: 0; height: 0; transform-origin: top left; direction: ltr; pointer-events: none; }
.canvas-reading { position: absolute; pointer-events: auto; }
.tool-pan .canvas-reading, .tool-pen .canvas-reading { pointer-events: none; }
.canvas-reading:empty { display: none; }
.canvas-surface.tool-pan { cursor: grab; }
.canvas-surface.tool-pan:active { cursor: grabbing; }
.canvas-surface.tool-pen { cursor: crosshair; }
</style>
