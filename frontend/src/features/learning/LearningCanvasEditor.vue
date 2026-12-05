<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import {
  Hand, ImagePlus, LocateFixed, Maximize, Minus, MousePointer2, Pencil, PenLine, Plus, Shapes, StickyNote, Trash2,
} from '@lucide/vue'
import { canvasColors, canvasLimits, canvasSizes, newId, type CanvasItem, type CanvasKind, type CanvasProposal, type CanvasShape, type LearningMaterial, type TutorCanvasAction } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { imageFileToJpeg } from '@/ui/image'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Separator } from '@/ui/components/separator'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/ui/components/tooltip'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import { useLearningCanvas, type BoardRecording, type CanvasConnection } from './useLearningCanvas'
import { stepPlacement } from './canvas/stepPlacement'
import { pageAt } from './canvas/playerLocation'
import LearningCanvasStage from './canvas/LearningCanvasStage.vue'
import LectureStepReader from './LectureStepReader.vue'
import { readerDiagram } from './reader-diagram'
import BoardButton from './canvas/BoardButton.vue'
import { useSlideDecks, type SlideLocation } from './canvas/slide-decks'
import { lectureSteps } from '@testready/shared'
import { notesAt } from './canvas/notesAt'
import { boardMedia, canvasPalette, defaultItemColors, describedKinds, documentLayout, itemSizes, zoomFactor } from './canvas/canvas-map'

/**
 * A board the learner and the tutor work on together: reading cards, notes, shapes and drawings, saved as the learner
 * works. Selected items go to the tutor as context, and the tutor's notes and drawings can be kept on the board.
 */
