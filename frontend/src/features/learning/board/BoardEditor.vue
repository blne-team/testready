<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { toast } from 'vue-sonner'
import { boardObjectLimits, boardObjectText, newId, taughtPageSpots, type BoardProposal, type DocumentPageRef, type LearningMaterial } from '@testready/shared'
import { samePlace } from '@/app/place'
import { useHostedSession } from '@/app/session'
import { prepareStoredImage } from '@/app/storedImages'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import type { BoardCamera } from './useBoardCamera'
import BoardStage from './BoardStage.vue'
import BoardToolbar from './BoardToolbar.vue'
import BoardViewerLayer from './BoardViewerLayer.vue'
import { itemSizes, zoomFactor, type BoardArea, type BoardTool, type BoardViewers, type DocumentItem } from './board-map'
import { itemLabel } from './itemLabels'
import type { useBoardMaterials } from './board-materials'
import type { usePagedDocuments } from '../materials/paged-documents'
import { useBoardItems, type WordedItem } from './useBoardItems'
import { useBoardShortcuts } from './useBoardShortcuts'
import { useLearnerBoard, type BoardConnection } from './useLearnerBoard'

/**
 * A learner's board, which the learner and the tutor work on together: notes, shapes, drawings, images and document
 * viewers, saved as the learner works (`useLearnerBoard`), with the tools to make them (`BoardToolbar`) and undo and
 * redo. The tutor's notes and drawings the learner keeps become items of the board, which they move, edit and erase like
 * their own. On a lecture, the lesson's pages (`frames`, drawn by the `frames` slot) lie under the learner's items. The
 * page around the board shows the selection (`selected`) and what can be done with it.
 */
const props = defineProps<{
  boardKey: string
  connection: BoardConnection
  /** The tutor's drawing to preview on the board until the learner keeps or undoes it. */
  preview?: BoardProposal
  /** The sections the board's learning or lecture cites, which the tutor may teach from. */
  citedSections?: readonly LearningMaterial[]
  canAskAboutPages?: boolean
  pageAskBusy?: boolean
  readonly?: boolean
  /** A notice from the page around the board, in the interface language. */
  externalNotice?: string
  /** A lesson's pages reached so far, in world units. */
  frames?: readonly BoardArea[]
  /** How far up from the board's bottom edge the page's own controls float over it, in pixels (see the stage). */
  coveredBottom?: number
  /** The page's paged originals (PDFs, presentations) and the materials its viewers show, so each opens once per page. */
  acquireDocument: ReturnType<typeof usePagedDocuments>
  materials: ReturnType<typeof useBoardMaterials>
}>()
const selected = defineModel<string[]>('selected', { required: true })
const emit = defineEmits<{ askPage: [page: DocumentPageRef] }>()
defineSlots<{ conversation?: (props: { camera: BoardCamera; left: number }) => unknown; frames?: () => unknown; overlay?: () => unknown; tools?: () => unknown }>()
const i18n = useI18nStore()
const session = useHostedSession()
const learner = useLearnerBoard(props.boardKey, session.account!.id, props.connection)
const { saving, dirty, error, failed, tutorError, conflict } = learner
const stage = useTemplateRef<InstanceType<typeof BoardStage>>('stage')
const root = useTemplateRef<HTMLElement>('root')
const textEditor = ref<HTMLTextAreaElement>()
const mode = ref<BoardTool>('select')
const board = useBoardItems({
  learner, stage, selected, mode, readonly: () => !!props.readonly, preview: () => props.preview,
  materials: props.materials, citedSections: () => props.citedSections, canAskAboutPages: () => !!props.canAskAboutPages, pageAskBusy: () => !!props.pageAskBusy,
})
const { history, ready, editing, stageItems, previewItems } = board
const { spacePan } = useBoardShortcuts({
  root, editing: () => !!editing.value, hasSelection: () => board.selectedItems.value.length > 0,
  removeSelection: board.removeSelection, undo: board.undo, redo: board.redo,
})
const tool = computed<BoardTool>(() => spacePan.value ? 'pan' : mode.value)
const emptyMessage = computed<TextKey | undefined>(() => stageItems.value.length || props.frames ? undefined : 'boardEmptyHint')
const status = computed<TextKey>(() => saving.value ? 'savedSaving' : dirty.value ? 'boardPending' : 'boardSaved')
/** The item whose words the learner is editing. */
const worded = computed(() => {
  const item = editing.value ? stageItems.value.find(entry => entry.id === editing.value) : undefined
  return item && (item.kind === 'note' || item.kind === 'text' || item.kind === 'label') ? item as WordedItem : undefined
})
// The open text editor covers its item in world coordinates.
const editorBox = computed(() => {
  const box = worded.value?.box
  return { left: `${box?.x ?? 0}px`, top: `${box?.y ?? 0}px`, width: `${box?.width ?? 0}px`, height: `${box?.height ?? 0}px` }
})
watch(worded, item => { if (item) void nextTick(() => textEditor.value?.focus({ preventScroll: true })) })
const { busy: uploading, message: uploadError, run: upload } = useRequestTask()

