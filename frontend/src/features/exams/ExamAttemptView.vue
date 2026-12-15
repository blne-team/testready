<script setup lang="ts">
import BackLink from '@/ui/BackLink.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowLeft, ArrowRight, Grid2X2, Timer, TriangleAlert } from '@lucide/vue'
import { examClockWarnings, minuteMs } from '@testready/shared'
import { catalogImageUrl } from '@/app/catalogFiles'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardHeader } from '@/ui/components/card'
import SheetContent from '@/ui/SheetContent.vue'
import { Sheet, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/ui/components/sheet'
import LoadingState from '@/ui/LoadingState.vue'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { formatExamClock } from './examClock'
import ExamNavigator from './ExamNavigator.vue'
import ExamResults from './ExamResults.vue'
import ExamReviewQuestions from './ExamReviewQuestions.vue'
import { useExamAttempt } from './useExamAttempt'

const props = defineProps<{ examId: string; attemptId: string }>()
const i18n = useI18nStore()
const {
  attempt, canSubmit, slot, current, answerInput, select, answer, active, pending, remaining, warning, announcement,
  review, busy, message, change, reload,
} = useExamAttempt(props.examId, props.attemptId)
/** What the clock's latest warning tells a screen reader: the minutes left below its threshold, or that time is up. */
const announcementText = computed(() => !announcement.value ? ''
  : announcement.value === 'expired' ? i18n.t('examTimeUp')
  : i18n.t('examTimeWarning', examClockWarnings[announcement.value === 'low' ? 'lowMs' : 'urgentMs'] / minuteMs))
const { rows: reviewQuestions, cursor: reviewCursor, task: { busy: reviewBusy, message: reviewError } } = review
const sheetOpen = ref(false)
const submitOpen = ref(false)
const scrollArea = ref<HTMLElement>()
const heading = ref<HTMLElement>()
const positionLabel = ref<HTMLElement>()
const disabled = computed(() => busy.value || !!pending.value || !canSubmit.value || remaining.value === 0)
const unanswered = computed(() => attempt.value ? attempt.value.questionCount - attempt.value.answered : 0)
const nav = computed(() => attempt.value && ({
  count: attempt.value.questionCount,
  position: attempt.value.position,
  answered: attempt.value.answeredPositions,
  disabled: disabled.value,
}))

function move(position: number) {
  sheetOpen.value = false
  if (position !== attempt.value?.position) void change({ type: 'move', position })
}

function focusHeading() {
  scrollArea.value?.scrollTo({ top: 0 })
  heading.value?.focus({ preventScroll: true })
}

watch(() => attempt.value?.position, (position, previous) => {
  if (active.value && previous !== undefined && position !== previous) {
    scrollArea.value?.scrollTo({ top: 0 })
    positionLabel.value?.focus({ preventScroll: true })
  }
}, { flush: 'post' })
watch(() => attempt.value?.status === 'completed', (ready, previous) => {
  if (ready && !previous) focusHeading()
}, { flush: 'post' })
watch([active, remaining], ([running, time]) => {
  if (!running || time === 0) {
    sheetOpen.value = false
    submitOpen.value = false
  }
})

async function submit(done: () => void) {
  done()
  await nextTick()
  await change({ type: 'finish' })
}
</script>

<template>
  <div ref="scrollArea" class="min-h-0 flex-1 overflow-y-auto">
    <p aria-live="polite" aria-atomic="true" class="sr-only">{{ announcementText }}</p>
    <header class="sticky top-0 z-10 border-b bg-background">
      <div class="mx-auto grid max-w-6xl gap-2 px-4 py-3 sm:px-6">
        <BackLink :to="{ name: 'exams' }" :label="i18n.t('navExams')" />
        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <h1 ref="heading" tabindex="-1" class="min-w-0 wrap-anywhere text-xl font-semibold tracking-tight sm:text-2xl">
            <span v-if="attempt" v-bind="i18n.content">{{ attempt.title }}</span>
            <template v-else>{{ i18n.t('navExams') }}</template>
          </h1>
          <div v-if="active" role="timer" aria-live="off"
            class="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-md border px-2.5 text-sm font-semibold tabular-nums"
            :class="warning === 'expired' || warning === 'urgent' ? 'border-destructive bg-destructive/10 text-destructive'
              : warning === 'low' ? 'border-primary bg-primary/10 text-primary' : 'bg-muted'">
            <component :is="warning === 'normal' ? Timer : TriangleAlert" class="size-4" aria-hidden="true" />
            <template v-if="remaining === 0">{{ i18n.t('examTimeUp') }}</template>
            <template v-else>
              <span class="sr-only">{{ i18n.t('examTimer') }}</span><bdi dir="ltr">{{ formatExamClock(remaining, i18n.n) }}</bdi>
            </template>
          </div>
        </div>
        <div v-if="active && attempt" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums text-muted-foreground">
            <span ref="positionLabel" tabindex="-1">{{ i18n.t('savedProgress', { position: attempt.position + 1, total: attempt.questionCount }) }}</span>
            <span>{{ i18n.t('savedAnswered', { answered: attempt.answered, total: attempt.questionCount }) }}</span>
          </div>
          <div class="flex flex-wrap gap-2">
            <Sheet v-if="nav" v-model:open="sheetOpen">
              <SheetTrigger as-child>
                <Button type="button" variant="outline" size="sm" class="min-h-10 lg:hidden">
                  <Grid2X2 aria-hidden="true" />{{ i18n.t('examNavigator') }}
                </Button>
              </SheetTrigger>
              <SheetContent side="bottom" class="max-h-[80dvh] overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <SheetHeader class="px-0 pe-8 text-start">
                  <SheetTitle>{{ i18n.t('examNavigator') }}</SheetTitle>
                  <SheetDescription>{{ i18n.t('examNavigatorHint') }}</SheetDescription>
                </SheetHeader>
                <ExamNavigator v-bind="nav" @move="move" />
              </SheetContent>
            </Sheet>
            <ConfirmAction v-if="canSubmit" v-model:open="submitOpen" :title="i18n.t('examSubmit')"
              :description="unanswered ? i18n.t('examSubmitUnanswered', { n: unanswered }) : i18n.t('examSubmitAllAnswered')"
              :confirm-label="i18n.t('examSubmit')" @confirm="submit">
              <Button type="button" size="sm" class="min-h-10" :disabled="disabled">{{ i18n.t('examSubmit') }}</Button>
            </ConfirmAction>
          </div>
        </div>
      </div>
    </header>

    <div class="mx-auto grid max-w-6xl gap-4 px-4 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
      <LoadingState v-if="busy" :label="i18n.t(pending ? 'savedSaving' : 'commonLoading')" />
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
        <Button v-if="pending && remaining > 0" size="sm" variant="outline" :disabled="busy" @click="change()">
          {{ i18n.t('commonRetry') }}
        </Button>
        <Button v-if="attempt?.status !== 'completed'" size="sm" variant="outline" :disabled="busy" @click="reload">{{ i18n.t('examReloadAttempt') }}</Button>
      </WorkspaceNotice>
      <Button v-if="active && remaining === 0 && !busy && !message" size="sm" variant="outline" class="justify-self-start" @click="reload">
        {{ i18n.t('examReloadAttempt') }}
      </Button>
      <WorkspaceNotice v-if="active && !canSubmit" :text="i18n.t('examReadOnly')" />
      <div v-if="active && attempt && slot" class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div class="grid min-w-0 gap-4">
          <QuestionCard v-if="current" :key="current.position" exam :question="current.question" :question-number="current.position + 1"
            :response="answerInput" :verdict="null" :locked="disabled"
            :image-src="current.question.image && catalogImageUrl(current.question.image.id)" @draft="select" @submit="answer" />
          <WorkspaceNotice v-else :text="i18n.t('attemptQuestionUnavailable')" />
          <div class="flex flex-wrap justify-between gap-2">
            <Button variant="outline" type="button" :disabled="disabled || attempt.position === 0" @click="move(attempt.position - 1)">
              <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('practicePrevBtn') }}
            </Button>
            <Button variant="outline" type="button" :disabled="disabled || attempt.position >= attempt.questionCount - 1" @click="move(attempt.position + 1)">
              {{ i18n.t('practiceNextBtn') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <Card v-if="nav" class="hidden gap-3 lg:grid">
          <CardHeader><h2 class="font-semibold">{{ i18n.t('examNavigator') }}</h2></CardHeader>
          <CardContent class="max-h-[55dvh] overflow-y-auto py-1"><ExamNavigator v-bind="nav" @move="move" /></CardContent>
        </Card>
      </div>
      <template v-else-if="attempt?.status === 'completed'">
        <ExamResults :attempt="attempt">
          <template v-if="reviewQuestions" #questions>
            <ExamReviewQuestions :entries="reviewQuestions" :more="!!reviewCursor" />
          </template>
        </ExamResults>
        <LoadingState v-if="reviewBusy" :label="i18n.t('commonLoading')" />
        <WorkspaceNotice v-if="reviewError" :text="i18n.t(reviewError)" tone="error">
          <Button variant="outline" :disabled="reviewBusy" @click="review.retry">{{ i18n.t('commonRetry') }}</Button>
        </WorkspaceNotice>
        <Button v-else-if="reviewCursor" variant="outline" class="justify-self-center" :disabled="reviewBusy"
          @click="review.more">{{ i18n.t('savedMore') }}</Button>
      </template>
      <WorkspaceNotice v-else-if="attempt && !busy && !message" :text="i18n.t('savedMissing')" />
    </div>
  </div>
</template>
