<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, CircleX } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Card, CardContent } from '@/ui/components/card'
import { formatExamClock } from './examClock'
import type { SavedExam } from './api'

const props = defineProps<{ attempt: SavedExam }>()
const i18n = useI18nStore()
const percent = (ratio: number) => i18n.n(ratio, { style: 'percent', maximumFractionDigits: 2 })
const timeUsed = computed(() => props.attempt.exam.finishedAt === null ? null
  : formatExamClock(props.attempt.exam.finishedAt - props.attempt.exam.startedAt, i18n.n))
</script>

<template>
  <div class="mx-auto grid max-w-3xl gap-8">
    <Card>
      <CardContent class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div class="grid gap-1">
          <p class="text-sm text-muted-foreground">{{ i18n.t('examResult') }}</p>
          <p v-if="attempt.exam.passed !== null" class="flex items-center gap-2 text-lg font-semibold"
            :class="attempt.exam.passed ? 'text-primary' : 'text-destructive'">
            <component :is="attempt.exam.passed ? CircleCheck : CircleX" class="size-5" aria-hidden="true" />
            {{ i18n.t(attempt.exam.passed ? 'examPassed' : 'examFailed') }}
          </p>
        </div>
        <div class="grid gap-1">
          <p class="text-sm text-muted-foreground">{{ i18n.t('examScore') }}</p>
          <p class="text-lg font-semibold tabular-nums">
            {{ i18n.t('savedScore', { correct: attempt.correct, total: attempt.questionCount }) }}
            <span class="block text-sm font-medium">{{ percent(attempt.correct / attempt.questionCount) }}</span>
          </p>
        </div>
        <div class="grid content-start gap-1">
          <p class="text-sm text-muted-foreground">{{ i18n.t('examPassMarkLabel') }}</p>
          <p class="text-lg font-semibold tabular-nums">{{ percent(attempt.exam.passPercent / 100) }}</p>
        </div>
        <div v-if="timeUsed" class="grid content-start gap-1">
          <p class="text-sm text-muted-foreground">{{ i18n.t('examTimeUsed') }}</p>
          <p class="text-lg font-semibold tabular-nums"><bdi dir="ltr">{{ timeUsed }}</bdi></p>
        </div>
      </CardContent>
    </Card>
    <slot name="questions" />
  </div>
</template>
