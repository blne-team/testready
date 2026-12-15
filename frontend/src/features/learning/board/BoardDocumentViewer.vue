<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { ChevronLeft, ChevronRight, Maximize, MessageCircleQuestion, Minimize, NotebookPen, StickyNote, TextQuote } from '@lucide/vue'
import { materialViewOf, sectionAt, type BoardBox, type DocumentRef } from '@testready/shared'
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
import PdfPageSurface from './PdfPageSurface.vue'
import { boardMedia, type Excerpt } from './board-map'
import type { useBoardMaterials } from './board-materials'
import type { usePdfDocuments } from './pdf-documents'

/**
 * A document viewer on the board, in its box: a caption band with its material's title and place, under which the item
 * is moved like any other, and the material itself with its pager, full screen, and the actions on what it shows (a note
 * linked to it, the notes already linked, an excerpt citing the section, and a question to the tutor). A PDF shows its
 * pages; audio and video play in a player from each section's moment, with the section's transcript under it; any other
 * format shows its sections' text in their format, one at a time. What it shows is drawn only while `active` (in view, or full screen);
 * the arrow keys turn pages while the viewer has focus.
 */
const props = defineProps<{
  box: BoardBox; document: DocumentRef; page: number; active: boolean
  acquire: ReturnType<typeof usePdfDocuments>; materials: ReturnType<typeof useBoardMaterials>
  /** Whether the page takes the pointer (in Select mode); otherwise the board's tool draws over it. */
  interactive: boolean
  notes: number; canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean
}>()
const emit = defineEmits<{ page: [page: number]; note: []; reveal: []; ask: []; excerpt: [excerpt: Excerpt]; expanded: [open: boolean] }>()
const i18n = useI18nStore()
const placement = computed(() => ({
  left: `${props.box.x}px`, top: `${props.box.y}px`, width: `${props.box.width}px`, height: `${props.box.height}px`,
  caption: `${boardMedia.captionHeight}px`,
}))
const full = ref(false)
const shown = computed(() => props.active || full.value)
const material = computed(() => props.materials.material(props.document))
/** How the original shows; a material without one shows its sections' text. */
const view = computed(() => material.value?.file ? materialViewOf(material.value.file.type) : 'text')
const src = computed(() => materialFileUrl(props.document))
const title = computed(() => material.value?.title ?? i18n.t('boardDocument'))
const language = computed(() => materialLanguage(material.value?.own))
const opened = shallowRef<ReturnType<typeof props.acquire>>()
const pdfPages = ref(0)
const pages = computed(() => view.value === 'pdf' ? pdfPages.value : material.value?.sections.length ?? 0)
const page = computed(() => Math.min(props.page, pages.value || props.page))
const section = computed(() => material.value ? sectionAt(material.value, page.value) : undefined)
const image = shallowRef<HTMLCanvasElement>()
const failed = ref(false)
const reload = ref(0)
const target = ref<HTMLElement>()
const expand = ref<InstanceType<typeof Button>>()
const player = useTemplateRef<HTMLMediaElement>('player')
const position = computed(() => i18n.t(view.value === 'pdf' ? 'boardPagePosition' : 'boardSectionPosition', { n: page.value, total: pages.value }))
const caption = computed(() => view.value === 'pdf' ? i18n.t('boardDocumentCaption', { title: title.value, page: page.value })
  : i18n.t('boardSectionCaption', { title: title.value, section: section.value?.locator || i18n.t('materialSectionNumber', { n: page.value }) }))
const unavailable = computed(() => material.value === null || failed.value)

watch(() => [shown.value && view.value === 'pdf' && src.value, reload.value] as const, ([pdf], _, cleanup) => {
  opened.value = undefined
  pdfPages.value = 0
  if (!pdf) return
  const acquired = props.acquire(pdf)
  opened.value = acquired
  cleanup(acquired.release)
}, { immediate: true })

watch([opened, page], async ([current, number], _, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  image.value = undefined
  failed.value = false
  if (!current) return
  try {
    const pdf = await current.pdf
    if (!active) return
    pdfPages.value = pdf.numPages
    if (number > pdf.numPages) {
      emit('page', pdf.numPages)
      return
    }
    const rendered = await current.render(number)
    if (active) image.value = rendered
  } catch {
    if (active) failed.value = true
  }
}, { immediate: true })

/** A player starts each section at its moment: when it opens, and when the learner turns to another section. */
function seek() {
  if (player.value && section.value?.start !== undefined) player.value.currentTime = section.value.start / 1000
}
watch(() => section.value?.id, seek)

watch(full, open => emit('expanded', open))

function navigate(delta: number) {
  const next = page.value + delta
  if (next >= 1 && next <= pages.value) emit('page', next)
}

function keydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  navigate((event.key === 'ArrowLeft' ? -1 : 1) * (localeDirection(i18n.locale) === 'rtl' ? -1 : 1))
}

function retry() {
  if (material.value === null) props.materials.retry(props.document)
  reload.value++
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
  if (action === 'note') emit('note')
  else if (action === 'reveal') emit('reveal')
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
  <div class="board-document pointer-events-none absolute flex flex-col overflow-hidden rounded-md border border-board-line bg-board text-board-foreground shadow-sm">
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
      <section v-if="shown" class="flex size-full min-h-0 flex-col overflow-hidden bg-background text-foreground" :aria-label="title"
        :class="interactive || full ? 'pointer-events-auto' : 'pointer-events-none'"
        :dir="localeDirection(i18n.locale)" @keydown="keydown">
        <div v-if="unavailable" class="grid min-h-0 flex-1 place-items-center bg-muted">
          <div class="flex flex-wrap items-center justify-center gap-2 p-2 text-center text-sm" role="status">
            {{ i18n.t('boardDocumentUnavailable') }}
            <Button size="sm" variant="outline" @click="retry">{{ i18n.t('commonRetry') }}</Button>
          </div>
        </div>
        <div v-else-if="!material || (view === 'pdf' && !image)" class="grid min-h-0 flex-1 place-items-center bg-muted">
          <Spinner role="status" :aria-label="i18n.t('commonLoading')" />
        </div>
        <div v-else-if="view === 'pdf'" class="grid min-h-0 min-w-0 flex-1 place-items-center overflow-auto bg-muted">
          <PdfPageSurface :image="image!" :label="position" />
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
/* The viewer sits at its item's box in world units, whatever the camera shows. */
.board-document { left: v-bind('placement.left'); top: v-bind('placement.top'); width: v-bind('placement.width'); height: v-bind('placement.height'); }
.board-document-caption { height: v-bind('placement.caption'); line-height: v-bind('placement.caption'); }
.viewer-controls { zoom: var(--board-viewer-controls-zoom, 1); }
</style>
