<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { pagedView, type MaterialView } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { originalViews } from './originalViews'
import { usePagedDocuments } from './paged-documents'
import { usePager } from './usePagedDocument'

/**
 * A material's original on its own page, as its view draws it (`originalViews`): a paged one with its pager at `page`,
 * from 1, a recording in its player, which `play` starts at a moment. A view that draws nothing leaves the sections to speak for it.
 */
const props = defineProps<{ src: string; view: MaterialView }>()
const page = defineModel<number>('page', { required: true })
const i18n = useI18nStore()
const acquire = usePagedDocuments()
const drawn = computed(() => originalViews[props.view])
const pages = ref(0)
const go = (next: number) => { page.value = next }
const { turn, keydown } = usePager(pages, () => page.value, go)
const position = computed(() => i18n.t(drawn.value.position, { n: page.value, total: pages.value }))
const original = useTemplateRef<{ play?: (start: number) => void }>('original')
defineExpose({ play: (start: number) => original.value?.play?.(start) })
</script>

<template>
  <section v-if="pagedView(view)" class="grid overflow-hidden rounded-md border bg-muted" :aria-label="position" tabindex="0" @keydown="keydown">
    <component :is="drawn.component" class="aspect-16/10" :src="src" :view="view" :page="page" :label="position" :acquire="acquire" @pages="pages = $event" @page="go" />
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
  <component :is="drawn.component" v-else-if="drawn.component" ref="original" class="rounded-md" :src="src" :view="view" :page="page" :label="position" :acquire="acquire" />
</template>