const props = defineProps<{
  /** The tutor's drawing to preview on the board until the learner keeps or undoes it. */
  preview?: CanvasProposal
  recording?: BoardRecording
  slideSources?: readonly LearningMaterial[]
  materialTitle?: (id: string, revision: number) => string | undefined
  canAskAboutSlides?: boolean
  slideAskBusy?: boolean
  authoring?: boolean
  presentation?: { frame: CanvasItem; items: CanvasItem[]; visible: CanvasItem[] }
  readingPresentation?: boolean
  readingStep?: { frame: CanvasItem; items: CanvasItem[] }
  learnerBoard?: boolean
  currentStep?: string
  quizId?: string
  quizStates?: ReadonlyMap<string, boolean | null>
  readonly?: boolean
  canvasKey: string; connection: CanvasConnection; externalNotice?: MessageKey
  /** Whether the board shows reading cards, and the name of the control that brings them into view. */
  documents?: boolean; documentsLabel?: MessageKey
}>()
const emit = defineEmits<{ quiz: [id: string]; pickQuiz: []; pickSlides: []; openBoard: []; mediaInteract: []; askSlide: [slide: SlideLocation] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const { saved, items, adoptSaved, updateSaved, saving, dirty, error, conflict, refresh, flush, replace, resolveConflict, changeTutorOutput, removeTutorItems } =
  useLearningCanvas(props.canvasKey, session.account!.id, props.connection)
const board = ref<InstanceType<typeof LearningCanvasStage>>()
const root = ref<HTMLElement>()
type Tool = 'select' | 'pan' | 'pen'
const mode = ref<Tool>('select')
const spacePan = ref(false)
const tool = computed<Tool>(() => spacePan.value ? 'pan' : mode.value)
const selected = ref<string[]>([])
type NoteAnchor = NonNullable<CanvasItem['anchor']>
const slidePages = ref(new Map<string, number>())
const acquireDeck = useSlideDecks()
const canvasItems = computed(() => new Map(visibleItems.value.map(item => [item.id, item])))
const notesByPlayer = computed(() => {
  const notes = new Map<string, CanvasItem[]>()
  for (const item of visibleItems.value) {
    if (!item.anchor) continue
    const linked = notes.get(item.anchor.item) ?? []
    linked.push(item)
    notes.set(item.anchor.item, linked)
  }
  return notes
})
const tutorItems = computed(() => new Map(saved.value.tutorItems?.map(entry => [entry.item.id, entry])))
const baseItems = computed(() => saved.value.base ?? [])
const baseIds = computed(() => new Set(baseItems.value.map(item => item.id)))
const lockedIds = computed(() => new Set(baseItems.value.filter(item => !tutorItems.value.has(item.id)).map(item => item.id)))
const visibleItems = computed(() => [
  ...baseItems.value.map(item => tutorItems.value.get(item.id)?.item ?? item),
  ...items.value.filter(item => !tutorItems.value.has(item.id)),
  ...[...tutorItems.value.values()].map(entry => entry.item).filter(item => !baseIds.value.has(item.id)),
])
const previewItems = computed(() => new Map([...props.preview?.updates ?? [], ...props.preview?.shapes ?? []].map(item => [item.id, item])))
const stageItems = computed(() => {
  if (props.presentation) {
    const shown = new Set(props.presentation.visible.map(item => item.id))
    const notes = items.value.filter(item => item.anchor && shown.has(item.anchor.item))
    return [props.presentation.frame, ...props.presentation.visible, ...notes]
  }
  const ids = new Set(visibleItems.value.map(item => item.id))
  return [
    ...visibleItems.value.map(item => previewItems.value.get(item.id) ?? item),
    ...[...previewItems.value.values()].filter(item => !ids.has(item.id)),
  ]
})
watch(previewItems, (items, previous) => {
  if (!props.presentation && items.size && !previous.size) void nextTick(() => board.value?.revealItems([...items.values()]))
})
const steps = computed(() => lectureSteps(props.authoring ? items.value : baseItems.value))
const openingFrame = computed(() => (steps.value.find(step => step.frame.id === props.currentStep) ?? steps.value[0])?.frame)
const outsideSteps = computed(() => {
  if (!props.authoring) return undefined
  const inside = new Set(steps.value.flatMap(step => step.items.map(item => item.id)))
  return new Set(items.value.filter(item => item.kind !== 'step' && !inside.has(item.id)).map(item => item.id))
})
const reader = computed(() => props.presentation ? (props.readingPresentation ? props.presentation : undefined) : props.readingStep)
const quizContext = computed(() => {
  const items = (props.presentation ?? reader.value)?.items
  if (!props.quizId || !items) return undefined
  const index = items.findIndex(item => item.id === props.quizId)
  if (index < 0) return undefined
  const diagram = new Set(readerDiagram(items).map(item => item.id))
  const earlier = items.slice(0, index).reverse().filter(item => !diagram.has(item.id))
  return earlier.find(item => item.kind === 'rectangle' && item.text) ??
    earlier.find(item => (item.kind === 'text' || item.kind === 'note') && item.text)
})
const emptyMessage = computed(() => {
  if (stageItems.value.length || props.documents) return undefined
  if (props.authoring) return 'lectureAddStepHint'
  if (props.learnerBoard) return 'canvasEmptyBoard'
  return undefined
})
const selectedTutorItem = computed(() => selected.value.length === 1 ? tutorItems.value.get(selected.value[0]!) : undefined)
const edit = computed(() => selected.value.length === 1 ? visibleItems.value.find(item => item.id === selected.value[0]) : undefined)
const removable = computed(() => selected.value.some(id => !lockedIds.value.has(id)))
const editing = ref<string>()
const managedText = ref('')
const editor = ref<HTMLTextAreaElement>()
const ready = computed(() => !conflict.value && !props.readonly)
const status = computed<MessageKey>(() => saving.value ? 'savedSaving' : dirty.value ? 'canvasPending' : 'canvasSaved')
const itemLabels: Record<CanvasKind, MessageKey> = {
  note: 'canvasNote', text: 'canvasText', rectangle: 'canvasRectangle', ellipse: 'canvasEllipse',
  arrow: 'canvasArrow', line: 'canvasLine', stroke: 'canvasPen', image: 'canvasImage', clip: 'canvasClip', slides: 'canvasSlides', step: 'lectureStep', quiz: 'lectureQuiz',
}
const { busy: uploading, message: uploadError, run: upload } = useRequestTask()
const picker = ref<HTMLInputElement>()
/** Images and clips show media; their text describes them to the tutor and is not edited on the board. */
const editable = (item: CanvasItem) => item.kind !== 'step' && item.kind !== 'quiz' && item.kind !== 'slides' && !item.points && !item.media && !lockedIds.value.has(item.id)
const tools = [
  { key: 'select', label: 'canvasSelect', icon: MousePointer2 },
  { key: 'pan', label: 'canvasPan', icon: Hand },
  { key: 'pen', label: 'canvasPen', icon: PenLine },
] as const
const keyboardNudge = { normal: 4, large: 20 }
const shapes = ['text', 'rectangle', 'ellipse', 'line', 'arrow'] as const
// The open text editor sits over its item in world coordinates.
const editorLeft = computed(() => `${edit.value?.x ?? 0}px`)
const editorTop = computed(() => `${edit.value?.y ?? 0}px`)
const editorWidth = computed(() => `${edit.value?.width ?? 0}px`)
const editorHeight = computed(() => `${edit.value?.height ?? 0}px`)
const editorFill = computed(() => edit.value ? canvasPalette[edit.value.color].fill : 'transparent')
const editorInk = computed(() => edit.value ? canvasPalette[edit.value.color].stroke : 'inherit')

watch(visibleItems, value => {
  selected.value = selected.value.filter(id => canvasItems.value.has(id))
  for (const id of slidePages.value.keys()) if (!canvasItems.value.has(id)) slidePages.value.delete(id)
  if (editing.value && !value.some(item => item.id === editing.value)) editing.value = undefined
})
watch(mode, () => { editing.value = undefined })
watch([() => props.presentation?.frame.id, reader], () => finishEditing())

/** Holding the space bar pans, as in other whiteboards, unless the learner is typing. */
function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}
/** Delete and Backspace remove the selection, unless the learner is typing or working outside the board. */
function deleteKey(event: KeyboardEvent) {
  if (props.presentation || (event.key !== 'Delete' && event.key !== 'Backspace') || typing(event.target) || editing.value || !removable.value) return
  if (event.target !== document.body && !(event.target instanceof Node && root.value?.contains(event.target))) return
  event.preventDefault()
  void removeSelection()
}
function spaceDown(event: KeyboardEvent) {
  if (!props.presentation && event.code === 'Space' && !event.repeat && !typing(event.target) && !(event.target instanceof HTMLButtonElement)) {
    spacePan.value = true
    event.preventDefault()
  }
}
function spaceUp(event: KeyboardEvent) {
  if (event.code === 'Space') spacePan.value = false
}
onMounted(() => {
  window.addEventListener('keydown', spaceDown)
  window.addEventListener('keydown', deleteKey)
  window.addEventListener('keyup', spaceUp)
})
onUnmounted(() => {
  window.removeEventListener('keydown', spaceDown)
  window.removeEventListener('keydown', deleteKey)
  window.removeEventListener('keyup', spaceUp)
})