/** Adds the chosen picture where the learner is looking, prepared for storing (`prepareStoredImage`) and fitted within the default image size. */
async function addImage(file: File) {
  if (!ready.value) return
  const uploadImage = props.connection.uploadImage
  await upload(async signal => {
    const image = await prepareStoredImage(file)
    signal.throwIfAborted()
    const media = newId()
    await uploadImage(media, image.blob, signal)
    const scale = Math.min(1, itemSizes.image.width / image.width, itemSizes.image.height / image.height)
    const fit = (side: number) => Math.max(boardObjectLimits.minSize, Math.round(side * scale))
    board.add({ kind: 'image', media }, { width: fit(image.width), height: fit(image.height) })
  }, 'boardImageError')
  if (uploadError.value) toast.error(i18n.t(uploadError.value))
}

function askPage(item: DocumentItem) {
  const page = board.pageToAsk(item)
  if (page) emit('askPage', page)
}

const viewers = computed<BoardViewers>(() => ({
  viewerPages: board.viewerPages.value, materials: props.materials, acquireDocument: props.acquireDocument, notesByViewer: board.notesByViewer.value, canAnnotate: ready.value,
  pageAskBusy: props.pageAskBusy, canAskPage: board.canAskPage, canJumpToAnchor: board.canJumpToAnchor,
}))

defineExpose({
  ready, items: learner.items, selectedItems: board.selectedItems, showDocument: board.showDocument, flush: learner.flush, finishEditing: board.finishEditing,
  discardProposal: learner.discardProposal, undoPreview: (explicit?: boolean) => stage.value?.undoPreview(explicit),
  tutorSelection: board.tutorSelection, keepProposal: learner.keepProposal,
  editing, editItem: board.editItem, changeColor: board.changeColor, removeSelection: board.removeSelection,
  /** Whether the learner may change their items now. */
  editable: computed(() => ready.value && !saving.value),
  showBox: (box: BoardArea, animate?: boolean) => stage.value?.showBox(box, animate),
  /** The part of the board in view, in board units, once the board is laid out. */
  view: () => stage.value?.visibleWorld(),
  pageSpots: (view: BoardArea) => taughtPageSpots(learner.items.value, selected.value, view, props.frames?.at(-1)),
})
</script>

