<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronLeft, ChevronRight, Maximize, Minimize } from '@lucide/vue'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogTitle } from '@/ui/components/dialog'
import BoardPlayerActions from './BoardPlayerActions.vue'

/** The chrome a slides player shares: frame, pager, full screen and the note and ask actions. `position` names the pager's unit. */
const props = withDefaults(defineProps<{
  title: string; page: number; pages: number; notes: number
  canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean; blockNext?: boolean
  position?: 'canvasSlidePosition' | 'deckSlidePosition'
}>(), { position: 'deckSlidePosition' })
const full = defineModel<boolean>('full', { required: true })
const emit = defineEmits<{ page: [page: number]; note: []; reveal: []; ask: [] }>()
const i18n = useI18nStore()
const target = ref<HTMLElement>()
const expand = ref<InstanceType<typeof Button>>()
const positionText = computed(() => i18n.t(props.position, { n: props.page, total: props.pages }))

function navigate(delta: number) {
  const page = props.page + delta
  if (page >= 1 && page <= props.pages && !(delta > 0 && props.blockNext)) emit('page', page)
}

function keydown(event: KeyboardEvent) {
  const element = event.target
  if (element instanceof Element && element.closest('input, textarea, select, video, audio, [contenteditable]')) return
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  navigate((event.key === 'ArrowLeft' ? -1 : 1) * (localeDirection(i18n.locale) === 'rtl' ? -1 : 1))
}
</script>

<template>
  <div class="size-full">
    <Dialog v-model:open="full">
      <DialogContent class="inset-0 flex h-dvh max-w-none translate-none flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
        :show-close-button="false" aria-describedby="" @close-auto-focus.prevent="expand?.$el.focus({ preventScroll: true })">
        <DialogTitle class="sr-only">{{ title }}</DialogTitle>
        <div ref="target" class="min-h-0 flex-1" />
      </DialogContent>
    </Dialog>
    <Teleport :to="target ?? 'body'" :disabled="!target">
      <section class="flex size-full min-h-0 flex-col overflow-hidden bg-background text-foreground" :aria-label="title"
        :dir="localeDirection(i18n.locale)" @keydown="keydown">
        <div class="grid min-h-0 min-w-0 flex-1 place-items-center overflow-auto bg-muted">
          <slot :full="full" />
        </div>
        <slot name="captions" />
        <div class="slide-controls flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-t p-1 sm:px-2">
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('canvasPreviousSlide')" :disabled="page <= 1 || !pages" @click="navigate(-1)">
              <ChevronLeft class="rtl:rotate-180" aria-hidden="true" />
            </Button>
            <span class="whitespace-nowrap text-sm text-muted-foreground tabular-nums" aria-live="polite">{{ pages ? positionText : '' }}</span>
            <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('canvasNextSlide')" :disabled="page >= pages || blockNext" @click="navigate(1)">
              <ChevronRight class="rtl:rotate-180" aria-hidden="true" />
            </Button>
          </div>
          <slot name="controls" />
          <div class="flex items-center gap-1">
            <BoardPlayerActions :notes="notes" :can-annotate="canAnnotate" :show-ask="showAsk" :can-ask="canAsk"
              @note="full = false; emit('note')" @reveal="full = false; emit('reveal')" @ask="full = false; emit('ask')" />
            <Button ref="expand" variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t(full ? 'canvasExitFullScreen' : 'canvasFullScreen')" @click="full = !full">
              <Minimize v-if="full" aria-hidden="true" /><Maximize v-else aria-hidden="true" />
            </Button>
          </div>
        </div>
      </section>
    </Teleport>
  </div>
</template>

<style scoped>
.slide-controls { zoom: var(--board-slide-controls-zoom, 1); }
</style>