/** Selects the given items in order, up to the limit, and tells the learner when some did not fit. */
function select(ids: string[]) {
  finishEditing()
  if (ids.length > canvasLimits.selected) toast(i18n.t('canvasSelectionLimit', { n: canvasLimits.selected }))
  selected.value = ids.slice(0, canvasLimits.selected)
}

function clearSelection() {
  select([])
}

/** Selects one item, or with `multiple` adds it to or takes it out of the selection. */
function selectItem(id: string, multiple: boolean) {
  select(!multiple ? [id] : selected.value.includes(id) ? selected.value.filter(item => item !== id) : [...selected.value, id])
}

function activate(id: string, multiple: boolean) {
  selectItem(id, multiple)
  if (!props.authoring && !multiple && props.quizStates?.has(id)) emit('quiz', id)
}

function selectBox(ids: string[], multiple: boolean) {
  select(multiple ? [...new Set([...selected.value, ...ids])] : ids)
}

async function editItem(id: string, focus = false) {
  const item = visibleItems.value.find(item => item.id === id)
  if (!item || !editable(item) || !ready.value) return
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
  if (lockedIds.value.has(id) || props.readonly || (props.presentation && !canvasItems.value.get(id)?.anchor)) return
  const managed = tutorItems.value.get(id)
  if (managed) void changeTutorOutput(managed.outputId, managed.action, { item: { ...managed.item, ...changes } })
  else replace(items.value.map(item => item.id === id ? { ...item, ...changes } : item))
}

