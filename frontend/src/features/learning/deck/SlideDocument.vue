<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { useI18nStore } from '@/i18n/store'
import { Spinner } from '@/ui/components/spinner'
import PdfPageSurface from '../canvas/PdfPageSurface.vue'
import { useSlideContext, type SlideMedia } from './slideContext'

const props = defineProps<{ location: Parameters<SlideMedia['document']>[0]; page: number }>()
const { acquire, media } = useSlideContext()
const i18n = useI18nStore()
const image = shallowRef<HTMLCanvasElement>()
const error = ref(false)
// Each source compares by value, so a new media object or location that names the same page keeps the open document.
watch([() => media().document(props.location), () => props.page], async ([url, page], _, cleanup) => {
  const pdf = acquire(url)
  let active = true
  cleanup(() => { active = false; pdf.release() })
  image.value = undefined
  error.value = false
  try {
    const rendered = await pdf.render(page)
    if (active) image.value = rendered
  } catch {
    if (active) error.value = true
  }
}, { immediate: true })
</script>

<template>
  <PdfPageSurface v-if="image" :image="image" :label="i18n.t('canvasSlideNumber', { n: page })" />
  <p v-else-if="error" role="status">{{ i18n.t('canvasSlidesUnavailable') }}</p>
  <Spinner v-else role="status" :aria-label="i18n.t('learningLoading')" />
</template>
