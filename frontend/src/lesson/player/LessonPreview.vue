<script setup lang="ts">
import { computed } from 'vue'
import { learnerLesson, lessonAnswer, lessonQuestion, scoreResponse, type ItemResponse, type LessonDocument, type LessonNarration } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import { authorPosition } from './authorPosition'
import LessonBoard from './LessonBoard.vue'
import { useLessonPlayback } from './useLessonPlayback'

/**
 * A lesson as learners will take it, for its authors: the board learners get, read-only, with the lecture's start card
 * and its pages played over the timeline, with no learner layer. The board pans and zooms; its questions can be answered,
 * checked against the draft with the same scoring the Worker grades with and nothing recorded. A written answer, which
 * only a learner's tutor judges, goes on as right.
 */
const props = defineProps<{
  lesson: LessonDocument
  /** The lecture's title and objectives, which its start card shows. */
  title: string
  objectives: string
  narration: LessonNarration | null
  clipUrl: (clip: string) => string
  mediaUrl: (media: string) => string
  /** The step it opens at, with every question before it answered; none opens the start card. */
  start?: number
}>()
const i18n = useI18nStore()
const { boardWide } = useLayoutBreakpoints()
const shown = computed(() => learnerLesson(props.lesson))
async function check(id: string, response: ItemResponse) {
  const { item } = lessonQuestion(props.lesson, id)!
  return lessonAnswer(item, response, { correct: scoreResponse(item, response) !== false })
}
const playback = useLessonPlayback(shown, {
  audio: step => props.narration?.[step.id]?.clips.map(props.clipUrl), narration: () => props.narration, check, start: props.start ? authorPosition(props.lesson, props.start) : null,
})
</script>

<template>
  <LessonBoard :label="i18n.t('lessonPreview')" :document="shown" :playback="playback" :media-url="mediaUrl" :title="title" :objectives="objectives" :column="!boardWide" />
</template>
