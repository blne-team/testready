<script setup lang="ts">
import type { LearningOverview, LectureAttempt } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

defineProps<{ lecture: LearningOverview['lectures'][number]; checkpoint?: LectureAttempt }>()
const i18n = useI18nStore()
</script>

<template>
  <span v-if="lecture.quizzes || checkpoint" class="block whitespace-normal text-xs leading-4 tabular-nums text-muted-foreground">
    <span v-if="lecture.quizzes" class="inline-block">{{ i18n.t('learningSyllabusQuizScore', { correct: lecture.quizzesCorrect, total: lecture.quizzes }) }}</span>
    <span v-if="lecture.quizzes && checkpoint" aria-hidden="true"> · </span>
    <span v-if="checkpoint" class="inline-block">{{ i18n.t('learningSyllabusCheckpointScore', { correct: checkpoint.correct, total: checkpoint.questionCount }) }}</span>
  </span>
</template>
