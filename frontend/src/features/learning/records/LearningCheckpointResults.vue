<script setup lang="ts">
import { computed } from 'vue'
import { learningLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { useLearningAccess, useLearningOverview } from '../learningContext'
import { recordsRoute } from '../routes'

const props = defineProps<{ recent?: boolean }>()
const overview = useLearningOverview()
const { canReadPractice } = useLearningAccess()
const i18n = useI18nStore()
const attempts = computed(() => props.recent
  ? overview.value.attempts.filter(attempt => attempt.status === 'completed').slice(0, learningLimits.recentCheckpoints) : overview.value.attempts)
const lectureNames = computed(() => new Map(overview.value.lectures.map(lecture => [lecture.id, lecture.title])))
</script>

<template>
  <section class="grid gap-3">
    <div v-if="recent" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 class="text-lg font-semibold">{{ i18n.t('learningRecentCheckpoints') }}</h2>
      <Button variant="outline" size="sm" class="pointer-coarse:h-11" as-child>
        <RouterLink :to="recordsRoute(overview.id)">{{ i18n.t('learningRecords') }}</RouterLink>
      </Button>
    </div>
    <h2 v-else class="text-lg font-semibold">{{ i18n.t('learningCheckpointResults') }}</h2>
    <p v-if="!attempts.length" class="text-sm text-muted-foreground">{{ i18n.t('learningNoCheckpoints') }}</p>
    <ul v-else class="divide-y rounded-lg border">
      <li v-for="attempt in attempts" :key="attempt.id" class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div class="min-w-0">
          <p v-if="lectureNames.has(attempt.lectureId)" class="font-medium wrap-anywhere" v-bind="i18n.content">{{ lectureNames.get(attempt.lectureId) }}</p>
          <p class="text-sm text-muted-foreground">
            {{ attempt.status === 'completed' ? i18n.t('savedScore', { correct: attempt.correct, total: attempt.questionCount }) : i18n.t('learningAnswered', { done: attempt.answered, total: attempt.questionCount }) }}
          </p>
          <time class="text-sm text-muted-foreground" :datetime="new Date(attempt.updatedAt).toISOString()">
            {{ i18n.t(attempt.status === 'completed' ? 'learningCheckpointCompletedDate' : 'learningCheckpointUpdatedDate', {
              date: i18n.d(attempt.updatedAt, 'dateTime'),
            }) }}
          </time>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button v-if="canReadPractice" variant="outline" size="sm" class="pointer-coarse:h-11" as-child>
            <RouterLink :to="{ name: 'my-practice', params: { id: attempt.id } }">{{ i18n.t(attempt.status === 'completed' ? 'learningReviewAttempt' : 'lectureResumeCheckpoint') }}</RouterLink>
          </Button>
        </div>
      </li>
    </ul>
  </section>
</template>
