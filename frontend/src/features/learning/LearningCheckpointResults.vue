<script setup lang="ts">
import { computed } from 'vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import MistakeBoardButton from './MistakeBoardButton.vue'
import { useLearningAccess, useLearningOverview } from './learningContext'

const props = defineProps<{ recent?: boolean }>()
const overview = useLearningOverview()
const { canReadPractice, canUseBoards } = useLearningAccess()
const i18n = useI18nStore()
const recentCheckpointCount = 3
const attempts = computed(() => props.recent ? overview.value.attempts.filter(attempt => attempt.status === 'completed').slice(0, recentCheckpointCount) : overview.value.attempts)
const lectureNames = computed(() => new Map(overview.value.lectures.map(lecture => [lecture.id, lecture.title])))
const date = computed(() => new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'medium' }))
</script>

<template>
  <section class="grid gap-3">
    <h2 v-if="recent" class="text-lg font-semibold">{{ i18n.t('learningRecentCheckpoints') }}</h2>
    <p v-if="!attempts.length" class="text-sm text-muted-foreground">{{ i18n.t('learningNoCheckpoints') }}</p>
    <ul v-else class="divide-y rounded-lg border">
      <li v-for="attempt in attempts" :key="attempt.id" class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div class="min-w-0">
          <p v-if="lectureNames.has(attempt.lectureId)" class="font-medium wrap-anywhere" v-bind="i18n.content">{{ lectureNames.get(attempt.lectureId) }}</p>
          <p class="text-sm text-muted-foreground">
            {{ attempt.status === 'completed' ? i18n.t('savedScore', { correct: attempt.correct, total: attempt.questionCount }) : i18n.t('learningAnswered', { done: attempt.answered, total: attempt.questionCount }) }}
          </p>
          <time class="text-sm text-muted-foreground" :datetime="new Date(attempt.updatedAt).toISOString()">{{ date.format(attempt.updatedAt) }}</time>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button v-if="canReadPractice" variant="outline" size="sm" as-child>
            <RouterLink :to="{ name: 'my-practice', params: { id: attempt.id } }">{{ i18n.t(attempt.status === 'completed' ? 'learningReviewAttempt' : 'lectureResumeCheckpoint') }}</RouterLink>
          </Button>
          <MistakeBoardButton v-if="canUseBoards && canReadPractice && attempt.status === 'completed' && attempt.answered > attempt.correct && lectureNames.has(attempt.lectureId)"
            :learning-id="overview.id" :attempt="attempt" :lecture-title="lectureNames.get(attempt.lectureId)!" />
        </div>
      </li>
    </ul>
  </section>
</template>
