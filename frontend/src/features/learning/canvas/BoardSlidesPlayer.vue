<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { ChevronLeft, ChevronRight, Maximize, Minimize } from '@lucide/vue'
import type { CanvasItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogTitle } from '@/ui/components/dialog'
import { Spinner } from '@/ui/components/spinner'
import BoardPlayerActions from './BoardPlayerActions.vue'
import { boardMedia } from './canvas-map'
import type { useSlideDecks } from './slide-decks'

const props = defineProps<{
  item: CanvasItem; title: string; src: string; page: number; acquire: ReturnType<typeof useSlideDecks>
  notes: number; inline?: boolean; canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean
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
const display = ref<HTMLCanvasElement>()
const failed = ref(false)
const reload = ref(0)
const full = ref(false)
const fullTarget = ref<HTMLElement>()
const expandButton = ref<InstanceType<typeof Button>>()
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

watch([image, display], ([source, target]) => {
  if (!source || !target) return
  target.width = source.width
  target.height = source.height
  target.getContext('2d')?.drawImage(source, 0, 0)
}, { flush: 'post' })

function navigate(delta: number) {
  const next = page.value + delta
  if (next >= 1 && next <= pages.value) emit('page', next)
}

function setFull(open: boolean) {
  full.value = open
  emit('expanded', open)
}
</script>

<template>
  <div class="overflow-hidden" :class="inline ? 'rounded-lg border' : 'board-slides absolute rounded-b-md'">
    <p v-if="inline" class="px-3 py-2 text-sm font-medium wrap-anywhere" v-bind="i18n.content">
      {{ i18n.t('canvasSlideCaption', { title: title, page }) }}
    </p>
    <Dialog :open="full" @update:open="setFull">
      <DialogContent class="inset-0 flex h-dvh max-w-none translate-none flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
        :show-close-button="false" aria-describedby="" @close-auto-focus.prevent="expandButton?.$el.focus({ preventScroll: true })">
        <DialogTitle class="sr-only">{{ title }}</DialogTitle>
        <div ref="fullTarget" class="min-h-0 flex-1" />
      </DialogContent>
    </Dialog>
    <Teleport :to="fullTarget ?? 'body'" :disabled="!fullTarget">
      <div class="flex size-full flex-col bg-background text-foreground" @keydown.left.stop.prevent="navigate(-1)" @keydown.right.stop.prevent="navigate(1)">
        <div class="grid min-h-0 min-w-0 flex-1 place-items-center bg-muted" :class="{ 'aspect-video': inline && !full }">
          <canvas v-if="image" ref="display" class="size-full min-h-0 min-w-0 max-w-full object-contain" role="img" :aria-label="label" />
          <div v-else-if="failed" class="flex flex-wrap items-center justify-center gap-2 p-2 text-center text-sm" role="status">
            {{ i18n.t('canvasSlidesUnavailable') }}
            <Button size="sm" variant="outline" @click="reload++">{{ i18n.t('savedRetry') }}</Button>
          </div>
          <Spinner v-else role="status" :aria-label="i18n.t('learningLoading')" />
        </div>
        <div class="slide-controls flex flex-wrap items-center justify-between gap-x-2 border-t px-1 py-1 sm:px-2">
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasPreviousSlide')" :disabled="page <= 1 || !pages" @click="navigate(-1)">
              <ChevronLeft aria-hidden="true" />
            </Button>
            <span class="whitespace-nowrap text-sm text-muted-foreground tabular-nums" aria-live="polite">
              {{ pages ? label : '' }}
            </span>
            <Button variant="ghost" size="icon-sm" :aria-label="i18n.t('canvasNextSlide')" :disabled="page >= pages" @click="navigate(1)">
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          <div class="flex items-center gap-1">
            <BoardPlayerActions :notes="notes" :can-annotate="canAnnotate && !!image" :show-ask="showAsk" :can-ask="canAsk && !!image"
              @note="setFull(false); emit('note')" @reveal="setFull(false); emit('reveal')" @ask="setFull(false); emit('ask')" />
            <Button ref="expandButton" variant="ghost" size="icon-sm" :aria-label="i18n.t(full ? 'canvasExitFullScreen' : 'canvasFullScreen')" @click="setFull(!full)">
              <Minimize v-if="full" aria-hidden="true" /><Maximize v-else aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.board-slides {
  left: v-bind(left);
  top: v-bind(top);
  width: v-bind(width);
  height: v-bind(height);
}
.slide-controls { zoom: var(--board-slide-controls-zoom, 1); }
</style>
