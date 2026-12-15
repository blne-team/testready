<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch, watchEffect, type Ref } from 'vue'
import { Stage, Layer, Group, Rect, Line, Transformer } from 'vue-konva/core'
import './konvaShapes'
import type { KonvaEventObject, Node } from 'konva/lib/Node'
import type { Layer as KonvaLayer } from 'konva/lib/Layer'
import type { Stage as KonvaStage } from 'konva/lib/Stage'
import type { Box as TransformBox, Transformer as KonvaTransformer } from 'konva/lib/shapes/Transformer'
import { boardObjectLimits, type BoardBox, type BoardItem } from '@testready/shared'
import { useTheme } from '@/ui/theme'
import { itemStyle, selectionBox, type BoardArea, type BoardTool, type ItemResize } from './board-map'

/**
 * The board's interaction layer, drawn by Konva over the items' views under the same camera: a transparent hit area per
 * item (along a line, arrow or stroke; its box for any other item), the selection outlines, the resize handles and the
 * selection box. In Select mode an item is clicked to select it, double-clicked to edit its words, dragged to move it and
 * resized by its handles; pictures, document viewers and taught pages keep their proportions. The tutor's proposed items take no input.
 */
const props = defineProps<{
  items: readonly BoardItem[]
  previewIds: ReadonlyMap<string, BoardItem>
  selected: readonly string[]
  tool: BoardTool
  readonly?: boolean
  size: { width: number; height: number }
  /** The camera's view, which the stage follows by itself, so the items' hit areas are not made again per frame of a move. */
  view: Readonly<Ref<{ x: number; y: number; zoom: number }>>
  marqueeBox?: BoardArea
  /** Items being moved or resized, at their place and size of the moment. */
  live: ReadonlyMap<string, BoardBox>
}>()
const emit = defineEmits<{
  select: [id: string, multiple: boolean]
  edit: [id: string]
  move: [id: string, x: number, y: number]
  resize: [changes: ItemResize[]]
  /** An item's place and size of the moment while it is moved or resized; none once the change is made. */
  follow: [id: string, box?: BoardBox]
  dragging: [id: string | undefined]
}>()

const { isDark, accent } = useTheme()
/** Selections take the theme's primary colour. Konva paints values, so it reads the colour once the theme has applied. */
const selectionColor = ref('')
watch([isDark, accent], () => {
  selectionColor.value = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
}, { immediate: true, flush: 'post' })

const stage = ref<{ getNode: () => KonvaStage }>()
const layer = ref<{ getNode: () => KonvaLayer }>()
const transformer = ref<{ getNode: () => KonvaTransformer }>()
/** The stage's size and camera, one object changed in place, which the stage watches; the layer's template never reads it. */
const config = reactive({ width: 0, height: 0, x: 0, y: 0, scaleX: 1, scaleY: 1 })
watchEffect(() => {
  const { x, y, zoom } = props.view.value
  Object.assign(config, { ...props.size, x, y, scaleX: zoom, scaleY: zoom })
})

/** The item drawn at a point of the board (in pixels of the board), if any: the id of the group whose shape is hit there. */
function itemAt(location: { x: number; y: number }) {
  const node = layer.value?.getNode()
  let hit: Node | null | undefined = stage.value?.getNode().getIntersection(location)
  while (hit && hit.getParent() !== node) hit = hit.getParent()
  return hit?.id() || undefined
}

/** Board items in reading order: top to bottom, then left to right. */
const readingOrder = (a: { box: BoardBox }, b: { box: BoardBox }) => a.box.y - b.box.y || a.box.x - b.box.x

/** The learner's items wholly inside a box of the world, in reading order. */
function itemsWithin(box: BoardArea) {
  const node = layer.value?.getNode()
  if (!node) return []
  const known = new Set(props.items.map(item => item.id))
  return node.getChildren(child => !props.previewIds.has(child.id()) && known.has(child.id()))
    .map(child => ({ id: child.id(), box: child.getClientRect({ relativeTo: node, skipStroke: true }) }))
    .filter(({ box: item }) => item.x >= box.x && item.y >= box.y && item.x + item.width <= box.x + box.width && item.y + item.height <= box.y + box.height)
    .sort(readingOrder)
    .map(item => item.id)
}

/**
 * An item's group, with its pointer handlers (vue-konva binds `on…` keys of a config as Konva events). Moving and resizing
 * it moves and resizes the item's view as it happens.
 */
function groupConfig(item: BoardItem) {
  const selecting = props.tool === 'select'
  const proposed = props.previewIds.has(item.id)
  const edit = () => { if (props.tool === 'select') emit('edit', item.id) }
  const select = (event: KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (props.tool !== 'select') return
    event.cancelBubble = true
    emit('select', item.id, 'shiftKey' in event.evt && event.evt.shiftKey)
  }
  const { x, y } = props.live.get(item.id) ?? item.box
  return {
    id: item.id, x, y, draggable: selecting && !proposed && !props.readonly,
    listening: (selecting || props.tool === 'eraser') && !proposed,
    onClick: select, onTap: select, onDblclick: edit, onDbltap: edit,
    onDragstart: () => emit('dragging', item.id),
    onDragmove: (event: KonvaEventObject<DragEvent>) => emit('follow', item.id, { ...item.box, x: event.target.x(), y: event.target.y() }),
    onTransform: (event: KonvaEventObject<Event>) => emit('follow', item.id, {
      x: event.target.x(), y: event.target.y(), width: item.box.width * event.target.scaleX(), height: item.box.height * event.target.scaleY(),
    }),
    onDragend: (event: KonvaEventObject<DragEvent>) => {
      emit('dragging', undefined)
      if (props.tool === 'select') emit('move', item.id, event.target.x(), event.target.y())
      emit('follow', item.id)
    },
  }
}

