<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  Hand, LocateFixed, Maximize, Minus, MousePointer2, Pencil, PenLine, Plus, Shapes, StickyNote, Trash2,
} from '@lucide/vue'
import { canvasColors, canvasLimits, type CanvasItem, type CanvasKind, type CanvasShape, type TutorCanvasAction } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Separator } from '@/ui/components/separator'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/ui/components/tooltip'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import { useLearningCanvas, type CanvasConnection } from './useLearningCanvas'
import LearningCanvasStage from './canvas/LearningCanvasStage.vue'
import BoardButton from './canvas/BoardButton.vue'
import { canvasPalette, documentLayout, itemSizes, textKinds } from './canvas/canvas-map'

/**
 * A board the learner and the tutor work on together: reading cards, notes, shapes and drawings, saved as the learner
 * works. Selected items go to the tutor as context, and the tutor's notes and drawings can be kept on the board.
 */
const props = defineProps<{
  canvasKey: string; connection: CanvasConnection; externalNotice?: MessageKey
  /** Whether the board shows reading cards, and the name of the control that brings them into view. */
  documents?: boolean; documentsLabel?: MessageKey
}>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const { saved, items, loading, saving, dirty, error, conflict, refresh, flush, replace, resolveConflict, changeTutorOutput } =
  useLearningCanvas(props.canvasKey, session.account!.id, props.connection, error => emit('denied', error))
const board = ref<InstanceType<typeof LearningCanvasStage>>()
type Tool = 'select' | 'pan' | 'pen'
const mode = ref<Tool>('select')
const spacePan = ref(false)
const tool = computed<Tool>(() => spacePan.value ? 'pan' : mode.value)
const selected = ref<string[]>([])
const tutorItems = computed(() => new Map(saved.value?.tutorItems?.map(entry => [entry.item.id, entry])))
const visibleItems = computed(() => [
  ...items.value.filter(item => !tutorItems.value.has(item.id)),
  ...[...tutorItems.value.values()].map(entry => entry.item),
])
const selectedTutorItem = computed(() => selected.value.length === 1 ? tutorItems.value.get(selected.value[0]!) : undefined)
const selectionHasTutorItems = computed(() => selected.value.some(id => tutorItems.value.has(id)))
const edit = computed(() => selected.value.length === 1 ? visibleItems.value.find(item => item.id === selected.value[0]) : undefined)
const editing = ref<string>()
const managedText = ref('')
const editor = ref<HTMLTextAreaElement>()
const ready = computed(() => !!saved.value && !conflict.value)
const status = computed<MessageKey>(() => loading.value ? 'learningLoading' : saving.value ? 'savedSaving' : dirty.value ? 'canvasPending' : 'canvasSaved')
const itemLabels: Record<CanvasKind, MessageKey> = {
  note: 'canvasNote', text: 'canvasText', rectangle: 'canvasRectangle', ellipse: 'canvasEllipse',
  arrow: 'canvasArrow', line: 'canvasLine', stroke: 'canvasPen',
}
const tools = [
  { key: 'select', label: 'canvasSelect', icon: MousePointer2 },
  { key: 'pan', label: 'canvasPan', icon: Hand },
  { key: 'pen', label: 'canvasPen', icon: PenLine },
] as const
const shapes = ['text', 'rectangle', 'ellipse', 'line', 'arrow'] as const
// The open text editor sits over its item in world coordinates.
const editorLeft = computed(() => `${edit.value?.x ?? 0}px`)
const editorTop = computed(() => `${edit.value?.y ?? 0}px`)
const editorWidth = computed(() => `${edit.value?.width ?? 0}px`)
const editorHeight = computed(() => `${edit.value?.height ?? 0}px`)
const editorFill = computed(() => edit.value ? canvasPalette[edit.value.color].fill : 'transparent')
const editorInk = computed(() => edit.value ? canvasPalette[edit.value.color].stroke : 'inherit')

watch(saved, (next, previous) => {
  if (next && !previous && visibleItems.value.length && !props.documents) void nextTick(() => board.value?.fit())
}, { immediate: true })
watch(visibleItems, value => {
  selected.value = selected.value.filter(id => value.some(item => item.id === id))
  if (editing.value && !value.some(item => item.id === editing.value)) editing.value = undefined
})
watch(mode, () => { editing.value = undefined })

