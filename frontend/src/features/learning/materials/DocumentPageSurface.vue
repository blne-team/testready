<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import type { DocumentPage } from './paged-documents'

/**
 * One page of a paged original, fitted to its box: a PDF page's canvas copied in, or a slide's sanitized HTML at the
 * deck's slide size, scaled as one picture so its layout stays the deck's. `label` names the page for screen readers,
 * which also read a slide's words.
 */
const props = defineProps<{ page: DocumentPage; label: string }>()
const display = ref<HTMLCanvasElement>()
const box = ref<HTMLElement>()
const { width, height } = useElementSize(box)
const scale = computed(() => props.page.kind === 'slide' ? Math.min(width.value / props.page.width, height.value / props.page.height) : 1)

watch([() => props.page, display], ([page, target]) => {
  if (page.kind !== 'canvas' || !target) return
  target.width = page.canvas.width
  target.height = page.canvas.height
  target.getContext('2d')?.drawImage(page.canvas, 0, 0)
}, { flush: 'post', immediate: true })
</script>

<template>
  <canvas v-if="page.kind === 'canvas'" ref="display" class="size-full min-h-0 min-w-0 object-contain" role="img" :aria-label="label" />
  <div v-else ref="box" class="grid size-full min-h-0 min-w-0 place-items-center overflow-hidden" role="group" :aria-label="label">
    <div class="relative overflow-hidden shadow-sm" :style="{ width: `${page.width * scale}px`, height: `${page.height * scale}px` }">
      <!-- A slide places its shapes from its top left corner, whatever the interface's direction; its HTML is sanitized
           by `presentationSlides`. -->
      <div dir="ltr" class="absolute left-0 top-0 origin-top-left" :style="{ width: `${page.width}px`, height: `${page.height}px`, transform: `scale(${scale})` }"
        v-html="page.html" />
    </div>
  </div>
</template>
