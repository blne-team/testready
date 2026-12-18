<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { ChevronLeft, ChevronRight, Maximize, MessageCircleQuestion, Minimize, NotebookPen, StickyNote, TextQuote } from '@lucide/vue'
import { materialViewOf, pagedView, sectionAt, type DocumentRef } from '@testready/shared'
import { materialFileUrl } from '@/app/materials'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { materialLanguage } from '@/ui/materialLanguage'
import { Button } from '@/ui/components/button'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogTitle } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import { plainMarkdown } from '@/ui/markdown'
import MaterialText from '@/ui/MaterialText.vue'
import DocumentPageSurface from '../materials/DocumentPageSurface.vue'
import type { usePagedDocuments } from '../materials/paged-documents'
import { usePagedDocument, usePager } from '../materials/usePagedDocument'
import { boardMedia, type Excerpt } from './board-map'
import type { useBoardMaterials } from './board-materials'

/**
 * A document viewer on the board, in its box: a caption band with its material's title and place, under which the item
 * is moved like any other, and the material itself with its pager, full screen, and the actions on what it shows (a note
 * linked to it, the notes already linked, an excerpt citing the section, and a question to the tutor). A PDF shows its
 * pages and a presentation its slides (`usePagedDocuments`); audio and video play in a player from each section's moment, with the section's transcript under it; any other
 * format shows its sections' text in their format, one at a time. What it shows is drawn only while `active` (in view, or full screen);
 * the arrow keys turn pages while the viewer has focus.
 */
const props = defineProps<{
  document: DocumentRef; page: number; active: boolean
  acquire: ReturnType<typeof usePagedDocuments>; materials: ReturnType<typeof useBoardMaterials>
  notes: number; canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean
}>()
const emit = defineEmits<{ page: [page: number]; note: [page: number]; reveal: [page: number]; ask: []; excerpt: [excerpt: Excerpt] }>()
const i18n = useI18nStore()
const captionHeight = `${boardMedia.captionHeight}px`
const full = ref(false)
const shown = computed(() => props.active || full.value)
const material = computed(() => props.materials.material(props.document))
/** How the original shows; a material without one shows its sections' text. */
const view = computed(() => material.value?.file ? materialViewOf(material.value.file.type) : 'text')
const src = computed(() => materialFileUrl(props.document))
const title = computed(() => material.value?.title ?? i18n.t('boardDocument'))
const language = computed(() => materialLanguage(material.value?.own))
/** The paged original's view (a PDF's pages, a presentation's slides), when it is paged. */
const paged = computed(() => pagedView(view.value) ? view.value : undefined)
const { pages: documentPages, drawn, failed, retry: reopen } = usePagedDocument(props.acquire,
  () => shown.value && paged.value ? { url: src.value, view: paged.value } : undefined, () => props.page, next => emit('page', next))
const pages = computed(() => paged.value ? documentPages.value : material.value?.sections.length ?? 0)
const page = computed(() => Math.min(props.page, pages.value || props.page))
const section = computed(() => material.value ? sectionAt(material.value, page.value) : undefined)
const { turn: navigate, keydown } = usePager(() => pages.value, () => page.value, next => emit('page', next))
const target = ref<HTMLElement>()
const expand = ref<InstanceType<typeof Button>>()
const player = useTemplateRef<HTMLMediaElement>('player')
const position = computed(() => i18n.t(view.value === 'slides' ? 'boardSlidePosition' : paged.value ? 'boardPagePosition' : 'boardSectionPosition', { n: page.value, total: pages.value }))
const caption = computed(() => paged.value ? i18n.t(paged.value === 'slides' ? 'boardSlideCaption' : 'boardDocumentCaption', { title: title.value, page: page.value })
  : i18n.t('boardSectionCaption', { title: title.value, section: section.value?.locator || i18n.t('materialSectionNumber', { n: page.value }) }))
const unavailable = computed(() => material.value === null || failed.value)

/** A player starts each section at its moment: when it opens, and when the learner turns to another section. */
function seek() {
  if (player.value && section.value?.start !== undefined) player.value.currentTime = section.value.start / 1000
}
watch(() => section.value?.id, seek)

function retry() {
  if (material.value === null) props.materials.retry(props.document)
  reopen()
}

const sectionText = useTemplateRef<HTMLElement>('sectionText')
/**
 * The words the learner selected in the section's text as they read (plain text, whatever the section's format), kept as
 * they press the excerpt button, which may clear the selection.
 */
let selected = ''
function keepSelection() {
  const selection = window.getSelection()
  const inside = (node: Node | null) => !!node && !!sectionText.value?.contains(node)
  selected = selection && !selection.isCollapsed && inside(selection.anchorNode) && inside(selection.focusNode) ? selection.toString().trim() : ''
}

/** An action from what the viewer shows, which leaves full screen to show its result on the board. */
function act(action: 'note' | 'reveal' | 'ask' | 'excerpt') {
  full.value = false
  if (action === 'note') emit('note', page.value)
  else if (action === 'reveal') emit('reveal', page.value)
  else if (action === 'ask') emit('ask')
  else if (section.value) {
    if (!selected) keepSelection()
    // The board's text items are Markdown: a Markdown section is taken as it is, and plain text escaped to read as written.
    const markdown = !selected && section.value.format === 'markdown'
    emit('excerpt', {
      reference: { ...props.document, sectionId: section.value.id }, text: markdown ? section.value.text : plainMarkdown(selected || section.value.text),
      language: language.value.lang,
    })
    selected = ''
  }
}
</script>

