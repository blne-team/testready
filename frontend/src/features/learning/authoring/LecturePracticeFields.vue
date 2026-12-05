<script setup lang="ts">
import { learningLimits, type CatalogVersion, type LectureInput } from '@testready/shared'
import BankQuestionPicker from './BankQuestionPicker.vue'

defineProps<{ learningId: string; editions: readonly (CatalogVersion & { title: string })[]; readonly: boolean }>()
const practice = defineModel<LectureInput['practice']>({ required: true })

function toggleQuestion(question: { id: string }, checked: boolean) {
  if (!practice.value) return
  const ids = practice.value.questionIds.filter(id => id !== question.id)
  practice.value.questionIds = checked ? [...ids, question.id] : ids
}
</script>

<template>
  <BankQuestionPicker :learning-id="learningId" :editions="editions" :readonly="readonly" :edition="practice" :selected="practice?.questionIds ?? []"
    :limit="learningLimits.questions" @edition="practice = $event && { ...$event, questionIds: [] }" @toggle="toggleQuestion" />
</template>
