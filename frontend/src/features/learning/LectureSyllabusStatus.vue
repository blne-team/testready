<script setup lang="ts">
import type { LectureAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

/** A lecture's latest checkpoint score in a syllabus list. */
defineProps<{ checkpoint?: LectureAttempt }>()
const i18n = useI18nStore()
</script>

<template>
  <span v-if="checkpoint" class="block whitespace-normal text-xs leading-4 tabular-nums text-muted-foreground">
    {{ i18n.t('learningSyllabusCheckpointScore', { correct: checkpoint.correct, total: checkpoint.questionCount }) }}
  </span>
</template>
