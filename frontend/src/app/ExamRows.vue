<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import type { LearnerExam } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import ContentName from '@/ui/ContentName.vue'
import ListRow from '@/ui/ListRow.vue'
import LockedBadge from '@/ui/LockedBadge.vue'
import RowList from '@/ui/RowList.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import LockedContentDialog from './LockedContentDialog.vue'
import { useOrganization } from './organization'
import { formatExamClock, useAttemptStart } from './attempts'

/**
 * Exams, wherever they are listed, with how the last attempt at each went or how long one under way has left, and the way
 * to begin one. `course` names where each is from. `changed` says an exam's terms are no longer those listed.
 */
defineProps<{ exams: readonly LearnerExam[]; course?: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const i18n = useI18nStore()
const organization = useOrganization()
const { busy, message, failure, start } = useAttemptStart()
/** The exam the learner is about to start: the clock does not wait for them, so they say yes first. */
const chosen = shallowRef<LearnerExam>()
const asking = ref(false)
/** The locked exam they look into, whose dialog is open. */
const locked = ref<{ item: string; note: string } | null>(null)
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
    emit('changed')
  }
}
</script>

<template>
  <div class="grid gap-3">
    <WorkspaceNotice v-if="message && !asking" tone="error" :text="i18n.t(message)" />
    <RowList>
      <li v-for="exam in exams" :key="exam.id">
        <!-- A locked one is asked for, as a locked lecture is. -->
        <ListRow :action="!!exam.locked" @choose="locked = { item: exam.id, note: exam.locked!.note }">
          <ContentName>{{ exam.title }}</ContentName>
          <template #detail>
            <p class="tabular-nums"><template v-if="course"><ContentName>{{ exam.collection.title }}</ContentName> · </template>{{ i18n.t('catalogQuestionCount', exam.questionCount) }} · {{ minutes(exam) }} · {{ i18n.t('examPassMark', { percent: percent(exam.passPercent) }) }}</p>
            <p v-if="exam.latestAttempt?.status === 'completed'" class="tabular-nums" :class="exam.latestAttempt.passed ? 'text-primary' : 'text-destructive'">
              {{ i18n.t('examLatestResult', { result: i18n.t(exam.latestAttempt.passed ? 'examPassed' : 'examFailed') }) }} · {{ i18n.t('savedScore', { correct: exam.latestAttempt.correct, total: exam.latestAttempt.questionCount }) }}
            </p>
            <p v-if="exam.requiresAiGrading && !exam.locked">{{ i18n.t(organization.current?.tutorModel ? 'practiceRequiresAiGrading' : 'practiceNoAi') }}</p>
          </template>
          <template #end>
            <LockedBadge v-if="exam.locked" />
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
    <LockedContentDialog v-model="locked" @opened="emit('changed')" />
    <ConfirmAction v-if="chosen" v-model:open="asking" :title="i18n.t('examStartTitle')" :target="chosen.title" :description="i18n.t('examStartRules', { minutes: minutes(chosen) })"
      :confirm-label="i18n.t('examStart')" :busy="busy" :error="message && i18n.t(message)" @confirm="begin" />
  </div>
</template>
