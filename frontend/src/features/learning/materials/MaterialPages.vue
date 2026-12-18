<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { PagedView } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import DocumentPageSurface from './DocumentPageSurface.vue'
import { usePagedDocuments } from './paged-documents'
import { usePagedDocument, usePager } from './usePagedDocument'

/**
 * A paged original on a material's page, one page or slide at a time with its pager: a PDF's pages or a presentation's
 * slides as `usePagedDocuments` draws them. `page` is the page shown, from 1.
 */
const props = defineProps<{ src: string; view: PagedView }>()
const page = defineModel<number>('page', { required: true })
const i18n = useI18nStore()
const go = (next: number) => { page.value = next }
const { pages, drawn, failed, retry } = usePagedDocument(usePagedDocuments(), () => ({ url: props.src, view: props.view }), () => page.value, go)
const { turn, keydown } = usePager(pages, () => page.value, go)
const position = computed(() => i18n.t(props.view === 'slides' ? 'boardSlidePosition' : 'boardPagePosition', { n: page.value, total: pages.value }))
</script>

<template>
  <section class="grid overflow-hidden rounded-md border bg-muted" :aria-label="position" tabindex="0" @keydown="keydown">
    <div class="grid aspect-16/10 min-h-0 place-items-center">
      <div v-if="failed" class="flex flex-wrap items-center justify-center gap-2 p-4 text-center text-sm" role="status">
        {{ i18n.t('boardDocumentUnavailable') }}
        <Button size="sm" variant="outline" @click="retry">{{ i18n.t('commonRetry') }}</Button>
      </div>
      <DocumentPageSurface v-else-if="drawn" :page="drawn" :label="position" />
      <Spinner v-else role="status" :aria-label="i18n.t('commonLoading')" />
    </div>
    <div class="flex items-center justify-center gap-1 border-t bg-background p-1">
      <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('boardPreviousPage')" :disabled="page <= 1 || !pages" @click="turn(-1)">
        <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />
      </Button>
      <span class="whitespace-nowrap text-sm text-muted-foreground tabular-nums" aria-live="polite">{{ pages ? position : '' }}</span>
      <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('boardNextPage')" :disabled="page >= pages" @click="turn(1)">
        <ChevronRight class="rtl:rotate-180" aria-hidden="true" />
      </Button>
    </div>
  </section>
</template>