/** Points in percent of a box, as x, y pairs in the box's own pixels. */
const pixels = (points: number[], box: BoardBox) => points.map((value, index) => value / 100 * (index % 2 ? box.height : box.width))

/** Where the pointer takes an item. Hit areas are transparent; the item's view under them shows it. */
function hitArea(item: BoardItem) {
  const box = item.box
  return 'points' in item
    ? { line: { points: pixels(item.points, box), stroke: 'transparent', hitStrokeWidth: itemStyle.lineHit, lineCap: 'round', lineJoin: 'round' } }
    : { rect: { width: box.width, height: box.height, fill: 'transparent' } }
}

const selectionOutline = (item: BoardItem) => ({
  width: item.box.width, height: item.box.height, stroke: selectionColor.value, strokeWidth: itemStyle.selectedOutline,
  strokeScaleEnabled: false, listening: false,
})

/** The selected items the learner can resize: in Select mode, on their own board, not proposed. */
const resizable = computed(() => props.tool === 'select' && !props.readonly
  ? props.items.filter(item => props.selected.includes(item.id) && !props.previewIds.has(item.id))
  : [])
const proportional = (item: BoardItem) => item.kind === 'image' || item.kind === 'document' || item.kind === 'lesson'
const sized = (value: number) => Math.max(boardObjectLimits.minSize, Math.min(Math.round(value), boardObjectLimits.dimension))

/** Turns the handles' scaling into each item's new box, and reports them as one change; points keep their place in the box. */
function finishResize() {
  const changes: ItemResize[] = (transformer.value?.getNode().nodes() ?? []).flatMap(node => {
    const item = props.items.find(candidate => candidate.id === node.id())
    if (!item) return []
    const box = { x: node.x(), y: node.y(), width: sized(item.box.width * node.scaleX()), height: sized(item.box.height * node.scaleY()) }
    node.scale({ x: 1, y: 1 })
    emit('follow', item.id)
    return [{ id: item.id, box }]
  })
  if (changes.length) emit('resize', changes)
}

const transformerConfig = computed(() => {
  const keepRatio = resizable.value.some(proportional)
  return {
    rotateEnabled: false, flipEnabled: false, ignoreStroke: true, keepRatio,
    enabledAnchors: keepRatio ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
      : ['top-left', 'top-center', 'top-right', 'middle-right', 'middle-left', 'bottom-left', 'bottom-center', 'bottom-right'],
    anchorSize: itemStyle.resizeAnchor, anchorCornerRadius: itemStyle.resizeAnchorRadius, anchorStroke: selectionColor.value, borderStroke: selectionColor.value,
    // The handles stop where an item would leave its allowed size, measured on screen at the current zoom.
    boundBoxFunc: (previous: TransformBox, next: TransformBox) => {
      const zoom = props.view.value.zoom
      const fits = (value: number) => Math.abs(value) >= boardObjectLimits.minSize * zoom && Math.abs(value) <= boardObjectLimits.dimension * zoom
      return fits(next.width) && fits(next.height) ? next : previous
    },
    onTransformend: finishResize,
  }
})

/** Fits the handles to their items as they now stand, and redraws them with the hit areas a drag on them needs. */
function placeHandles() {
  const handles = transformer.value?.getNode()
  if (!handles?.nodes().length || handles.isTransforming()) return
  handles.forceUpdate()
  handles.getLayer()?.batchDraw()
}

// The handles follow the selection, once its groups are on the stage.
watch([resizable, () => props.items], () => nextTick(() => {
  const handles = transformer.value?.getNode()
  if (!handles) return
  const ids = new Set(resizable.value.map(item => item.id))
  const nodes = layer.value?.getNode().getChildren(node => ids.has(node.id())) ?? []
  // Attaching the same items again would drop a drag already under way on a handle.
  const attached = handles.nodes()
  if (nodes.length !== attached.length || nodes.some((node, index) => node !== attached[index])) handles.nodes(nodes)
  placeHandles()
}), { flush: 'post' })
// The handles measure their items on the screen, so they follow the camera too.
watch(props.view, () => placeHandles(), { flush: 'post' })

defineExpose({ itemAt, itemsWithin })
</script>

<template>
  <Stage ref="stage" :config="config">
    <Layer ref="layer">
      <Group v-for="item in items" :key="item.id" :config="groupConfig(item)">
        <Line v-if="'line' in hitArea(item)" :config="hitArea(item).line" />
        <Rect v-else :config="hitArea(item).rect" />
        <Rect v-if="selected.includes(item.id)" :config="selectionOutline(item)" />
      </Group>
      <Transformer v-if="resizable.length" ref="transformer" :config="transformerConfig" />
      <template v-if="marqueeBox">
        <Rect :config="{ ...marqueeBox, listening: false, fill: selectionColor, opacity: selectionBox.fillOpacity }" />
        <Rect :config="{ ...marqueeBox, listening: false, stroke: selectionColor, strokeWidth: selectionBox.strokeWidth, strokeScaleEnabled: false }" />
      </template>
    </Layer>
  </Stage>
</template>