const position = (value: number) => Math.max(-canvasLimits.coordinate, Math.min(value, canvasLimits.coordinate))
function move(id: string, x: number, y: number) {
  const stage = props.authoring && lectureSteps(items.value).find(step => step.frame.id === id)
  if (!stage) {
    update(id, { x: position(x), y: position(y) })
    return
  }
  const moved = new Set([id, ...stage.items.map(item => item.id)])
  const dx = position(x) - stage.frame.x
  const dy = position(y) - stage.frame.y
  replace(items.value.map(item => moved.has(item.id) ? { ...item, x: position(item.x + dx), y: position(item.y + dy) } : item))
}

const newFrame = { width: canvasSizes.quiz.width + canvasSizes.step.padding * 2, height: canvasSizes.quiz.height * 2 + canvasSizes.step.title }
const activeFrame = computed(() => steps.value.find(step => selected.value.includes(step.frame.id))
  ?? steps.value.find(step => step.items.some(item => item.id === selected.value[0])))
const defaultOrigin = { x: documentLayout.margin, y: documentLayout.margin }

function besidePlayer(player: CanvasItem, size: { width: number; height: number }) {
  const gap = canvasLimits.layoutGap
  const x = position(player.x + player.width + gap)
  const nextTo = [...visibleItems.value, ...previewItems.value.values()].filter(item => item.kind !== 'step' &&
    item.x < x + size.width + gap && item.x + item.width + gap > x)
  let y = player.y
  for (const item of nextTo.sort((a, b) => a.y - b.y)) {
    if (item.y + item.height + gap > y && item.y < y + size.height + gap) y = item.y + item.height + gap
  }
  return { x, y: position(y) }
}

function authoringStep() {
  if (activeFrame.value) return activeFrame.value
  const visible = board.value?.stepInView(steps.value.map(step => step.frame))
  return steps.value.find(step => step.frame.id === visible?.id) ?? steps.value.at(-1)
}

function add(kind: CanvasKind, text = '', fields: Partial<CanvasShape> = {}) {
  if (!ready.value || (props.presentation && !fields.anchor) || (!props.authoring && (kind === 'step' || kind === 'quiz'))) return false
  const baseSize = kind === 'step' ? newFrame : kind === 'quiz' ? canvasSizes.quiz
    : kind === 'slides' ? canvasSizes.slides : kind === 'note' ? itemSizes.note : itemSizes.shape
  const size = { width: fields.width ?? baseSize.width, height: fields.height ?? baseSize.height }
  const frame = props.authoring && kind !== 'step' && kind !== 'stroke' ? authoringStep() : undefined
  const placement = frame ? stepPlacement(size, frame, items.value, (size, step) => board.value?.freeSpot(size, step)) : undefined
  if (frame && !placement) {
    toast.error(i18n.t('lectureStepFull'))
    return false
  }
  const player = fields.anchor && canvasItems.value.get(fields.anchor.item)
  const origin = kind === 'step' && items.value.length
    ? { x: 0, y: position(Math.max(...items.value.map(item => item.y + item.height)) + canvasLimits.layoutGap) }
    : player ? besidePlayer(player, size) : placement?.origin ?? board.value?.freeSpot(size, undefined, kind === 'slides') ?? defaultOrigin
  const points = kind === 'line' || kind === 'arrow' ? [0, 0, itemSizes.segment, 0] : undefined
  const item: CanvasItem = {
    ...origin, kind, ...size,
    color: defaultItemColors[kind] ?? defaultItemColors.shape, text,
    ...(points && { points }), ...fields, id: newId(),
  }
  if (!replace([...(placement?.existing ?? items.value), item])) return false
  if (kind !== 'stroke') {
    mode.value = 'select'
    selectItem(item.id, false)
    if (placement || kind === 'step' || kind === 'quiz' || kind === 'slides') void nextTick(() => board.value?.revealItems([item]))
    if (fields.anchor) {
      emit('mediaInteract')
      void nextTick(() => board.value?.revealItems([item]))
    }
    if (!text && (kind === 'note' || kind === 'text')) void editItem(item.id)
  }
  return true
}

function showSlides({ materialId, revision, page }: SlideLocation, title: string) {
  return add('slides', title.slice(0, canvasLimits.text), { document: { materialId, revision }, page })
}

function anchorTo(item?: CanvasItem): NoteAnchor | undefined {
  if (item?.kind === 'slides') return { item: item.id, page: pageAt(slidePages.value, item) }
  if (item?.kind === 'clip' && props.recording && props.recording.id === item.media) {
    return { item: item.id, timeMs: board.value?.clipMoment(item.id) ?? item.startMs ?? 0 }
  }
}

