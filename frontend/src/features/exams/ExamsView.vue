<script setup lang="ts">
import { ref } from 'vue'
import type { LearnerExam, PaidContent } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import { formatExamClock } from './examClock'
import { useExams } from './useExams'
import { domainIcons as domain } from '@/ui/domainIcons'
import PaidBadge from '@/ui/PaidBadge.vue'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'

const i18n = useI18nStore()
const { exams, cursor, expiresAt, now, read, start, canStart, confirming, confirm, refresh, more, startExam } = useExams()
const { busy: loading, message: loadMessage } = read
const { busy: starting, message: startMessage } = start
/** The paid exam the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)

/** The time left on the learner's attempt in progress at `exam`, or null when there is none; 0 once it ran out. */
function timeLeft(exam: LearnerExam) {
  const latest = exam.latestAttempt
  const end = latest?.status === 'in_progress' ? expiresAt.value[latest.id] : undefined
  return end === undefined ? null : Math.max(0, end - now.value)
}

function latestResult(exam: LearnerExam) {
  const latest = exam.latestAttempt
  if (latest?.status !== 'completed') return null
  const score = i18n.t('savedScore', { correct: latest.correct, total: latest.questionCount })
  return i18n.t('examLatestResult', { result: `${score} · ${i18n.t(latest.passed ? 'examPassed' : 'examFailed')}` })
}
</script>

<template>
  <section class="mx-auto grid max-w-5xl gap-6">
    <PageHeader :title="i18n.t('navExams')" :description="i18n.t('examIntro')" />
    <WorkspaceNotice v-if="!canStart" :text="i18n.t('examReadOnly')" />
    <WorkspaceNotice v-if="startMessage && !confirming" :text="i18n.t(startMessage)" tone="error" />
    <WorkspaceNotice v-if="loadMessage" :text="i18n.t(loadMessage)" tone="error">
      <Button size="sm" variant="outline" :disabled="loading" @click="refresh">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>

    <LoadingState v-if="!exams && !loadMessage" />
    <Empty v-else-if="exams && !exams.length && !loadMessage" class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><domain.exam aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t('examEmpty') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t('examEmptyDetail') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
    <ul v-else-if="exams?.length" class="grid items-stretch gap-4 sm:grid-cols-2">
      <li v-for="exam in exams" :key="exam.id" class="min-w-0">
        <Card class="h-full gap-4">
          <CardHeader class="gap-1">
            <div class="flex items-start justify-between gap-2">
              <h2 class="wrap-anywhere text-lg font-semibold" v-bind="i18n.content">{{ exam.title }}</h2>
              <PaidBadge v-if="exam.paid" />
            </div>
            <CardDescription class="wrap-anywhere" v-bind="i18n.content">{{ exam.collectionTitle }}</CardDescription>
          </CardHeader>
          <CardContent class="space-y-2 text-sm">
            <ul class="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
              <li>{{ i18n.t('catalogQuestionCount', exam.questionCount) }}</li>
              <li>{{ i18n.formatMinutes(exam.minutes) }}</li>
              <li>{{ i18n.t('examPassMark', { percent: i18n.n(exam.passPercent / 100, { style: 'percent' }) }) }}</li>
            </ul>
            <p v-if="exam.requiresAiGrading" class="text-muted-foreground">{{ i18n.t('practiceRequiresAiGrading') }}</p>
            <p v-if="latestResult(exam)" class="font-medium">{{ latestResult(exam) }}</p>
          </CardContent>
          <CardFooter v-if="exam.paid" class="mt-auto border-t">
            <Button variant="outline" @click="paid = exam.paid">{{ i18n.t('examStart') }}</Button>
          </CardFooter>
          <CardFooter v-else-if="canStart || exam.latestAttempt" class="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t">
            <template v-if="exam.latestAttempt && timeLeft(exam) !== null">
              <Button as-child>
                <RouterLink :to="{ name: 'exam-attempt', params: { examId: exam.id, attemptId: exam.latestAttempt.id } }">
                  {{ i18n.t(timeLeft(exam) ? 'savedResume' : 'savedReview') }}
                </RouterLink>
              </Button>
              <span class="text-sm tabular-nums text-muted-foreground">
                {{ timeLeft(exam) ? i18n.t('examTimeRemaining', { time: formatExamClock(timeLeft(exam)!, i18n.n) }) : i18n.t('examTimeUp') }}
              </span>
            </template>
            <template v-else>
              <ConfirmAction v-if="canStart" :open="confirming?.id === exam.id" :title="i18n.t('examStartTitle')" :target="exam.title"
                :description="i18n.t('examStartRules', { minutes: i18n.t('examStartMinutes', exam.minutes) })" :confirm-label="i18n.t('examStart')"
                :busy="starting" :error="startMessage && i18n.t(startMessage)" @confirm="startExam"
                @update:open="$event ? confirm(exam) : (confirming = null)">
                <Button :disabled="loading || starting || !!loadMessage">{{ i18n.t('examStart') }}</Button>
              </ConfirmAction>
              <Button v-if="exam.latestAttempt" variant="outline" as-child>
                <RouterLink :to="{ name: 'exam-attempt', params: { examId: exam.id, attemptId: exam.latestAttempt.id } }">
                  {{ i18n.t('savedReview') }}
                </RouterLink>
              </Button>
            </template>
          </CardFooter>
        </Card>
      </li>
    </ul>
    <Button v-if="exams?.length && cursor" variant="outline" class="justify-self-center" :disabled="loading" @click="more">{{ i18n.t('savedMore') }}</Button>
    <PaidContentDialog v-model="paid" />
  </section>
</template>