<template>
  <div class="board-document pointer-events-none size-full flex flex-col overflow-hidden rounded-md border border-board-line bg-board text-board-foreground shadow-sm">
    <!-- The caption takes no pointer, so the item under it is moved and selected on the board. -->
    <p class="board-document-caption pointer-events-none shrink-0 truncate px-1.5 text-xs" v-bind="language">{{ caption }}</p>
    <Dialog v-model:open="full">
      <DialogContent class="inset-0 flex h-dvh max-w-none translate-none flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
        :show-close-button="false" aria-describedby="" @close-auto-focus.prevent="expand?.$el.focus({ preventScroll: true })">
        <DialogTitle class="sr-only">{{ title }}</DialogTitle>
        <div ref="target" class="min-h-0 flex-1" />
      </DialogContent>
    </Dialog>
    <Teleport :to="target ?? 'body'" :disabled="!target">
      <section v-if="shown" class="pointer-events-auto flex size-full min-h-0 flex-col overflow-hidden bg-background text-foreground" :aria-label="title"
        :dir="localeDirection(i18n.locale)" @keydown="keydown">
        <div v-if="unavailable" class="grid min-h-0 flex-1 place-items-center bg-muted">
          <div class="flex flex-wrap items-center justify-center gap-2 p-2 text-center text-sm" role="status">
            {{ i18n.t('boardDocumentUnavailable') }}
            <Button size="sm" variant="outline" @click="retry">{{ i18n.t('commonRetry') }}</Button>
          </div>
        </div>
        <div v-else-if="!material || (paged && !drawn)" class="grid min-h-0 flex-1 place-items-center bg-muted">
          <Spinner role="status" :aria-label="i18n.t('commonLoading')" />
        </div>
        <div v-else-if="paged" class="grid min-h-0 min-w-0 flex-1 place-items-center overflow-auto bg-muted">
          <DocumentPageSurface :page="drawn!" :label="position" />
        </div>
        <div v-else class="flex min-h-0 min-w-0 flex-1 flex-col">
          <video v-if="view === 'video'" ref="player" :src="src" controls preload="metadata" class="max-h-[60%] min-h-0 w-full shrink bg-media-backdrop" @loadedmetadata="seek" />
          <audio v-else-if="view === 'audio'" ref="player" :src="src" controls preload="metadata" class="w-full shrink-0" @loadedmetadata="seek" />
          <div class="min-h-0 flex-1 overflow-auto p-3 text-sm leading-relaxed" v-bind="language">
            <div v-if="section" ref="sectionText"><MaterialText :text="section.text" :format="section.format" /></div>
          </div>
        </div>
        <div class="viewer-controls flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-t p-1 sm:px-2">
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('boardPreviousPage')" :disabled="page <= 1 || !pages" @click="navigate(-1)">
              <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />
            </Button>
            <span class="whitespace-nowrap text-sm text-muted-foreground tabular-nums" aria-live="polite">{{ pages ? position : '' }}</span>
            <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('boardNextPage')" :disabled="page >= pages" @click="navigate(1)">
              <ChevronRight class="rtl:rotate-180" aria-hidden="true" />
            </Button>
          </div>
          <div class="flex items-center gap-1">
            <Button v-if="canAnnotate && section" variant="ghost" size="icon-sm" :aria-label="i18n.t('boardExcerpt')" :title="i18n.t('boardExcerpt')"
              @pointerdown="keepSelection" @click="act('excerpt')">
              <TextQuote aria-hidden="true" />
            </Button>
            <Button v-if="canAnnotate && material" variant="ghost" size="icon-sm" :aria-label="i18n.t('boardAddNote')" :title="i18n.t('boardAddNote')" @click="act('note')">
              <StickyNote aria-hidden="true" />
            </Button>
            <Button v-if="notes" variant="ghost" size="sm" class="gap-1 px-1.5 tabular-nums" :aria-label="i18n.t('boardRevealNotes', { n: notes })"
              :title="i18n.t('boardRevealNotes', { n: notes })" @click="act('reveal')">
              <NotebookPen aria-hidden="true" />{{ notes }}
            </Button>
            <Button v-if="showAsk" variant="ghost" size="icon-sm" :aria-label="i18n.t('boardAskPage')" :disabled="!canAsk || !material" :title="i18n.t('boardAskPage')" @click="act('ask')">
              <MessageCircleQuestion aria-hidden="true" />
            </Button>
            <Button ref="expand" variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t(full ? 'boardExitFullScreen' : 'boardFullScreen')" @click="full = !full">
              <Minimize v-if="full" aria-hidden="true" /><Maximize v-else aria-hidden="true" />
            </Button>
          </div>
        </div>
      </section>
    </Teleport>
  </div>
</template>

<style scoped>
.board-document-caption { height: v-bind(captionHeight); line-height: v-bind(captionHeight); }
.viewer-controls { zoom: var(--board-viewer-controls-zoom, 1); }
</style>
