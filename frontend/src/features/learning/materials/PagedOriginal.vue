<script setup lang="ts">
import { watch } from 'vue'
import type { PagedView } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import DocumentPageSurface from './DocumentPageSurface.vue'
import type { OriginalProps } from './originalProps'
import { usePagedDocument } from './usePagedDocument'

/**
 * A paged original, one page at a time: a PDF's page or a presentation's slide as `usePagedDocuments` draws it. It says
 * how many pages it has once it is open, for the pager around it, and asks for its last page when it has fewer than the one asked.
 */
const props = defineProps<OriginalProps>()
const emit = defineEmits<{ pages: [count: number]; page: [page: number] }>()
const i18n = useI18nStore()
const { pages, drawn, failed, retry } = usePagedDocument(props.acquire, () => ({ url: props.src, view: props.view as PagedView }), () => props.page,
  page => emit('page', page))
watch(pages, count => emit('pages', count), { immediate: true })
</script>

<template>
  <div class="grid min-h-0 min-w-0 place-items-center overflow-auto bg-muted">
    <div v-if="failed" class="flex flex-wrap items-center justify-center gap-2 p-2 text-center text-sm" role="status">
      {{ i18n.t('boardDocumentUnavailable') }}
      <Button size="sm" variant="outline" @click="retry">{{ i18n.t('commonRetry') }}</Button>
    </div>
    <DocumentPageSurface v-else-if="drawn" :page="drawn" :label="label" />
    <Spinner v-else role="status" :aria-label="i18n.t('commonLoading')" />
  </div>
</template>