/** Holding the space bar pans, as in other whiteboards, unless the learner is typing. */
function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}
function spaceDown(event: KeyboardEvent) {
  if (event.code === 'Space' && !event.repeat && !typing(event.target) && !(event.target instanceof HTMLButtonElement)) {
    spacePan.value = true
    event.preventDefault()
  }
}
function spaceUp(event: KeyboardEvent) {
  if (event.code === 'Space') spacePan.value = false
}
onMounted(() => {
  window.addEventListener('keydown', spaceDown)
  window.addEventListener('keyup', spaceUp)
})
onUnmounted(() => {
  window.removeEventListener('keydown', spaceDown)
  window.removeEventListener('keyup', spaceUp)
})

function clearSelection() {
  selected.value = []
  editing.value = undefined
}

function selectItem(id: string, multiple: boolean) {
  editing.value = undefined
  selected.value = multiple
    ? selected.value.includes(id) ? selected.value.filter(item => item !== id) : [...selected.value, id].slice(-canvasLimits.selected)
    : [id]
}

async function editItem(id: string, focus = false) {
  const item = visibleItems.value.find(item => item.id === id)
  if (!item || item.points || !ready.value) return
  selectItem(id, false)
  mode.value = 'select'
  await nextTick()
  if (focus) board.value?.center(item)
  managedText.value = item.text
  editing.value = id
  await nextTick()
  editor.value?.focus({ preventScroll: true })
}

function update(id: string, changes: Partial<CanvasShape>) {
  const managed = tutorItems.value.get(id)
  if (managed) void changeTutorOutput(managed.outputId, managed.action, { item: { ...managed.item, ...changes } })
  else replace(items.value.map(item => item.id === id ? { ...item, ...changes } : item))
}

const position = (value: number) => Math.max(-canvasLimits.coordinate, Math.min(value, canvasLimits.coordinate))
function move(id: string, x: number, y: number) {
  update(id, { x: position(x), y: position(y) })
}

function add(kind: CanvasKind, text = '', stroke?: CanvasShape) {
  const origin = board.value?.drawingOrigin() ?? { x: documentLayout.margin, y: documentLayout.margin }
  const points = kind === 'line' || kind === 'arrow' ? [0, 0, itemSizes.segment, 0] : undefined
  const item: CanvasItem = {
    ...origin, kind, ...(kind === 'note' ? itemSizes.note : itemSizes.shape),
    color: kind === 'note' ? 'amber' : 'blue', text,
    ...(points && { points }), ...stroke, id: crypto.randomUUID(),
  }
  if (!replace([...items.value, item])) return false
  if (!stroke) {
    mode.value = 'select'
    selectItem(item.id, false)
    board.value?.center(item)
    if (!text && (kind === 'note' || kind === 'text')) void editItem(item.id)
  }
  return true
}

function resize(item: CanvasItem, axis: 'width' | 'height', event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  if (!Number.isFinite(value) || value < itemSizes.minimum || value > canvasLimits.dimension) return
  const scale = value / item[axis]
  const dimension = axis === 'width' ? 0 : 1
  update(item.id, { [axis]: value, points: item.points?.map((point, index) =>
    index % 2 === dimension ? Math.max(-canvasLimits.dimension, Math.min(point * scale, canvasLimits.dimension)) : point) })
}

function nudge(item: CanvasItem, event: KeyboardEvent) {
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
  if (!delta || !ready.value || tutorItems.value.has(item.id)) return
  event.preventDefault()
  const step = event.shiftKey ? 20 : 4
  move(item.id, item.x + delta[0]! * step, item.y + delta[1]! * step)
  const updated = items.value.find(candidate => candidate.id === item.id)
  if (updated) board.value?.center(updated)
}

async function removeSelection() {
  const managed = selectedTutorItem.value
  if (managed) {
    if (await changeTutorOutput(managed.outputId, managed.action, null)) clearSelection()
  } else if (!selectionHasTutorItems.value && replace(items.value.filter(item => !selected.value.includes(item.id)))) {
    clearSelection()
  }
}

async function keepTutorOutput(output: string, action: TutorCanvasAction) {
  const origin = board.value?.drawingOrigin() ?? { x: documentLayout.margin, y: documentLayout.margin }
  if (!await changeTutorOutput(output, action, origin)) return false
  const added = saved.value?.tutorItems?.filter(entry => entry.outputId === output && entry.action === action).map(entry => entry.item)
  if (added?.length) board.value?.revealItems(added)
  return true
}

