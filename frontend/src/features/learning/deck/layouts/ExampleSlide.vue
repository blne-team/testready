<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck } from '@lucide/vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import { useI18nStore } from '@/i18n/store'
import SlidePart from '../SlidePart.vue'
import SlideVisual from '../SlideVisual.vue'
import { slideShares, visualBelow, type Layout } from '../slideContext'

const props = defineProps<{ slide: Layout<'example'> }>()
/** Short steps leave the visual the larger share of the slide. */
const wideVisual = computed(() => props.slide.steps.join('').length <= slideShares.shortText)
const i18n = useI18nStore()
</script>

<template>
  <div class="slide-stack slide-example" :class="{ 'slide-fill': slide.visual }">
    <SlidePart part="problem" class="slide-problem">
      <p class="slide-eyebrow">{{ i18n.t('deckProblem') }}</p>
      <p><MarkdownText inline :text="slide.problem" /></p>
    </SlidePart>
    <div class="slide-split" :class="!slide.visual ? 'slide-split-single' : visualBelow(slide.visual) ? 'slide-split-below' : { 'slide-split-wide': wideVisual }">
      <ol class="slide-steps" :class="{ 'slide-two-columns': !slide.visual && slide.steps.length > 3 }">
        <SlidePart v-for="(text, index) in slide.steps" :key="index" :part="`step:${index}`" as="li">
          <span class="slide-step-number" aria-hidden="true">{{ index + 1 }}</span><MarkdownText inline :text="text" />
        </SlidePart>
      </ol>
      <SlidePart v-if="slide.visual" part="visual" class="slide-art">
        <SlideVisual :visual="slide.visual" :title="slide.title" />
      </SlidePart>
    </div>
    <SlidePart part="check" class="slide-check slide-icon-row">
      <CircleCheck aria-hidden="true" />
      <p><strong>{{ i18n.t('deckCheck') }}</strong> <MarkdownText inline :text="slide.check" /></p>
    </SlidePart>
  </div>
</template>