async function addReaderNote(anchor: NoteAnchor) {
  emit('openBoard')
  await nextTick()
  addNote(anchor)
}

function addNote(anchor?: NoteAnchor) {
  if (!props.authoring) anchor ??= anchorTo(edit.value)
  return add('note', '', anchor ? { anchor } : undefined)
}

function canJumpToAnchor(anchor: NoteAnchor) {
  const player = stageItems.value.find(item => item.id === anchor.item)
  return anchor.page !== undefined ? player?.kind === 'slides' && !!player.document
    : player?.kind === 'clip' && !!props.recording && player.media === props.recording.id && anchor.timeMs !== undefined
}

function jumpToAnchor(anchor: NoteAnchor) {
  const item = canvasItems.value.get(anchor.item)
  if (!item || !canJumpToAnchor(anchor)) return
  emit('mediaInteract')
  mode.value = 'select'
  select([item.id])
  board.value?.center(item)
  if (anchor.page !== undefined) slidePages.value.set(item.id, anchor.page)
  if (anchor.timeMs !== undefined) board.value?.seekClip(item.id, anchor.timeMs)
}

function revealNotes(anchor: NoteAnchor) {
  const notes = notesAt(notesByPlayer.value.get(anchor.item) ?? [], anchor)
  if (!notes.length) return
  emit('mediaInteract')
  select(notes.map(note => note.id))
  board.value?.center(notes[0]!)
  board.value?.revealItems(notes)
}

function slideTitle(item: CanvasItem) {
  const document = item.document
  if (!document) return i18n.t('canvasSlides')
  return props.materialTitle?.(document.materialId, document.revision)
    ?? props.slideSources?.find(source => source.materialId === document.materialId && source.revision === document.revision)?.title
    ?? i18n.t('canvasSlides')
}

function canAskSlide(item: CanvasItem) {
  return !!props.canAskAboutSlides && !!props.slideSources?.some(source => source.document && source.page === pageAt(slidePages.value, item) &&
    source.materialId === item.document?.materialId && source.revision === item.document.revision)
}

function askSlide(item: CanvasItem) {
  if (!item.document || props.slideAskBusy || !canAskSlide(item)) return
  select([item.id])
  emit('askSlide', { ...item.document, page: pageAt(slidePages.value, item) })
}

function clearSelectionForQuiz() {
  if (edit.value?.kind === 'quiz') select(activeFrame.value ? [activeFrame.value.frame.id] : [])
  emit('pickQuiz')
}

/** Adds the chosen picture where the learner is looking, scaled down for upload and fitted within the default image size. */
async function addImage(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !ready.value || !props.connection.uploadImage) return
  const uploadImage = props.connection.uploadImage
  await upload(async signal => {
    const image = await imageFileToJpeg(file, boardMedia.imageSide)
    signal.throwIfAborted()
    const media = newId()
    await uploadImage(media, image.blob, signal)
    const scale = Math.min(1, itemSizes.image.width / image.width, itemSizes.image.height / image.height)
    const size = {
      width: Math.max(canvasLimits.minSize, Math.round(image.width * scale)), height: Math.max(canvasLimits.minSize, Math.round(image.height * scale)),
    }
    add('image', '', { ...size, color: 'ink', media })
  }, undefined, 'canvasImageError')
  if (uploadError.value) toast.error(i18n.t(uploadError.value))
}

function nudge(item: CanvasItem, event: KeyboardEvent) {
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
  if (!delta || !ready.value || tutorItems.value.has(item.id) || lockedIds.value.has(item.id)) return
  event.preventDefault()
  const step = event.shiftKey ? keyboardNudge.large : keyboardNudge.normal
  move(item.id, item.x + delta[0]! * step, item.y + delta[1]! * step)
  const updated = items.value.find(candidate => candidate.id === item.id)
  if (updated) board.value?.center(updated)
}

/** Removes the selected items: the learner's own from the board, and kept tutor items in one request. */
async function removeSelection() {
  const chosen = new Set(selected.value)
  if (!chosen.size || !ready.value || saving.value) return
  const kept = [...chosen].filter(id => tutorItems.value.has(id))
  const removed = new Set(items.value.filter(item => chosen.has(item.id)).map(item => item.id))
  if (removed.size && !replace(items.value.filter(item => !removed.has(item.id)).map(item =>
    item.anchor && removed.has(item.anchor.item) ? { ...item, anchor: undefined } : item,
  ))) return
  if (kept.length && !await removeTutorItems(kept)) return
  clearSelection()
}

