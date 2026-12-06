<script setup lang="ts">
import MarkdownText from '@/ui/MarkdownText.vue'
import SlidePart from '../SlidePart.vue'
import type { Layout } from '../slideContext'

defineProps<{ slide: Layout<'compare'> }>()
</script>

<template>
  <div class="slide-compare">
    <SlidePart v-for="(column, index) in slide.columns" :key="index" :part="`column:${index}`" as="section" class="slide-column">
      <h3><MarkdownText inline :text="column.heading" /></h3>
      <ul class="slide-points">
        <li v-for="(text, item) in column.points" :key="item"><MarkdownText inline :text="text" /></li>
      </ul>
    </SlidePart>
  </div>
</template>