<template>
  <article ref="root" class="flex min-h-0 min-w-0 flex-1 flex-col">
    <!-- Leaving the board saves it first, and asks whether to leave anyway when it cannot be saved; opening or closing one
      of the place's conversations keeps the board. -->
    <DiscardChangesGuard :dirty="learner.dirty.value || learner.saving.value" :save="learner.flush" :same-view="samePlace" />
    <BoardToolbar v-model:mode="mode" :ready="ready" :readonly="readonly" :can-undo="history.canUndo.value" :can-redo="history.canRedo.value"
      :uploading="uploading" :status="status" @undo="board.undo" @redo="board.redo" @add="board.addTool" @image="addImage"
      @zoom="direction => stage?.zoomBy(zoomFactor[direction])" @fit="stage?.fit()">
      <template v-if="$slots.tools" #tools><slot name="tools" /></template>
    </BoardToolbar>
    <div v-if="conflict || error || tutorError || externalNotice" class="shrink-0 bg-background px-2 py-1">
      <WorkspaceNotice v-if="conflict" :text="i18n.t('boardConflict')" tone="error">
        <Button variant="outline" size="sm" @click="learner.resolveConflict(true)">{{ i18n.t('boardKeepMine') }}</Button>
        <Button variant="outline" size="sm" @click="learner.resolveConflict(false)">{{ i18n.t('boardUseSaved') }}</Button>
      </WorkspaceNotice>
      <WorkspaceNotice v-else :text="externalNotice && !error && !tutorError ? externalNotice : i18n.t((error || tutorError)!)" tone="error">
        <Button v-if="error && failed" variant="outline" size="sm"
          @click="failed === 'save' ? learner.flush() : learner.refresh()">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
    </div>
    <div class="relative isolate min-h-0 min-w-0 flex-1 overflow-hidden">
      <BoardStage ref="stage" :label="i18n.t('board')" :items="stageItems" :preview-ids="previewItems" :media-url="connection.imageUrl"
        :tool="tool" :readonly="readonly" :selected="selected" :editing="editing" :empty-message="emptyMessage"
        :frames="frames" :covered-bottom="coveredBottom"
        @select="board.selectItem" @select-box="board.selectBox" @edit="board.editItem"
        @clear="board.clearSelection" @move="board.move" @resize="board.resize" @stroke="board.addStroke" @erase="board.erase">
        <template #viewers="area">
          <BoardViewerLayer v-if="viewers" v-bind="area" :items="stageItems" :preview-ids="previewItems" :viewers="viewers" :editing="editing"
            @viewer-page="(id, page) => board.viewerPages.value.set(id, page)" @add-note="board.addNote" @reveal-notes="board.revealNotes" @jump-to-anchor="board.jumpToAnchor"
            @ask-page="askPage" @excerpt="board.addExcerpt" />
        </template>
        <template v-if="$slots.frames" #frames><slot name="frames" /></template>
        <template v-if="$slots.conversation" #conversation="area"><slot name="conversation" v-bind="area" /></template>
        <template #editor>
          <textarea v-if="worded" :key="worded.id" ref="textEditor" :value="worded.text" data-board-control
            class="board-editor pointer-events-auto absolute resize-none rounded-md border-2 border-ring bg-background p-2 font-sans text-base leading-tight text-foreground outline-none"
            dir="auto" :aria-label="i18n.t('boardLabel')" :maxlength="worded.kind === 'label' ? boardObjectLimits.labelChars : boardObjectLimits.textChars"
            @input="board.changeText(worded, ($event.target as HTMLTextAreaElement).value)" @blur="board.finishEditing" @wheel.stop
            @keydown.esc.prevent="editing = undefined" />
        </template>
      </BoardStage>
      <slot name="overlay" />
      <Badge variant="outline" class="pointer-events-none absolute end-2 top-2 z-10 bg-background/90 text-muted-foreground max-sm:hidden" aria-live="polite">
        {{ i18n.t(status) }}
      </Badge>
      <!-- Each item as a button, so the keyboard reaches, selects and moves them. -->
      <div>
        <Button v-for="item in stageItems" :key="item.id" variant="secondary" size="sm"
          class="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-30" :aria-pressed="selected.includes(item.id)"
          @click="stage?.center(item.box); board.selectItem(item.id, $event.shiftKey)" @keydown="board.nudge(item, $event)">
          {{ boardObjectText(item).trim().slice(0, boardObjectLimits.labelChars) || i18n.t(itemLabel(item)) }}
        </Button>
      </div>
    </div>
  </article>
</template>

<style scoped>
/* The text editor covers its item, wherever the item sits on the board. */
.board-editor { left: v-bind('editorBox.left'); top: v-bind('editorBox.top'); width: v-bind('editorBox.width'); height: v-bind('editorBox.height'); }
</style>
