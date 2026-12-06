<script setup lang="ts">
import { computed } from 'vue'
import SlidePart from '../SlidePart.vue'
import SlideCallout from '../SlideCallout.vue'
import SlideVisual from '../SlideVisual.vue'
import { slideShares, visualBelow, type Layout } from '../slideContext'

const props = defineProps<{ slide: Layout<'concept'> }>()
/** Short points leave the visual the larger share of the slide. */
const wideVisual = computed(() => props.slide.points.join('').length <= slideShares.shortText)
</script>

<template>
  <div class="slide-stack" :class="{ 'slide-fill': slide.visual }">
    <div v-if="slide.visual" class="slide-split" :class="visualBelow(slide.visual) ? 'slide-split-below' : { 'slide-split-wide': wideVisual }">
      <ul class="slide-points">
        <SlidePart v-for="(text, index) in slide.points" :key="index" :part="`point:${index}`" :text="text" as="li" />
      </ul>
      <SlidePart part="visual" class="slide-art">
        <SlideVisual :visual="slide.visual" :title="slide.title" />
      </SlidePart>
    </div>
    <ul v-else class="slide-cards" :class="`slide-cards-${slide.points.length}`">
      <SlidePart v-for="(text, index) in slide.points" :key="index" :part="`point:${index}`" :text="text" as="li" class="slide-card" />
    </ul>
    <SlideCallout v-if="slide.callout" :callout="slide.callout" />
  </div>
</template>
