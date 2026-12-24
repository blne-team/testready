<script setup lang="ts">
import { computed } from 'vue'
import type { LearningOverview } from '@testready/shared'
import { scoreOf } from '@/app/attempts'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import ContentName from '@/ui/ContentName.vue'

/** The learner's latest checkpoint attempts in a learning, newest first. */
const props = defineProps<{ overview: LearningOverview }>()
const i18n = useI18nStore()
const titles = computed(() => new Map(props.overview.lectures.map(lecture => [lecture.id, lecture.title])))
</script>

<template>
  <section class="grid gap-4" aria-labelledby="checkpoint-results">
    <h2 id="checkpoint-results" class="text-lg font-semibold">{{ i18n.t('learningCheckpointResults') }}</h2>
    <ul class="divide-y rounded-xl border">
      <li v-for="attempt in overview.attempts" :key="attempt.id" class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div class="min-w-0">
          <p class="font-medium wrap-anywhere"><ContentName>{{ titles.get(attempt.lectureId) }}</ContentName></p>
          <p class="text-sm text-muted-foreground tabular-nums">
            {{ attempt.status === 'completed' ? i18n.t(scoreOf(attempt).key, scoreOf(attempt).named) : i18n.t('learningAnswered', { done: attempt.answered, total: attempt.questionCount }) }}
            · <time :datetime="new Date(attempt.updatedAt).toISOString()">{{ i18n.d(attempt.updatedAt, 'dateTime') }}</time>
          </p>
        </div>
        <Button variant="outline" size="sm" class="pointer-coarse:h-11" as-child>
          <RouterLink :to="{ name: 'attempt', params: { attemptId: attempt.id } }">{{ i18n.t(attempt.status === 'completed' ? 'savedReview' : 'savedResume') }}</RouterLink>
        </Button>
      </li>
    </ul>
  </section>
</template>
