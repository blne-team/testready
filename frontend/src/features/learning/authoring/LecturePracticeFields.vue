<script setup lang="ts">
import { computed } from 'vue'
import { learningLimits, type CatalogVersion, type LectureInput, type QuizQuestionRef } from '@testready/shared'
import BankQuestionPicker from './BankQuestionPicker.vue'
import type { BankQuestions } from './useBankQuestions'

/** A lecture's practice checkpoint: a practice set and the questions it asks, apart from those `quizzes` already ask on the canvas. */
const props = defineProps<{ bank: BankQuestions; editions: readonly (CatalogVersion & { title: string })[]; quizzes: readonly QuizQuestionRef[]; readonly: boolean }>()
const practice = defineModel<LectureInput['practice']>({ required: true })
const quizzed = computed(() => props.quizzes.filter(question => question.slug === practice.value?.slug).map(question => question.id))

function toggleQuestion(question: { id: string }, checked: boolean) {
  if (!practice.value) return
  const ids = practice.value.questionIds.filter(id => id !== question.id)
  practice.value.questionIds = checked ? [...ids, question.id] : ids
}
</script>

<template>
  <BankQuestionPicker :bank="bank" :editions="editions" :readonly="readonly" :edition="practice" :selected="practice?.questionIds ?? []"
    :quizzed="quizzed" :limit="learningLimits.questions" @edition="practice = $event && { ...$event, questionIds: [] }" @toggle="toggleQuestion" />
</template>
