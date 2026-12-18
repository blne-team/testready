<script setup lang="ts">
import { computed } from 'vue'
import type { BoardBox, BoardItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import BoardAnchorBadge from './BoardAnchorBadge.vue'
import BoardDocumentViewer from './BoardDocumentViewer.vue'
import BoardTaughtPage from './BoardTaughtPage.vue'
import BoardViewerHost from './BoardViewerHost.vue'
import { isObjectItem, type BoardViewers, type DocumentItem, type Excerpt, type NoteAnchor } from './board-map'
import { notesAt } from './notesAt'
import { pageAt } from './viewerPage'

/**
 * The board's document viewers and the pages the tutor taught on it, each at its item's box with its own controls, and
 * the links of the notes about the viewers' pages, which jump to the page a note is about. A viewer draws its page only
 * while it is in view or full screen; a taught page keeps its place in its steps while the board is open.
 */
const props = defineProps<{
  items: readonly BoardItem[]
  /** The tutor's proposed items, a taught page among them, which the learner has not kept yet. */
  previewIds: ReadonlyMap<string, BoardItem>
  viewers: BoardViewers
  boxOf: (item: BoardItem) => BoardBox
  onScreen: (box: BoardBox) => boolean
  /** Whether viewers and links take the pointer: in Select mode. */
  interactive: boolean
  /** The note whose words are being edited, whose link the editor covers. */
  editing?: string
  dragging?: string
}>()
const emit = defineEmits<{
  viewerPage: [id: string, page: number]
  addNote: [anchor: NoteAnchor]
  revealNotes: [anchor: NoteAnchor]
  jumpToAnchor: [anchor: NoteAnchor]
  askPage: [item: DocumentItem]
  excerpt: [viewer: DocumentItem, excerpt: Excerpt]
}>()
const i18n = useI18nStore()
const hosts = computed(() => props.items.filter(item => !isObjectItem(item)))

/**
 * The viewers and linked notes in view. The camera moves every frame of a pan or a flight, but what is in view changes
 * seldom: the same set is kept then, so nothing below is made again until it changes.
 */
const inView = computed<ReadonlySet<string>>(previous => {
  const shown = new Set(props.items.flatMap(item => (!isObjectItem(item) || item.kind === 'note' && item.anchor) && props.onScreen(props.boxOf(item)) ? [item.id] : []))
  return previous && previous.size === shown.size && [...shown].every(id => previous.has(id)) ? previous : shown
})
function documentProps(item: DocumentItem) {
  const page = pageAt(props.viewers.viewerPages, item)
  return { page, notes: notesAt(props.viewers.notesByViewer.get(item.id) ?? [], page).length }
}
const anchored = computed(() => props.items.flatMap(item => item.kind === 'note' && item.anchor && item.id !== props.editing &&
  item.id !== props.dragging && inView.value.has(item.id) ? [{ note: item, anchor: item.anchor }] : []))

function anchorLabel(anchor: NoteAnchor) {
  if (anchor.page !== undefined) return i18n.t('boardPageNumber', { n: anchor.page })
  const viewer = props.items.find(item => item.id === anchor.item)
  return (viewer?.kind === 'document' && props.viewers.materials.material(viewer.document)?.title) || i18n.t('boardDocument')
}
</script>

<template>
  <BoardViewerHost v-for="item in hosts" :key="item.id" v-slot="{ active }" :box="boxOf(item)" :visible="inView.has(item.id)" :interactive="interactive">
    <BoardDocumentViewer v-if="item.kind === 'document'" v-bind="documentProps(item)" :document="item.document"
      :active="active" :acquire="viewers.acquireDocument" :materials="viewers.materials"
      :can-annotate="viewers.canAnnotate" :show-ask="viewers.canAskPage(item)" :can-ask="!viewers.pageAskBusy"
      @page="emit('viewerPage', item.id, $event)"
      @note="emit('addNote', { item: item.id, page: $event })" @reveal="emit('revealNotes', { item: item.id, page: $event })"
      @ask="emit('askPage', item)" @excerpt="excerpt => emit('excerpt', item, excerpt)" />
    <BoardTaughtPage v-else :item="item" :active="active" :proposed="previewIds.has(item.id)" />
  </BoardViewerHost>
  <BoardAnchorBadge v-for="{ note, anchor } in anchored" :key="note.id" :note="note" :disabled="!viewers.canJumpToAnchor(anchor)"
    :label="anchorLabel(anchor)" :class="interactive ? 'pointer-events-auto' : 'pointer-events-none'" @click="emit('jumpToAnchor', anchor)" />
</template>
