<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useSlots, watch } from 'vue'
import { ArrowsPointingOutIcon, BookOpenIcon, CursorArrowRaysIcon, HandRaisedIcon, MinusIcon, PencilIcon, PlusIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { canvasColors, canvasLimits, type CanvasItem, type CanvasKind, type CanvasShape, type TutorCanvasAction } from '@exameow/shared'
import { HostedRequestError } from '@/api/hosted'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useHostedSession } from '@/stores/hostedSession'
import { useI18nStore } from '@/stores/i18n'
import { useLearningCanvas, type CanvasConnection } from '@/composables/useLearningCanvas'
import LearningCanvasStage from './canvas/LearningCanvasStage.vue'
import { canvasPalette } from './canvas/canvas-map'
import type { MessageKey } from '@/config/copy'

const props = defineProps<{ canvasKey: string; connection: CanvasConnection; externalNotice?: MessageKey }>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const slots = useSlots()
const i18n = useI18nStore()
const session = useHostedSession()
const { saved, items, loading, saving, dirty, error, conflict, refresh, flush, replace, resolveConflict, changeTutorOutput } =
  useLearningCanvas(props.canvasKey, session.account!.id, props.connection, error => emit('denied', error))
const board = ref<InstanceType<typeof LearningCanvasStage>>()
const mode = ref<'select' | 'pan' | 'pen'>('select')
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
const notice = ref<MessageKey>()
const ready = computed(() => !!saved.value && !conflict.value)
const itemLabels: Record<CanvasKind, MessageKey> = {
  note: 'canvasNote', text: 'canvasText', rectangle: 'canvasRectangle', ellipse: 'canvasEllipse',
  arrow: 'canvasArrow', line: 'canvasLine', stroke: 'canvasPen',
}
const tools = [
  { key: 'select', label: 'canvasSelect', icon: CursorArrowRaysIcon },
  { key: 'pan', label: 'canvasPan', icon: HandRaisedIcon },
  { key: 'pen', label: 'canvasPen', icon: PencilIcon },
] as const

onMounted(() => {
  if (visibleItems.value.length && !slots.reading) requestAnimationFrame(() => board.value?.fit())
})
watch(saved, (next, previous) => {
  if (next && !previous && visibleItems.value.length && !slots.reading) void nextTick(() => board.value?.fit())
})

watch(visibleItems, value => {
  selected.value = selected.value.filter(id => value.some(item => item.id === id))
  if (editing.value && !value.some(item => item.id === editing.value)) editing.value = undefined
})
watch(mode, () => { editing.value = undefined })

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
  const origin = board.value?.drawingOrigin() ?? { x: 24, y: 24 }
  const points = kind === 'line' || kind === 'arrow' ? [0, 0, 124, 0] : undefined
  const item: CanvasItem = {
    ...origin, kind, width: kind === 'note' ? 240 : 132, height: kind === 'note' ? 156 : 70,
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
  if (!Number.isFinite(value) || value < 16 || value > canvasLimits.dimension) return
  const scale = value / item[axis]
  const dimension = axis === 'width' ? 0 : 1
  update(item.id, { [axis]: value, points: item.points?.map((point, index) =>
    index % 2 === dimension ? Math.max(-canvasLimits.dimension, Math.min(point * scale, canvasLimits.dimension)) : point) })
}

function nudge(item: CanvasItem, event: KeyboardEvent) {
  const delta = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  }[event.key]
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
  const origin = board.value?.drawingOrigin() ?? { x: 24, y: 24 }
  if (!await changeTutorOutput(output, action, origin)) return false
  const added = saved.value?.tutorItems?.filter(entry => entry.outputId === output && entry.action === action).map(entry => entry.item)
  if (added?.length) board.value?.revealItems(added)
  return true
}

