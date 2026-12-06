<script setup lang="ts">
import { computed } from 'vue'
import type { SlideVisual } from '@testready/shared'
import { Image as ImageIcon } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { domainIcons as domain } from '@/ui/domainIcons'
import { clipSource, isVideo } from '../canvas/playerLocation'
import BoardClipPlayer from '../canvas/BoardClipPlayer.vue'
import SlideDiagram from './SlideDiagram.vue'
import SlideDocument from './SlideDocument.vue'
import SlideMath from './SlideMath.vue'
import { useSlideContext } from './slideContext'

const props = defineProps<{ visual: SlideVisual; title: string }>()
const i18n = useI18nStore()
const { media, playMedia } = useSlideContext()
const clip = computed(() => {
  const recording = media().recording
  return props.visual.kind === 'clip' && recording && {
    src: clipSource(recording.url, props.visual.startMs), video: isVideo(recording.contentType), startMs: props.visual.startMs,
  }
})
</script>

<template>
  <div class="slide-visual-content">
    <SlideDiagram v-if="visual.kind === 'diagram'" :diagram="visual" />
    <SlideMath v-else-if="visual.kind === 'formula'" :tex="visual.tex" />
    <template v-else-if="visual.kind === 'image'">
      <img v-if="visual.media" :src="media().image(visual.media)" :alt="visual.alt" loading="lazy" decoding="async" />
      <ImageIcon v-else class="slide-visual-pending" aria-hidden="true" />
    </template>
    <template v-else-if="visual.kind === 'page'">
      <SlideDocument v-if="visual.materialId" :location="visual" :page="visual.page" />
      <domain.material v-else class="slide-visual-pending" aria-hidden="true" />
    </template>
    <BoardClipPlayer v-else-if="clip" inline class="slide-clip" :start-ms="clip.startMs" :src="clip.src" :video="clip.video" :label="title" @play="playMedia" />
    <p v-else role="status">{{ i18n.t('canvasClipUnavailable') }}</p>
  </div>
</template>
