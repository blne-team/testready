<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { AttemptSlot } from '@testready/shared'
import { questionImageUrl } from '@/app/attempts'
import { useI18nStore } from '@/i18n/store'
import { Checkbox } from '@/ui/components/checkbox'
import QuestionCard from '@/ui/question/QuestionCard.vue'

/** The questions of a finished attempt with their verdicts, all of them or those that went wrong. */
const props = defineProps<{ entries: AttemptSlot[]; more: boolean }>()
const i18n = useI18nStore()
const filterId = useId()
const missedOnly = ref(false)
const questions = computed(() => props.entries.filter(entry => !missedOnly.value || entry.state === 'unavailable' || entry.feedback?.correct === false))
</script>

<template>
  <section class="grid gap-4">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-xl font-semibold">{{ i18n.t('savedReviewQuestions') }}</h2>
      <label :for="filterId" class="flex min-h-11 items-center gap-2 text-sm">
        <Checkbox :id="filterId" v-model="missedOnly" />{{ i18n.t('examMissedOnly') }}
      </label>
    </header>
    <p v-if="missedOnly && !more && !questions.length" class="text-sm text-muted-foreground">{{ i18n.t('examNoMissed') }}</p>
    <template v-for="entry in questions" :key="entry.position">
      <QuestionCard v-if="entry.state === 'available'" exam
        :question="entry.question" :question-number="entry.position + 1" :response="entry.response" :verdict="entry.feedback"
        :image-src="entry.question.image && questionImageUrl(entry.question.image.id)" />
      <p v-else role="status" class="text-sm text-muted-foreground">
        {{ i18n.n(entry.position + 1) }}. {{ i18n.t('attemptQuestionUnavailable') }}
      </p>
    </template>
  </section>
</template>