function selectedItems() {
  const byId = new Map(visibleItems.value.map(item => [item.id, item]))
  return selected.value.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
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

defineExpose({ flush, ready, selectedItems, finishEditing, keepTutorOutput, focusReading })
</script>

<template>
  <article class="lesson-workspace">
    <div class="board-toolbar" role="group" :aria-label="i18n.t('canvasTools')">
      <button v-for="tool in tools" :key="tool.key" type="button" class="board-tool"
        :title="i18n.t(tool.label)" :aria-label="i18n.t(tool.label)" :aria-pressed="mode === tool.key"
        :disabled="tool.key === 'pen' && !ready" @click="mode = tool.key">
        <component :is="tool.icon" class="size-5" aria-hidden="true" />
      </button>
      <button type="button" class="btn-outlined add-note" :disabled="!ready" @click="add('note')">
        <PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('canvasNote') }}
      </button>
      <select class="canvas-shape-select input-outlined" :aria-label="i18n.t('canvasAddShape')" :disabled="!ready"
        value="" @change="add(($event.target as HTMLSelectElement).value as CanvasKind); ($event.target as HTMLSelectElement).value = ''">
        <option value="" disabled>{{ i18n.t('canvasAddShape') }}</option>
        <option v-for="kind in (['text', 'rectangle', 'ellipse', 'line', 'arrow'] as const)" :key="kind" :value="kind">{{ i18n.t(itemLabels[kind]) }}</option>
      </select>
      <div class="board-zoom">
        <button v-if="$slots.reading" type="button" class="board-tool" :title="i18n.t('canvasOpenLesson')" :aria-label="i18n.t('canvasOpenLesson')" @click="focusReading"><BookOpenIcon class="size-5" aria-hidden="true" /></button>
        <button type="button" class="board-tool" :title="i18n.t('canvasZoomOut')" :aria-label="i18n.t('canvasZoomOut')" @click="board?.zoomBy(.85)"><MinusIcon class="size-4" aria-hidden="true" /></button>
        <button type="button" class="board-tool" :title="i18n.t('canvasZoomIn')" :aria-label="i18n.t('canvasZoomIn')" @click="board?.zoomBy(1.18)"><PlusIcon class="size-4" aria-hidden="true" /></button>
        <button type="button" class="board-tool" :title="i18n.t('canvasFit')" :aria-label="i18n.t('canvasFit')" @click="board?.fit()"><ArrowsPointingOutIcon class="size-4" aria-hidden="true" /></button>
      </div>
      <slot name="actions" />
    </div>

    <div class="board-viewport">
      <LearningCanvasStage ref="board" :items="visibleItems" :tool="mode" :selected="selected" :editing="editing"
        @select="selectItem" @edit="editItem" @clear="clearSelection" @move="move" @stroke="add('stroke', '', $event)">
        <template v-if="$slots.reading" #reading><slot name="reading" /></template>
        <template #editor>
          <textarea v-if="edit && editing === edit.id" :key="edit.id" ref="editor" :value="selectedTutorItem ? managedText : edit.text"
            class="world-editor" :style="{ left: `${edit.x}px`, top: `${edit.y}px`, width: `${edit.width}px`, height: `${edit.height}px`,
              background: canvasPalette[edit.color].fill, color: canvasPalette[edit.color].stroke }"
            dir="auto" :aria-label="i18n.t('canvasLabel')" :maxlength="canvasLimits.text"
            @input="changeText(edit, $event)" @blur="finishEditing" @wheel.stop @keydown.esc.prevent="editing = undefined" />
        </template>
      </LearningCanvasStage>

      <div v-if="selected.length" class="object-tools" role="group" :aria-label="i18n.t('canvasItemsSelected', { n: selected.length })">
        <button v-if="edit && !edit.points" type="button" class="board-tool" :aria-label="i18n.t('canvasLabel')" :title="i18n.t('canvasLabel')" @click="editItem(edit.id, true)">
          <PencilIcon class="size-4" aria-hidden="true" />
        </button>
        <template v-if="edit">
          <label><span class="sr-only">{{ i18n.t('canvasWidth') }}</span>
            <input type="number" class="dimension-input" :value="edit.width" min="16" :max="canvasLimits.dimension" @change="resize(edit, 'width', $event)" />
          </label>
          <label><span class="sr-only">{{ i18n.t('canvasHeight') }}</span>
            <input type="number" class="dimension-input" :value="edit.height" min="16" :max="canvasLimits.dimension" @change="resize(edit, 'height', $event)" />
          </label>
          <select class="color-select" :aria-label="i18n.t('canvasColor')" :value="edit.color"
            @change="update(edit.id, { color: ($event.target as HTMLSelectElement).value as CanvasItem['color'] })">
            <option v-for="color in canvasColors" :key="color" :value="color">{{ i18n.t(`canvasColor_${color}`) }}</option>
          </select>
        </template>
        <span v-if="selectedTutorItem" class="workspace-hint text-xs">{{ i18n.t('canvasTutorSaved') }}</span>
        <button v-if="selectedTutorItem || !selectionHasTutorItems" type="button" class="board-tool" :disabled="!ready || saving"
          :aria-label="i18n.t(selectedTutorItem ? 'canvasTutorRemove' : 'canvasDelete')"
          :title="i18n.t(selectedTutorItem ? 'canvasTutorRemove' : 'canvasDelete')" @click="removeSelection">
          <XMarkIcon class="size-5" aria-hidden="true" />
        </button>
        <slot name="selection" />
      </div>

      <div class="board-status" aria-live="polite">
        {{ i18n.t(loading ? 'learningLoading' : saving ? 'savedSaving' : dirty ? 'canvasPending' : saved ? 'canvasSaved' : 'canvasBoard') }}
      </div>

      <slot name="overlay" />

      <div v-if="conflict || error || notice || externalNotice" class="board-alert">
        <WorkspaceNotice v-if="conflict" :text="i18n.t('canvasConflict')" tone="error">
          <button type="button" class="btn-outlined" @click="resolveConflict(true)">{{ i18n.t('canvasKeepMine') }}</button>
          <button type="button" class="btn-outlined" @click="resolveConflict(false)">{{ i18n.t('canvasUseSaved') }}</button>
        </WorkspaceNotice>
        <WorkspaceNotice v-else :text="i18n.t((error || notice || externalNotice)!)" tone="error">
          <button v-if="error === 'canvasSaveError' || error === 'canvasLoadError'" type="button" class="btn-outlined" @click="saved ? flush() : refresh()">{{ i18n.t('savedRetry') }}</button>
        </WorkspaceNotice>
      </div>
      <div class="keyboard-items">
        <button v-for="item in visibleItems" :key="item.id" type="button" :aria-pressed="selected.includes(item.id)"
          @click="selectItem(item.id, false); board?.center(item)" @keydown="nudge(item, $event)">
          {{ item.text.trim().slice(0, 55) || i18n.t(itemLabels[item.kind]) }}
        </button>
      </div>
    </div>
  </article>
