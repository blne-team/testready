<script setup lang="ts">
import { Info } from '@lucide/vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import SlidePart from '../SlidePart.vue'
import SlideMath from '../SlideMath.vue'
import type { Layout } from '../slideContext'

defineProps<{ slide: Layout<'formula'> }>()
</script>

<template>
  <div class="slide-stack">
    <SlidePart part="formula" class="slide-equation"><SlideMath :tex="slide.tex" /></SlidePart>
    <dl class="slide-legend" :class="{ 'slide-two-columns': slide.legend.length > 2 }">
      <SlidePart v-for="(entry, index) in slide.legend" :key="index" :part="`legend:${index}`" class="slide-definition">
        <dt><MarkdownText inline :text="entry.symbol" /></dt><dd><MarkdownText inline :text="entry.meaning" /></dd>
      </SlidePart>
    </dl>
    <SlidePart v-if="slide.note" part="note" as="p" class="slide-note slide-icon-row">
      <Info aria-hidden="true" /><MarkdownText inline :text="slide.note" />
    </SlidePart>
  </div>
</template>
