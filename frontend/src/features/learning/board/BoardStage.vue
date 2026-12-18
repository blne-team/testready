<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { boardObjectLimits, type BoardBox, type BoardItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import { wheelScrollsPage } from '../lesson/reveal'
import BoardObjectView from '../objects/BoardObjectView.vue'
import BoardInteractionLayer from './BoardInteractionLayer.vue'
import BoardViewerLayer from './BoardViewerLayer.vue'
import { boardSnapshot } from './boardSnapshot'
import {
  boardLayout, boardMedia, isObjectItem, pointerButtons, type BoardArea, type BoardTool, type BoardViewers, type DocumentItem, type Excerpt, type ItemResize, type NoteAnchor,
} from './board-map'
import { useBoardCamera, type BoardCamera } from './useBoardCamera'
import { useBoardGestures, strokesOf, type StrokeItem } from './useBoardGestures'

/**
 * The board: a lesson's pages (`frames`, drawn by the `frames` slot), the items drawn in an HTML layer over them under
 * one camera (each through the one view of its kind: words as HTML, drawings and plots as SVG, images as HTML, document
 * viewers with their pager, taught pages with their player), and Konva over them for interaction
 * (`BoardInteractionLayer`). The camera pans and zooms (`useBoardCamera`); the tools draw, erase and select by box
 * (`useBoardGestures`).
 *
 * In Select mode a mouse or pen drag on the background selects items; a finger, the Pan tool, Space and the middle button
 * pan, and the wheel pans or, with Ctrl or Cmd, zooms, unless it turns over a part of a page that scrolls its own content.
 * Over a page the mouse reaches the page, so its questions and objects stay usable, unless it is on a drawn item or a
 * drawing tool is active. Touch screens have no hover: touches reach the pages while nothing drawn is selected, a tap on
 * a drawn item selects it, and a drag pans.
 */
const props = defineProps<{
  editing?: string
  items: BoardItem[]
  previewIds: ReadonlyMap<string, BoardItem>
  selected: readonly string[]
  tool: BoardTool
  emptyMessage?: TextKey
  label: string
  readonly?: boolean
  mediaUrl?: (image: string) => string
  viewers?: BoardViewers
  /** A lesson's pages reached so far, in world units. */
  frames?: readonly BoardArea[]
  /**
   * How far up from the bottom edge controls float over the board, in pixels. What the camera shows (a fitted page, the
   * whole board) is centred in the board above them, so no control covers it.
   */
  coveredBottom?: number
}>()
const emit = defineEmits<{
  select: [id: string, multiple: boolean]
  selectBox: [ids: string[], multiple: boolean]
  edit: [id: string]
  clear: []
  move: [id: string, x: number, y: number]
  resize: [changes: ItemResize[]]
  stroke: [strokes: StrokeItem[]]
  erase: [ids: string[]]
  viewerPage: [id: string, page: number]
  addNote: [anchor: NoteAnchor]
  revealNotes: [anchor: NoteAnchor]
  jumpToAnchor: [anchor: NoteAnchor]
  askPage: [item: DocumentItem]
  excerpt: [viewer: DocumentItem, excerpt: Excerpt]
}>()
const slots = defineSlots<{ conversation?: (props: { camera: BoardCamera; left: number }) => unknown; frames?: () => unknown; editor?: () => unknown }>()

const i18n = useI18nStore()
const surface = useTemplateRef<HTMLElement>('surface')
const itemLayer = useTemplateRef<HTMLElement>('itemLayer')
const interaction = useTemplateRef<InstanceType<typeof BoardInteractionLayer>>('interaction')
const camera = useBoardCamera(surface, {
  coveredBottom: () => props.coveredBottom ?? 0,
  content: () => props.items.map(item => item.box),
  preview: () => {
    const drawing = [...props.previewIds.values()]
    const boxes = drawing.map(item => item.box)
    // A local annotation should leave its subject in view. A new page takes the view on its own.
    if (drawing.length && props.selected.length && !drawing.some(item => item.kind === 'lesson')) {
      const selected = props.items.filter(item => props.selected.includes(item.id))
      boxes.push(...selected.map(item => item.box))
      const frame = props.frames?.at(-1)
      if (frame && selected.length < props.selected.length) boxes.push(frame)
    }
    return boxes
  },
  onPinch: () => gestures.cancel(),
})
const { size, view } = camera
// A thread grows down a clear strip beside the work. Opening it preserves the board view used by the next question.
const leftEdge = computed(() => {
  let left = 0
  for (const { box } of props.items) left = Math.min(left, box.x)
  for (const frame of props.frames ?? []) left = Math.min(left, frame.x)
  return left
})
/** Items being moved or resized, at their place and size of the moment, until the change is made. */
const live = shallowRef(new Map<string, BoardBox>())
const boxOf = (item: BoardItem) => live.value.get(item.id) ?? item.box
/** The item being dragged, whose note link hides until it is dropped. */
const dragging = ref<string>()
const itemAt = (point: { x: number; y: number }) => interaction.value?.itemAt(point)
const gestures = useBoardGestures({
  camera, tool: () => props.tool, readonly: () => !!props.readonly, itemAt,
  itemsWithin: box => interaction.value?.itemsWithin(box) ?? [],
  erasable: id => !props.previewIds.has(id),
  onStroke: strokes => emit('stroke', strokes),
  onErase: ids => emit('erase', ids),
  onSelectBox: (ids, multiple) => emit('selectBox', ids, multiple),
  onClear: () => emit('clear'),
})
watch(() => props.tool, () => gestures.cancel())

const drawing = computed(() => props.tool !== 'select' && props.tool !== 'pan')
/** The stroke being drawn, as the items it will take. */
const drawingStrokes = computed(() => {
  const ink = gestures.ink.value
  let part = 0
  return ink ? strokesOf(ink.points, ink.highlighter, () => `drawing-${part++}`) : []
})
const rendered = computed<BoardItem[]>(() => [...props.items, ...drawingStrokes.value])
// Keep a document viewer's controls usable when its page is fitted to a narrow screen.
const viewerControlsZoom = computed(() => Math.max(1, Math.min(boardLayout.maxViewerControlsZoom, 1 / view.value.zoom)))

function follow(id: string, box?: BoardBox) {
  const next = new Map(live.value)
  if (box) next.set(id, box)
  else next.delete(id)
  live.value = next
}
watch(() => props.selected, () => { if (live.value.size) live.value = new Map() })

const inside = (point: { x: number; y: number }, box: BoardArea) =>
  point.x >= box.x && point.y >= box.y && point.x <= box.x + box.width && point.y <= box.y + box.height

/** The kind of the last pointer pressed on the board; before any, the device's own. */
const lastPointer = ref<string>()
const { hoverless } = useLayoutBreakpoints()
/** Whether the pointer is a touch: touch screens have no hover to route the pointer by. */
const touchInput = computed(() => lastPointer.value ? lastPointer.value === 'touch' : hoverless.value)
/** Whether the mouse or pen hovers a page where no drawn item is. */
const overPage = ref(false)
/** Pointers reach the pages rather than the drawing. */
const toPages = computed(() => !!props.frames?.length && props.tool === 'select' &&
  (!rendered.value.length || (touchInput.value ? !props.selected.length : overPage.value)))

/** A finger pressed in Select mode, which pans as it drags and, if it does not, taps what is under it. */
let tap: { id: number; onPage: boolean } | undefined
/** The click that ends a touch the board handled does not also reach the page under it. */
let suppressClick = false

function press(event: PointerEvent) {
  suppressClick = false
  lastPointer.value = event.pointerType
  const target = event.target instanceof Element ? event.target : null
  const location = camera.surfacePoint(event.clientX, event.clientY)
  // A second finger pinches, whatever the first one did.
  if (camera.press(event, event.pointerType === 'mouse' && event.button === pointerButtons.middle || props.tool === 'pan') || camera.pinching.value) {
    if (event.pointerType === 'mouse') event.preventDefault()
    return
  }
  if (event.pointerType === 'mouse' && event.button !== pointerButtons.primary) return
  // Document viewers, note links and the text editor handle their own pointers.
  if (target?.closest('[data-board-control]')) {
    if (event.pointerType === 'touch' && target.closest('[data-board-thread]') && !target.closest('button,a,input,[role="slider"]')) camera.press(event, true)
    return
  }
  const onPage = !!target?.closest('[data-board-frame]')
  if (props.tool !== 'select') {
    if (surface.value) gestures.press(event, surface.value)
    return
  }
  if (event.pointerType === 'touch') {
    // A finger on a drawn item is Konva's (to select or move it); anywhere else it pans or taps.
    if (!toPages.value && itemAt(location)) return
    if (event.isPrimary && camera.press(event, true)) tap = { id: event.pointerId, onPage }
    return
  }
  if (!onPage && !itemAt(location) && surface.value) gestures.press(event, surface.value)
}

function move(event: PointerEvent) {
  camera.move(event)
  gestures.move(event)
  if (event.pointerType === 'touch' || event.buttons || !props.frames?.length) return
  const location = camera.surfacePoint(event.clientX, event.clientY)
  overPage.value = props.frames.some(box => inside(camera.worldPoint(location), box)) && !itemAt(location)
}

function release(event: PointerEvent) {
  gestures.release(event)
  const moved = camera.release(event)
  if (tap?.id !== event.pointerId) return
  const { onPage } = tap
  tap = undefined
  if (moved || event.type === 'pointercancel') {
    suppressClick = moved
    return
  }
  const id = itemAt(camera.surfacePoint(event.clientX, event.clientY))
  if (id && !props.previewIds.has(id)) {
    suppressClick = true
    emit('select', id, false)
  } else if (!onPage) emit('clear')
}

function absorbClick(event: MouseEvent) {
  if (!suppressClick) return
  suppressClick = false
  event.stopPropagation()
  event.preventDefault()
}

const overlaps = (a: BoardArea, b: BoardArea) => {
  const { margin } = boardLayout
  return a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin
}

/**
 * Where a new item of the given size goes: the first free place in view, in reading order, clear of items. When the view
 * has no free place, below everything with `avoidOverlap`, else the middle of the view. The view itself does not move.
 */
function freeSpot(item: { width: number; height: number }, avoidOverlap = false) {
  const { margin } = boardLayout
  const area = camera.workView()
  const taken: BoardArea[] = props.items.map(entry => entry.box)
  const step = margin * 2
  const clamp = (value: number) => Math.round(Math.max(-boardObjectLimits.coordinate, Math.min(value, boardObjectLimits.coordinate - boardObjectLimits.dimension)))
  // Spots on a grid over what is in view, nearest to the middle of the view first: a new item appears where the learner
  // is looking, moved aside only as far as the items already there require.
  const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2 }
  const spots: { x: number; y: number }[] = []
  for (let y = area.y; y + item.height <= area.y + area.height; y += step) {
    for (let x = area.x; x + item.width <= area.x + area.width; x += step) spots.push({ x, y })
  }
  const distance = (spot: { x: number; y: number }) => Math.hypot(spot.x + item.width / 2 - middle.x, spot.y + item.height / 2 - middle.y)
  const free = spots.sort((a, b) => distance(a) - distance(b)).find(spot => !taken.some(box => overlaps(box, { ...spot, ...item })))
  if (free) return { x: clamp(free.x), y: clamp(free.y) }
  if (avoidOverlap && taken.length) {
    const bottom = Math.max(...taken.map(entry => entry.y + entry.height))
    return { x: clamp(area.x), y: clamp(bottom + margin) }
  }
  return { x: clamp(area.x + (area.width - item.width) / 2), y: clamp(area.y + (area.height - item.height) / 2) }
}

