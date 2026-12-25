<script setup lang="ts">
import { computed } from 'vue'
import { refDebounced } from '@vueuse/core'
import type { BoardObjectOf } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { useActiveLesson } from '../player/useLessonPlayback'
import { quantityText } from './quantity'

/** How long a value stays before a screen reader says it, so that moving a control is not a stream of numbers. */
const settledMs = 700

/** A number the page works out, under its name. It follows the narration and what the learner moves. */
const props = defineProps<{ item: BoardObjectOf<'readout', 'page'> }>()
const i18n = useI18nStore()
const { frame, exploring } = useActiveLesson()
const value = computed(() => quantityText(i18n, frame.value.quantities()[props.item.id] ?? Number.NaN, props.item))
const settled = refDebounced(value, settledMs)
</script>

<template>
  <div class="flex flex-wrap items-baseline gap-x-[0.6em]">
    <span class="text-board-muted">{{ item.text }}</span>
    <span class="text-[1.9em] leading-tight font-semibold tabular-nums" dir="auto">{{ value }}</span>
    <span class="sr-only" role="status">{{ exploring ? `${item.text}: ${settled}` : '' }}</span>
  </div>
</template>