</template>

<style scoped>
.lesson-workspace { display: flex; flex: 1; flex-direction: column; min-height: 0; min-width: 0; }
.board-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; padding: .4rem .65rem; border-bottom: 1px solid rgb(var(--md-outline-variant)); background: rgb(var(--md-surface)); }
.board-tool { display: grid; place-items: center; width: 2.15rem; height: 2.15rem; border-radius: .45rem; color: rgb(var(--md-on-surface)); }
.board-tool:hover, .board-tool[aria-pressed="true"] { color: rgb(var(--md-on-primary-container)); background: rgb(var(--md-primary-container)); }
.board-toolbar .btn-outlined, .board-ask { display: inline-flex; align-items: center; gap: .35rem; }
.canvas-shape-select { min-height: 2rem; max-width: 10rem; font-size: .875rem; padding-block: .25rem; }
.board-zoom { display: flex; gap: .1rem; margin-inline-start: auto; }
.board-viewport { flex: 1; min-height: 0; position: relative; overflow: hidden; isolation: isolate; }
.world-editor { position: absolute; pointer-events: auto; padding: .55rem; resize: none; border: 2px solid #157cdd; border-radius: .45rem; outline: none; font: 16px/1.25 system-ui; }
.object-tools, .board-status { position: absolute; inset-block-end: .65rem; background: rgb(var(--md-surface-container-lowest)); border: 1px solid rgb(var(--md-outline-variant)); border-radius: .65rem; }
.object-tools { inset-inline-start: .7rem; display: flex; align-items: center; flex-wrap: wrap; gap: .3rem; padding: .35rem; max-width: calc(100% - 1.4rem); }
.object-tools .btn-text { padding-inline: .5rem; }
.dimension-input, .color-select { background: rgb(var(--md-surface-container-low)); border: 1px solid rgb(var(--md-outline-variant)); border-radius: .35rem; padding: .2rem .25rem; font-size: .8rem; }
.dimension-input { width: 3.7rem; }
.board-status { inset-inline-end: .7rem; padding: .3rem .5rem; color: rgb(var(--md-on-surface-variant)); font-size: .75rem; pointer-events: none; }
.board-viewport:has(.object-tools) .board-status { inset-block-end: auto; inset-block-start: .5rem; }
.board-alert { position: absolute; inset-block-start: .5rem; inset-inline-start: .7rem; max-width: min(32rem, calc(100% - 1.4rem)); }
.keyboard-items > button:not(:focus) { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.keyboard-items > button:focus { position: absolute; inset-block-start: .5rem; inset-inline-start: .7rem; max-width: calc(100% - 1.4rem); padding: .4rem .6rem; border-radius: .5rem; background: rgb(var(--md-surface-container-lowest)); }
@media (max-width: 600px) {
  .board-toolbar { gap: .2rem; padding-inline: .35rem; }
  .board-toolbar .btn-outlined { min-height: 2rem; padding-inline: .5rem; font-size: .8rem; }
  .canvas-shape-select { order: 1; width: 8.7rem; }
  .board-zoom { order: 2; }
  .board-status { inset-block-end: auto; inset-block-start: .35rem; }
}
</style>