/** Whether an item lies on a lesson page, by its middle: a page is a chalkboard and the board around it paper. */
function onPage(item: BoardItem) {
  if (!props.frames?.length) return false
  const box = boxOf(item)
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  return props.frames.some(frame => inside(middle, frame))
}

/**
 * An item's place on the board and the size its words fit and its drawing is drawn at (a note linked to a document page
 * keeps a band free for the link). Each is made once per item and box, so the item's view draws again only when the item
 * or its box changes, not when the camera or another item moves.
 */
interface ItemLayout {
  placement: { left: string; top: string; width: string; height: string }
  size: { width: number; height: number }
}
const layouts = new WeakMap<BoardItem, { box: BoardBox; layout: ItemLayout }>()
function layoutOf(item: BoardItem): ItemLayout {
  const box = boxOf(item)
  const known = layouts.get(item)
  if (known?.box === box) return known.layout
  const { x, y, width, height } = box
  const layout = {
    placement: { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` },
    size: { width, height: height - (item.kind === 'note' && item.anchor ? boardMedia.captionHeight : 0) },
  }
  layouts.set(item, { box, layout })
  return layout
}

defineExpose({
  zoomBy: camera.zoomBy, center: camera.center, showBox: camera.showBox, undoPreview: camera.undoPreview, freeSpot,
  /** The part of the board in view, in board units. */
  visibleWorld: camera.workView,
  /** Brings items into full view with the smallest move. */
  revealItems: (items: readonly BoardItem[]) => camera.reveal(items.map(item => item.box)),
  /** Fits the lesson's pages and every item in view. */
  fit: () => camera.fit([...props.frames ?? [], ...props.items.map(item => item.box)]),
  /** A picture of the given items alone, on white; undefined when none of them is drawn. */
  snapshot: (ids: readonly string[]) => itemLayer.value ? boardSnapshot(itemLayer.value, props.items.filter(item => ids.includes(item.id))) : undefined,
})
</script>

<template>
  <div ref="surface" tabindex="-1" class="board-surface absolute inset-0 min-w-0 touch-none overflow-clip bg-muted"
    :class="{ 'cursor-grab active:cursor-grabbing': tool === 'pan', 'cursor-crosshair': drawing }" role="region" :aria-label="label"
    @wheel="event => wheelScrollsPage(event) || camera.wheel(event)" @click.capture="absorbClick" @pointerdown="press" @pointermove="move" @pointerup="release" @pointercancel="release">
    <!-- A lesson's pages lie under the board's items, in the same world. -->
    <div v-if="frames" class="board-world pointer-events-none absolute left-0 top-0 size-0 origin-top-left" dir="ltr">
      <slot name="frames" />
    </div>
    <!-- The items, each through the one view of its kind; Konva over them takes the pointer. -->
    <div ref="itemLayer" class="board-world pointer-events-none absolute left-0 top-0 size-0 origin-top-left" dir="ltr">
      <template v-for="item in rendered" :key="item.id">
        <div v-if="isObjectItem(item)" :data-item-id="item.id" class="absolute transition-opacity"
          :class="{ 'board-paper': !onPage(item), 'opacity-25': gestures.erasing.value?.has(item.id), 'opacity-75': previewIds.has(item.id), invisible: editing === item.id }"
          :style="layoutOf(item).placement">
          <BoardObjectView class="size-full" :item="item" :size="layoutOf(item).size" :media-url="mediaUrl" />
        </div>
      </template>
    </div>
    <div class="absolute inset-0" :class="{ 'pointer-events-none': toPages }">
      <BoardInteractionLayer ref="interaction" :items="rendered" :preview-ids="previewIds" :selected="selected" :tool="tool" :readonly="readonly"
        :size="size" :view="camera.view" :marquee-box="gestures.marqueeBox.value" :live="live"
        @select="(id, multiple) => emit('select', id, multiple)" @edit="id => emit('edit', id)" @move="(id, x, y) => emit('move', id, x, y)"
        @resize="changes => emit('resize', changes)" @follow="follow" @dragging="id => { dragging = id }" />
    </div>
    <div v-if="emptyMessage && !slots.conversation" class="pointer-events-none absolute inset-0 grid place-items-center p-4">
      <p class="rounded-md border bg-background px-3 py-2 text-center text-sm text-muted-foreground">{{ i18n.t(emptyMessage) }}</p>
    </div>
    <div class="board-world pointer-events-none absolute left-0 top-0 size-0 origin-top-left" dir="ltr" data-board-control>
      <BoardViewerLayer v-if="viewers" :items="items" :preview-ids="previewIds" :viewers="viewers" :box-of="boxOf" :on-screen="camera.onScreen" :interactive="tool === 'select'"
        :editing="editing" :dragging="dragging" @viewer-page="(id, page) => emit('viewerPage', id, page)" @add-note="anchor => emit('addNote', anchor)"
        @reveal-notes="anchor => emit('revealNotes', anchor)" @jump-to-anchor="anchor => emit('jumpToAnchor', anchor)" @ask-page="item => emit('askPage', item)"
        @excerpt="(viewer, excerpt) => emit('excerpt', viewer, excerpt)" />
      <slot name="editor" />
    </div>
    <div v-if="slots.conversation" class="board-world pointer-events-none absolute left-0 top-0 size-0 origin-top-left" data-board-control>
      <slot name="conversation" :camera="camera" :left="leftEdge" />
    </div>
  </div>
</template>

<style scoped>
/* The board is drawn in world coordinates that follow the camera, which no utility class can express. */
.board-surface {
  background-image: radial-gradient(circle, var(--border) 1px, transparent 1px);
  background-size: v-bind('camera.gridSize.value');
  background-position: v-bind('camera.gridPosition.value');
}
.board-world {
  transform: v-bind('camera.worldTransform.value');
  --board-viewer-controls-zoom: v-bind(viewerControlsZoom);
}
</style>
