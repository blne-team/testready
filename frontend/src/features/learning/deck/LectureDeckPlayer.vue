<script setup lang="ts">
import type { LectureSlide } from '@testready/shared'
import type { useSlideDecks } from '../canvas/slide-decks'
import SlidePlayerFrame from '../canvas/SlidePlayerFrame.vue'
import LectureSlidePage from './LectureSlidePage.vue'
import type { SlideMedia } from './slideContext'

defineProps<{
  title: string; slide: LectureSlide; index: number; total: number
  media: SlideMedia; acquire: ReturnType<typeof useSlideDecks>; beat?: number
  notes: number; canAnnotate?: boolean; showAsk?: boolean; canAsk?: boolean; blockNext?: boolean
}>()
const full = defineModel<boolean>('full', { required: true })
const emit = defineEmits<{ page: [index: number]; note: []; reveal: []; ask: []; playMedia: [] }>()
</script>

<template>
  <SlidePlayerFrame v-model:full="full" :title="title" :page="index + 1" :pages="total" :notes="notes"
    :can-annotate="canAnnotate" :show-ask="showAsk" :can-ask="canAsk" :block-next="blockNext"
    @page="emit('page', $event - 1)" @note="emit('note')" @reveal="emit('reveal')" @ask="emit('ask')">
    <template #default="{ full: expanded }">
      <LectureSlidePage :key="slide.id" :slide="slide" :number="index + 1" :total="total" :media="media" :acquire="acquire" :beat="beat"
        :reader="expanded" class="max-h-full" @play-media="emit('playMedia')">
        <template #quiz><slot name="quiz" /></template>
      </LectureSlidePage>
    </template>
    <template #controls><slot name="controls" /></template>
    <template #captions><slot name="captions" /></template>
  </SlidePlayerFrame>
</template>
