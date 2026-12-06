<script setup lang="ts">
import SlidePart from '../SlidePart.vue'
import SlideVisual from '../SlideVisual.vue'
import type { Layout } from '../slideContext'

defineProps<{ slide: Layout<'visual'> }>()
</script>

<template>
  <figure class="slide-figure slide-fill">
    <SlidePart part="visual" class="slide-art"><SlideVisual :visual="slide.visual" :title="slide.title" /></SlidePart>
    <SlidePart v-if="slide.caption" part="caption" as="figcaption" :text="slide.caption" />
  </figure>
</template>
