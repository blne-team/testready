<script setup lang="ts">
import { Check } from '@lucide/vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import SlidePart from '../SlidePart.vue'
import type { Layout } from '../slideContext'

defineProps<{ slide: Layout<'summary'> }>()
</script>

<template>
  <ul class="slide-takeaways" :class="{ 'slide-two-columns': slide.points.length > 3 }">
    <SlidePart v-for="(text, index) in slide.points" :key="index" :part="`point:${index}`" as="li" class="slide-icon-row">
      <span class="slide-check-mark"><Check aria-hidden="true" /></span><MarkdownText inline :text="text" />
    </SlidePart>
  </ul>
</template>