function selectedItems() {
  const byId = new Map(visibleItems.value.map(item => [item.id, item]))
  return selected.value.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
}

/**
 * Saves the board and returns what goes to the tutor with a question: the selected items' ids (possibly none), and a
 * picture of them when they include drawn shapes, which item text alone does not convey. Null when the board could not
 * be saved.
 */
async function tutorSelection(): Promise<{ ids: string[]; image?: string } | null> {
  finishEditing()
  if (!await flush()) return null
  const chosen = selectedItems()
  const drawn = chosen.some(item => !textKinds.includes(item.kind))
  const image = drawn ? board.value?.snapshot(chosen.map(item => item.id)) : undefined
  return { ids: chosen.map(item => item.id), ...(image && { image }) }
}

function changeText(item: CanvasItem, event: Event) {
  const text = (event.target as HTMLTextAreaElement).value
  if (tutorItems.value.has(item.id)) managedText.value = text
  else update(item.id, { text })
}

function finishEditing() {
  const item = tutorItems.value.get(editing.value ?? '')?.item
  if (item && item.text !== managedText.value) update(item.id, { text: managedText.value })
  editing.value = undefined
}

function focusReading() {
  mode.value = 'select'
  board.value?.focusReading()
}

defineExpose({ selectedItems, tutorSelection, finishEditing, keepTutorOutput, focusReading })
</script>

