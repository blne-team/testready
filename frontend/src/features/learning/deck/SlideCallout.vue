<script setup lang="ts">
import { BookOpenCheck, Lightbulb, TriangleAlert } from '@lucide/vue'
import type { LectureSlide } from '@testready/shared'
import MarkdownText from '@/ui/MarkdownText.vue'
import { useI18nStore } from '@/i18n/store'
import SlidePart from './SlidePart.vue'
import { calloutLabels } from './slideContext'

defineProps<{ callout: NonNullable<Extract<LectureSlide, { layout: 'concept' }>['callout']> }>()
const i18n = useI18nStore()
const icons = { rule: BookOpenCheck, mistake: TriangleAlert, tip: Lightbulb }
</script>

<template>
  <SlidePart part="callout" as="aside" class="slide-callout" :class="`slide-callout-${callout.tone}`">
    <span class="slide-callout-icon"><component :is="icons[callout.tone]" aria-hidden="true" /></span>
    <div>
      <p class="slide-eyebrow">{{ i18n.t(calloutLabels[callout.tone]) }}</p>
      <p><MarkdownText inline :text="callout.text" /></p>
    </div>
  </SlidePart>
</template>
