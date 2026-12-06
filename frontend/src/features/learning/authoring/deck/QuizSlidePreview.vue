<script setup lang="ts">
import { computed } from 'vue'
import type { QuizQuestionRef } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import type { BankQuestions } from '../useBankQuestions'

/** What a quiz slide asks, as the author previews it; learners answer the question in its place. */
const props = defineProps<{ question: QuizQuestionRef; bank: BankQuestions }>()
const i18n = useI18nStore()
const stem = computed(() => props.bank.stem(props.question))
const status = computed(() => !props.question.id ? 'lectureChooseQuestion'
  : props.bank.failed(props.question) ? 'lectureQuestionsLoadError' : 'learningLoading')
</script>

<template>
  <div>
    <p class="slide-eyebrow">{{ i18n.t('lectureAnswerThisQuestion') }}</p>
    <div v-if="stem" class="line-clamp-6" v-bind="i18n.content"><MarkdownText :text="stem" /></div>
    <p v-else class="text-muted-foreground">{{ i18n.t(status) }}</p>
  </div>
</template>
