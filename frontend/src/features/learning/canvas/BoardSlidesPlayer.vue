<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { CanvasItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import SlidePlayerFrame from './SlidePlayerFrame.vue'
import PdfPageSurface from './PdfPageSurface.vue'
import { boardMedia } from './canvas-map'
import type { useSlideDecks } from './slide-decks'

const props = defineProps<{
  item: CanvasItem; title: string; src: string; page: number; acquire: ReturnType<typeof useSlideDecks>
  notes: number; canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean
}>()
const emit = defineEmits<{ page: [page: number]; note: []; reveal: []; ask: []; expanded: [open: boolean] }>()
const i18n = useI18nStore()
const left = computed(() => `${props.item.x}px`)
const top = computed(() => `${props.item.y + boardMedia.captionHeight}px`)
const width = computed(() => `${props.item.width}px`)
const height = computed(() => `${props.item.height - boardMedia.captionHeight}px`)
const deck = shallowRef<ReturnType<typeof props.acquire>>()
const pages = ref(0)
const page = computed(() => Math.min(props.page, pages.value || props.page))
const image = shallowRef<HTMLCanvasElement>()
const failed = ref(false)
const reload = ref(0)
const full = ref(false)
const label = computed(() => i18n.t('canvasSlidePosition', { n: page.value, total: pages.value }))

watch(() => [props.src, reload.value] as const, ([src], _, cleanup) => {
  const opened = props.acquire(src)
  deck.value = opened
  pages.value = 0
  cleanup(opened.release)
}, { immediate: true })

watch([deck, page], async ([opened, number], _, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  image.value = undefined
  failed.value = false
  if (!opened) return
  try {
    const pdf = await opened.pdf
    if (!active) return
    pages.value = pdf.numPages
    if (number > pdf.numPages) {
      emit('page', pdf.numPages)
      return
    }
    const rendered = await opened.render(number)
    if (active) image.value = rendered
  } catch {
    if (active) failed.value = true
  }
}, { immediate: true })

watch(full, open => emit('expanded', open))
</script>

<template>
  <div class="board-slides absolute overflow-hidden rounded-b-md">
    <SlidePlayerFrame v-model:full="full" :title="title" :page="page" :pages="pages" :notes="notes" position="canvasSlidePosition"
      :can-annotate="canAnnotate && !!image" :show-ask="showAsk" :can-ask="canAsk && !!image"
      @page="emit('page', $event)" @note="emit('note')" @reveal="emit('reveal')" @ask="emit('ask')">
      <PdfPageSurface v-if="image" :image="image" :label="label" />
      <div v-else-if="failed" class="flex flex-wrap items-center justify-center gap-2 p-2 text-center text-sm" role="status">
        {{ i18n.t('canvasSlidesUnavailable') }}
        <Button size="sm" variant="outline" @click="reload++">{{ i18n.t('savedRetry') }}</Button>
      </div>
      <Spinner v-else role="status" :aria-label="i18n.t('learningLoading')" />
    </SlidePlayerFrame>
  </div>
</template>

<style scoped>
.board-slides {
  left: v-bind(left);
  top: v-bind(top);
  width: v-bind(width);
  height: v-bind(height);
}
</style>
