<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRight, CircleCheck, CircleX } from '@lucide/vue'
import type { AttemptSlot, SavedAttempt } from '@testready/shared'
import { scoreOf, useAttemptStart } from '@/app/attempts'
import { useOrganization } from '@/app/organization'
import type { usePagedList } from '@/app/paging'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import AttemptReview from './AttemptReview.vue'
import { formatExamClock } from './examClock'
import { examOf } from './useAttempt'

/** How a finished attempt went, what to do about it, and its questions with their verdicts. */
const props = defineProps<{ attempt: SavedAttempt; review: ReturnType<typeof usePagedList<'items', AttemptSlot>> }>()
const i18n = useI18nStore()
const { may } = useOrganization()
const again = useAttemptStart()
const { rows, cursor, task } = props.review
const exam = computed(() => examOf(props.attempt.source))
const score = computed(() => scoreOf(props.attempt, !!exam.value))
const percent = (ratio: number) => i18n.n(ratio, { style: 'percent', maximumFractionDigits: 0 })
/** Practising what went wrong, when something did and its source can be practised. */
const retry = computed(() => {
  const { source, correct, answered } = props.attempt
  if (correct === answered || !may('practice.submit')) return null
  if (source.kind === 'set') return { kind: 'set', setId: source.set.setId, mode: 'mistakes' } as const
  return source.kind === 'checkpoint' && source.lecture ? { kind: 'mistakes', learningId: source.lecture.learningId } as const : null
})
</script>

<template>
  <div class="mx-auto grid w-full max-w-3xl gap-8">
    <section class="grid gap-5 rounded-2xl bg-card p-6" aria-labelledby="attempt-result">
      <div class="grid gap-1">
        <h2 id="attempt-result" class="flex flex-wrap items-center gap-2 text-2xl font-semibold tabular-nums">
          <template v-if="exam && exam.passed !== null">
            <component :is="exam.passed ? CircleCheck : CircleX" class="size-6" :class="exam.passed ? 'text-primary' : 'text-destructive'" aria-hidden="true" />
            {{ i18n.t(exam.passed ? 'examPassed' : 'examFailed') }} ·
          </template>
          {{ i18n.t(score.key, score.named) }}
        </h2>
        <p v-if="exam" class="text-sm text-muted-foreground tabular-nums">
          {{ percent(attempt.correct / attempt.questionCount) }} · {{ i18n.t('examPassMark', { percent: percent(exam.passPercent / 100) }) }}
          <template v-if="exam.finishedAt !== null"> · {{ i18n.t('examTimeUsed') }} <bdi dir="ltr">{{ formatExamClock(exam.finishedAt - exam.startedAt, i18n.n) }}</bdi></template>
        </p>
      </div>
      <WorkspaceNotice v-if="again.message.value" tone="error" :text="i18n.t(again.message.value)" />
      <div class="flex flex-wrap gap-2">
        <Button v-if="retry" :disabled="again.busy.value" @click="again.start(retry)">{{ i18n.t('practiceRetryMistakes') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></Button>
        <Button variant="outline" as-child><RouterLink :to="{ name: 'records' }">{{ i18n.t('learningRecords') }}</RouterLink></Button>
      </div>
    </section>
    <AttemptReview v-if="rows?.length" :entries="rows" :more="!!cursor" />
    <LoadingState v-if="task.busy.value" />
    <WorkspaceNotice v-if="task.message.value" :text="i18n.t(task.message.value)" tone="error">
      <Button variant="outline" size="sm" :disabled="task.busy.value" @click="review.retry">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <Button v-else-if="cursor" variant="outline" class="justify-self-center" :disabled="task.busy.value" @click="review.more">{{ i18n.t('savedMore') }}</Button>
  </div>
</template>