async function keepTutorOutput(output: string, action: TutorCanvasAction) {
  const position = board.value?.freeSpot(canvasSizes.note) ?? { x: documentLayout.margin, y: documentLayout.margin }
  if (!await changeTutorOutput(output, action, action === 'note' ? position : { keep: true })) return false
  const added = saved.value.tutorItems?.filter(entry => entry.outputId === output && entry.action === action).map(entry => entry.item)
  if (added?.length) board.value?.revealItems(added)
  return true
}

function selectedItems() {
  const byId = new Map(visibleItems.value.map(item => [item.id, item]))
  return selected.value.flatMap(id => byId.has(id) ? [byId.get(id)!] : [])
}

/**
 * Saves the board and returns what goes to the tutor with a question: the selected items' ids (possibly none), and a
 * picture of the learner's own drawn shapes among them, which item text alone does not convey. Items the tutor drew or
 * the learner changed from the tutor's go by id only: the Worker resolves them against what their sources still allow.
 * Null when the board could not be saved.
 */
async function tutorSelection(attachImage: boolean): Promise<{ ids: string[]; image?: string } | null> {
  finishEditing()
  const chosen = selectedItems()
  if (!await flush()) return null
  const shownIds = props.presentation && new Set(stageItems.value.map(item => item.id))
  const drawn = chosen.filter(item => (!shownIds || shownIds.has(item.id)) && !describedKinds.includes(item.kind) && !tutorItems.value.has(item.id))
  const image = attachImage && drawn.length ? board.value?.snapshot(drawn.map(item => item.id)) : undefined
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

const discardTutorDrawing = (output: string) => changeTutorOutput(output, 'drawing', null)

function pauseClips() {
  root.value?.querySelectorAll<HTMLMediaElement>('.board-clip audio, .board-clip video').forEach(player => player.pause())
}

function zoomPresentation(factor: number) {
  if (props.presentation && !reader.value) board.value?.zoomBy(factor)
}

defineExpose({ ready, error, showSlides, pauseClips, zoomPresentation, flush, adoptSaved, updateSaved, finishEditing, discardTutorDrawing, selectedItems, tutorSelection, keepTutorOutput, focusReading, select, baseItems, items, edit, add, update })
</script>

<template>
  <TooltipProvider :delay-duration="300">
    <article ref="root" class="flex min-h-0 min-w-0 flex-1 flex-col">
      <slot v-if="presentation || reader" name="presentation" />
      <div v-else class="flex shrink-0 flex-wrap items-center gap-1 border-b bg-background px-2 py-1" role="toolbar" :aria-label="i18n.t('canvasTools')">
        <ToggleGroup type="single" size="sm" :model-value="mode" @update:model-value="value => { if (value) mode = value as Tool }">
          <Tooltip v-for="entry in tools" :key="entry.key">
            <TooltipTrigger as-child>
              <ToggleGroupItem :value="entry.key" :aria-label="i18n.t(entry.label)" :disabled="entry.key === 'pen' && !ready"
                class="pointer-coarse:h-11 pointer-coarse:min-w-11">
                <component :is="entry.icon" aria-hidden="true" />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>{{ i18n.t(entry.label) }}</TooltipContent>
          </Tooltip>
        </ToggleGroup>
        <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-5" />
        <BoardButton :label="i18n.t('canvasAddNote')" :disabled="!ready" @click="addNote()"><StickyNote aria-hidden="true" /></BoardButton>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger as-child>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('canvasAddShape')" :disabled="!ready"><Shapes aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{{ i18n.t('canvasAddShape') }}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="start">
            <DropdownMenuItem v-for="kind in shapes" :key="kind" @select="add(kind)">{{ i18n.t(itemLabels[kind]) }}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <BoardButton v-if="connection.uploadImage && !readonly" :label="i18n.t('canvasAddImage')" :disabled="!ready || uploading" @click="picker?.click()"><ImagePlus aria-hidden="true" /></BoardButton>
        <input ref="picker" type="file" accept="image/*" hidden @change="addImage" />
        <div v-if="authoring" class="flex flex-wrap items-center gap-1 border-s ps-2" role="group" :aria-label="i18n.t('lectureAddContent')">
          <Button variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="!ready" @click="add('step', i18n.t('lectureStep'))">{{ i18n.t('lectureAddStep') }}</Button>
          <Button variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="!ready" @click="clearSelectionForQuiz">{{ i18n.t('lectureAddQuiz') }}</Button>
          <Button variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="!ready" @click="emit('pickSlides')">{{ i18n.t('lectureAddSlides') }}</Button>
        </div>
        <slot name="materials" />
        <div class="ms-auto flex items-center gap-1">
          <span class="px-1 text-xs text-muted-foreground sm:hidden" aria-live="polite">{{ i18n.t(status) }}</span>
          <Button v-if="documents" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="focusReading">
            <LocateFixed aria-hidden="true" />{{ i18n.t(documentsLabel ?? 'canvasOpenLecture') }}
          </Button>
          <BoardButton :label="i18n.t('canvasZoomOut')" class="max-sm:hidden" @click="board?.zoomBy(zoomFactor.out)"><Minus aria-hidden="true" /></BoardButton>
          <BoardButton :label="i18n.t('canvasZoomIn')" class="max-sm:hidden" @click="board?.zoomBy(zoomFactor.in)"><Plus aria-hidden="true" /></BoardButton>
          <BoardButton :label="i18n.t('canvasFit')" @click="board?.fit()"><Maximize aria-hidden="true" /></BoardButton>
          <slot name="actions" />
        </div>
        <p v-if="outsideSteps?.size" class="basis-full px-1 text-xs text-muted-foreground" role="status">
          {{ i18n.t('lectureOutsideStepHint') }}
        </p>
      </div>

      <div v-if="conflict || error || externalNotice" class="shrink-0 bg-background px-2 py-1">
        <WorkspaceNotice v-if="conflict" :text="i18n.t('canvasConflict')" tone="error">
          <Button variant="outline" size="sm" @click="resolveConflict(true)">{{ i18n.t('canvasKeepMine') }}</Button>
          <Button variant="outline" size="sm" @click="resolveConflict(false)">{{ i18n.t('canvasUseSaved') }}</Button>
        </WorkspaceNotice>
        <WorkspaceNotice v-else :text="i18n.t((error || externalNotice)!)" tone="error">
          <Button v-if="error === 'canvasSaveError' || error === 'canvasLoadError'" variant="outline" size="sm" @click="error === 'canvasSaveError' ? flush() : refresh()">{{ i18n.t('savedRetry') }}</Button>
        </WorkspaceNotice>
      </div>
      <LectureStepReader v-if="reader" :key="reader.frame.id" :items="reader.items" :quiz-id="quizId" :quiz-states="quizStates"
        :visible="presentation?.visible" :quiz-context="quizContext?.id"
        :document-url="connection.documentUrl" :image-url="connection.imageUrl" :recording="recording" :slide-pages="slidePages"
        :notes-by-player="notesByPlayer" :slide-title="slideTitle" :acquire-deck="acquireDeck"
        :can-annotate="ready" :can-ask-slide="canAskSlide" :slide-ask-busy="slideAskBusy"
        @quiz="emit('quiz', $event)" @slide-page="(id, page) => slidePages.set(id, page)" @ask-slide="askSlide"
        @note="addReaderNote" @media-interact="emit('mediaInteract')">
        <template #quiz><slot name="quiz" /></template>
      </LectureStepReader>
      <div v-else class="flex min-h-0 flex-1 flex-col sm:flex-row">
        <div class="relative isolate min-h-0 min-w-0 flex-1 overflow-hidden">
          <LearningCanvasStage ref="board" :presentation-frame="presentation?.frame" :presentation-focus="presentation ? quizContext : undefined"
            :opening-frame="openingFrame" :reading-zoom="readingPresentation || learnerBoard" :outside-steps="outsideSteps" :quiz-states="quizStates"
            :label="i18n.t(authoring ? 'lectureCanvas' : 'canvasBoard')" :items="stageItems" :preview-ids="previewItems" :locked-ids="lockedIds" :image-url="connection.imageUrl" :document-url="connection.documentUrl" :recording="recording" :tool="presentation ? 'select' : tool" :readonly="readonly || !!presentation" :selected="selected" :editing="editing" :documents="documents && !presentation"
            :empty-message="emptyMessage"
            :slide-pages="slidePages" :notes-by-player="notesByPlayer" :slide-title="slideTitle" :acquire-deck="acquireDeck" :can-annotate="!authoring && ready" :slide-ask-busy="slideAskBusy"
            :can-ask-slides="canAskSlide" :can-jump-to-anchor="canJumpToAnchor" @slide-page="(id, page) => slidePages.set(id, page)"
            @add-note="addNote" @reveal-notes="revealNotes" @jump-to-anchor="jumpToAnchor" @ask-slide="askSlide"
            @select="activate" @media-interact="emit('mediaInteract')" @select-box="selectBox" @edit="editItem" @clear="clearSelection" @move="move" @stroke="add('stroke', '', $event)">
            <template v-if="documents" #documents><slot name="documents" /></template>
            <template #editor>
              <textarea v-if="edit && editing === edit.id" :key="edit.id" ref="editor" :value="selectedTutorItem ? managedText : edit.text"
                class="board-editor pointer-events-auto absolute resize-none rounded-md border-2 border-ring p-2 font-sans text-base leading-tight outline-none"
                dir="auto" :aria-label="i18n.t('canvasLabel')" :maxlength="canvasLimits.text"
                @input="changeText(edit, $event)" @blur="finishEditing" @wheel.stop @keydown.esc.prevent="editing = undefined" />
            </template>
          </LearningCanvasStage>

          <!-- The lecture editor shows the selected item's lecture fields here. -->
          <slot v-if="ready && edit" name="properties" :item="edit" :update="(fields: Partial<CanvasShape>) => update(edit!.id, fields)" />
          <Badge variant="outline" class="pointer-events-none absolute end-2 z-10 bg-background/90 text-muted-foreground max-sm:hidden" v-if="!presentation"
            :class="selected.length ? 'top-2' : 'bottom-2'" aria-live="polite">{{ i18n.t(status) }}</Badge>

          <div>
            <Button v-for="item in stageItems" :key="item.id" variant="secondary" size="sm"
              class="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-30" :aria-pressed="selected.includes(item.id)"
              @click="board?.center(item); activate(item.id, $event.shiftKey)" @keydown="nudge(item, $event)">
              {{ item.text.trim().slice(0, 55) || i18n.t(itemLabels[item.kind]) }}
            </Button>
          </div>
        </div>
        <div v-if="quizId" class="max-h-[45%] shrink-0 overflow-auto border-t bg-background sm:max-h-none sm:w-[min(42%,25rem)] sm:border-s sm:border-t-0">
          <slot name="quiz" />
        </div>
      </div>
      <div v-if="selected.length && !presentation && !reader" class="flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-2 py-1"
        role="group" :aria-label="i18n.t('canvasItemsSelected', { n: selected.length })">
        <BoardButton v-if="!readonly && edit && editable(edit)" :label="i18n.t('canvasLabel')" @click="editItem(edit.id, true)"><Pencil aria-hidden="true" /></BoardButton>
        <template v-if="!readonly && edit && !lockedIds.has(edit.id)">
          <NativeSelect class="h-8 py-1 pointer-coarse:h-11" :aria-label="i18n.t('canvasColor')" :model-value="edit.color"
            @update:model-value="color => update(edit!.id, { color: color as CanvasItem['color'] })">
            <NativeSelectOption v-for="color in canvasColors" :key="color" :value="color">{{ i18n.t(`canvasColor_${color}`) }}</NativeSelectOption>
          </NativeSelect>
        </template>
        <span v-if="selectedTutorItem" class="px-1 text-xs text-muted-foreground">{{ i18n.t('canvasTutorSaved') }}</span>
        <BoardButton v-if="removable" :label="i18n.t('canvasDelete')" :disabled="!ready || saving" @click="removeSelection"><Trash2 aria-hidden="true" /></BoardButton>
        <slot v-if="edit?.kind !== 'slides'" name="selection" />
      </div>

      <div v-if="presentation" class="shrink-0 bg-background empty:hidden [&:not(:empty)]:border-t"><slot name="captions" /></div>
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
