<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import type { LearnerExam } from '@testready/shared'
import { useAttemptStart } from '@/app/attempts'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import ListRow from '@/ui/ListRow.vue'
import RowList from '@/ui/RowList.vue'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { grouped } from '@/ui/grouped'
import PaidBadge from '@/ui/PaidBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { practiceApi } from './api'
import { formatExamClock } from './examClock'
import ContentName from '@/ui/ContentName.vue'

/** The timed exams a learner can take, with how the last attempt at each went or how long one under way has left. */
const i18n = useI18nStore()
const exams = usePagedList('items', practiceApi.exams)
onMounted(exams.load)
const { busy, message, failure, start } = useAttemptStart()
/** The exam the learner is about to start: the clock does not wait for them, so they say yes first. */
const chosen = shallowRef<LearnerExam>()
const asking = ref(false)
const percent = (value: number) => i18n.n(value / 100, { style: 'percent' })
const minutes = (exam: LearnerExam) => i18n.t('examStartMinutes', exam.minutes)

function ask(exam: LearnerExam) {
  chosen.value = exam
  message.value = null
  asking.value = true
}
async function begin() {
  const exam = chosen.value!
  await start({ kind: 'exam', examId: exam.id, revision: exam.revision })
  // Its terms changed since they were read: show the exams as they are now.
  if (failure.value?.code === 'exam_changed') {
    asking.value = false
    void exams.load()
  }
}
</script>

<template>
  <PageFrame :title="i18n.t('navExams')" :description="i18n.t('examIntro')">
    <WorkspaceNotice v-if="message && !asking" tone="error" :text="i18n.t(message)" />
    <PagedRows v-slot="{ rows }" :list="exams" :empty="{ title: 'examEmpty', detail: 'examEmptyDetail' }">
      <PageSection v-for="{ group, rows: listed } in grouped(rows, exam => exam.collection)" :key="group.id">
        <template #title><ContentName>{{ group.title }}</ContentName></template>
        <RowList>
          <li v-for="exam in listed" :key="exam.id">
            <ListRow>
              <h3><ContentName>{{ exam.title }}</ContentName></h3>
              <template #detail>
                <p class="tabular-nums">{{ i18n.t('catalogQuestionCount', exam.questionCount) }} · {{ minutes(exam) }} · {{ i18n.t('examPassMark', { percent: percent(exam.passPercent) }) }}</p>
                <p v-if="exam.latestAttempt?.status === 'completed'" class="tabular-nums" :class="exam.latestAttempt.passed ? 'text-primary' : 'text-destructive'">
                  {{ i18n.t('examLatestResult', { result: i18n.t(exam.latestAttempt.passed ? 'examPassed' : 'examFailed') }) }} · {{ i18n.t('savedScore', { correct: exam.latestAttempt.correct, total: exam.latestAttempt.questionCount }) }}
                </p>
                <p v-if="exam.requiresAiGrading && !exam.paid">{{ i18n.t('practiceRequiresAiGrading') }}</p>
                <p v-if="exam.paid?.note" class="whitespace-pre-line text-foreground"><ContentName>{{ exam.paid.note }}</ContentName></p>
              </template>
              <template #end>
                <PaidBadge v-if="exam.paid" />
                <div v-else class="flex flex-wrap gap-2">
                  <Button v-if="exam.latestAttempt" :variant="exam.latestAttempt.status === 'in_progress' ? 'default' : 'outline'" as-child>
                    <RouterLink :to="{ name: 'attempt', params: { attemptId: exam.latestAttempt.id } }">
                      <template v-if="exam.latestAttempt.status === 'in_progress'">{{ i18n.t('savedResume') }} · {{ i18n.t('examTimeRemaining', { time: formatExamClock(exam.latestAttempt.remainingMs, i18n.n) }) }}</template>
                      <template v-else>{{ i18n.t('savedReview') }}</template>
                    </RouterLink>
                  </Button>
                  <Button v-if="exam.can.take && exam.latestAttempt?.status !== 'in_progress'" :disabled="busy" @click="ask(exam)">{{ i18n.t('examStart') }}</Button>
                </div>
              </template>
            </ListRow>
          </li>
        </RowList>
      </PageSection>
    </PagedRows>
    <ConfirmAction v-if="chosen" v-model:open="asking" :title="i18n.t('examStartTitle')" :target="chosen.title" :description="i18n.t('examStartRules', { minutes: minutes(chosen) })"
      :confirm-label="i18n.t('examStart')" :busy="busy" :error="message && i18n.t(message)" @confirm="begin" />
  </PageFrame>
</template>