<template>
  <TooltipProvider :delay-duration="300">
    <article class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div class="flex shrink-0 flex-wrap items-center gap-1 border-b bg-background px-2 py-1" role="toolbar" :aria-label="i18n.t('canvasTools')">
        <ToggleGroup type="single" size="sm" :model-value="mode" @update:model-value="value => { if (value) mode = value as Tool }">
          <Tooltip v-for="entry in tools" :key="entry.key">
            <TooltipTrigger as-child>
              <ToggleGroupItem :value="entry.key" :aria-label="i18n.t(entry.label)" :disabled="entry.key === 'pen' && !ready">
                <component :is="entry.icon" aria-hidden="true" />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>{{ i18n.t(entry.label) }}</TooltipContent>
          </Tooltip>
        </ToggleGroup>
        <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-5" />
        <BoardButton :label="i18n.t('canvasAddNote')" :disabled="!ready" @click="add('note')"><StickyNote aria-hidden="true" /></BoardButton>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger as-child>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasAddShape')" :disabled="!ready"><Shapes aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{{ i18n.t('canvasAddShape') }}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="start">
            <DropdownMenuItem v-for="kind in shapes" :key="kind" @select="add(kind)">{{ i18n.t(itemLabels[kind]) }}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <slot name="materials" />
        <div class="ms-auto flex items-center gap-1">
          <BoardButton v-if="documents" :label="i18n.t(documentsLabel ?? 'canvasOpenLesson')" @click="focusReading"><LocateFixed aria-hidden="true" /></BoardButton>
          <BoardButton :label="i18n.t('canvasZoomOut')" class="max-sm:hidden" @click="board?.zoomBy(.85)"><Minus aria-hidden="true" /></BoardButton>
          <BoardButton :label="i18n.t('canvasZoomIn')" class="max-sm:hidden" @click="board?.zoomBy(1.18)"><Plus aria-hidden="true" /></BoardButton>
          <BoardButton :label="i18n.t('canvasFit')" @click="board?.fit()"><Maximize aria-hidden="true" /></BoardButton>
          <slot name="actions" />
        </div>
      </div>

      <div class="relative isolate min-h-0 flex-1 overflow-hidden">
        <LearningCanvasStage ref="board" :items="visibleItems" :tool="tool" :selected="selected" :editing="editing" :documents="documents"
          @select="selectItem" @edit="editItem" @clear="clearSelection" @move="move" @stroke="add('stroke', '', $event)">
          <template v-if="documents" #documents><slot name="documents" /></template>
          <template #editor>
            <textarea v-if="edit && editing === edit.id" :key="edit.id" ref="editor" :value="selectedTutorItem ? managedText : edit.text"
              class="board-editor pointer-events-auto absolute resize-none rounded-md border-2 border-ring p-2 font-sans text-base leading-tight outline-none"
              dir="auto" :aria-label="i18n.t('canvasLabel')" :maxlength="canvasLimits.text"
              @input="changeText(edit, $event)" @blur="finishEditing" @wheel.stop @keydown.esc.prevent="editing = undefined" />
          </template>
        </LearningCanvasStage>

        <div v-if="selected.length" class="absolute start-2 bottom-2 z-10 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-lg border bg-popover p-1 shadow-md"
          role="group" :aria-label="i18n.t('canvasItemsSelected', { n: selected.length })">
          <BoardButton v-if="edit && !edit.points" :label="i18n.t('canvasLabel')" @click="editItem(edit.id, true)"><Pencil aria-hidden="true" /></BoardButton>
          <template v-if="edit">
            <label class="flex items-center gap-1 text-xs text-muted-foreground">
              <span class="sr-only">{{ i18n.t('canvasWidth') }}</span>
              <Input type="number" class="h-8 w-18" :model-value="edit.width" :min="itemSizes.minimum" :max="canvasLimits.dimension" @change="resize(edit, 'width', $event)" />
            </label>
            <label class="flex items-center gap-1 text-xs text-muted-foreground">
              <span class="sr-only">{{ i18n.t('canvasHeight') }}</span>
              <Input type="number" class="h-8 w-18" :model-value="edit.height" :min="itemSizes.minimum" :max="canvasLimits.dimension" @change="resize(edit, 'height', $event)" />
            </label>
            <NativeSelect class="h-8 py-1" :aria-label="i18n.t('canvasColor')" :model-value="edit.color"
              @update:model-value="color => update(edit!.id, { color: color as CanvasItem['color'] })">
              <NativeSelectOption v-for="color in canvasColors" :key="color" :value="color">{{ i18n.t(`canvasColor_${color}`) }}</NativeSelectOption>
            </NativeSelect>
          </template>
          <span v-if="selectedTutorItem" class="px-1 text-xs text-muted-foreground">{{ i18n.t('canvasTutorSaved') }}</span>
          <BoardButton v-if="selectedTutorItem || !selectionHasTutorItems" :label="i18n.t(selectedTutorItem ? 'canvasTutorRemove' : 'canvasDelete')"
            :disabled="!ready || saving" @click="removeSelection"><Trash2 aria-hidden="true" /></BoardButton>
          <slot name="selection" />
        </div>

        <Badge variant="outline" class="pointer-events-none absolute end-2 z-10 bg-background/90 text-muted-foreground"
          :class="selected.length ? 'top-2' : 'bottom-2'" aria-live="polite">{{ i18n.t(status) }}</Badge>

        <div v-if="conflict || error || externalNotice" class="absolute start-2 top-2 z-20 w-[min(32rem,calc(100%-1rem))]">
          <WorkspaceNotice v-if="conflict" :text="i18n.t('canvasConflict')" tone="error">
            <Button variant="outline" size="sm" @click="resolveConflict(true)">{{ i18n.t('canvasKeepMine') }}</Button>
            <Button variant="outline" size="sm" @click="resolveConflict(false)">{{ i18n.t('canvasUseSaved') }}</Button>
          </WorkspaceNotice>
          <WorkspaceNotice v-else :text="i18n.t((error || externalNotice)!)" tone="error">
            <Button v-if="error === 'canvasSaveError' || error === 'canvasLoadError'" variant="outline" size="sm" @click="saved ? flush() : refresh()">{{ i18n.t('savedRetry') }}</Button>
          </WorkspaceNotice>
        </div>
        <div>
          <Button v-for="item in visibleItems" :key="item.id" variant="secondary" size="sm"
            class="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-30" :aria-pressed="selected.includes(item.id)"
            @click="selectItem(item.id, false); board?.center(item)" @keydown="nudge(item, $event)">
            {{ item.text.trim().slice(0, 55) || i18n.t(itemLabels[item.kind]) }}
          </Button>
        </div>
      </div>
    </article>
  </TooltipProvider>
</template>

<style scoped>
/* The text editor covers its item, wherever the item sits on the board. */
.board-editor {
  left: v-bind(editorLeft);
  top: v-bind(editorTop);
  width: v-bind(editorWidth);
  height: v-bind(editorHeight);
  background: v-bind(editorFill);
  color: v-bind(editorInk);
}
</style>
