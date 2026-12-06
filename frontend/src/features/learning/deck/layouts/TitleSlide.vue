<script setup lang="ts">
import { Check } from '@lucide/vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import { useI18nStore } from '@/i18n/store'
import SlidePart from '../SlidePart.vue'
import type { Layout } from '../slideContext'

defineProps<{ slide: Layout<'title'> }>()
const i18n = useI18nStore()
</script>

<template>
  <div class="slide-stack slide-title-body slide-fill">
    <SlidePart v-if="slide.subtitle" part="subtitle" :text="slide.subtitle" as="p" class="slide-subtitle" />
    <section class="slide-objectives">
      <h3 class="slide-eyebrow">{{ i18n.t('lectureObjectives') }}</h3>
      <ul :class="{ 'slide-two-columns': slide.objectives.length > 3 }">
        <SlidePart v-for="(text, index) in slide.objectives" :key="index" :part="`objective:${index}`" as="li" class="slide-icon-row">
          <Check aria-hidden="true" /><MarkdownText inline :text="text" />
        </SlidePart>
      </ul>
    </section>
  </div>
</template>
