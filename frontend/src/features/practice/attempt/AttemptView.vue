<script setup lang="ts">
import { computed, ref, useTemplateRef, watch, type ComponentPublicInstance } from 'vue'
import { unrefElement } from '@vueuse/core'
import { ArrowLeft, ArrowRight, Grid2X2, Timer, TriangleAlert } from '@lucide/vue'
import { examClockWarnings, minuteMs, type ItemResponse, type SavedAttempt } from '@testready/shared'
import { formatExamClock, questionImageUrl } from '@/app/content/attempts'
import SurfaceHeader from '@/ui/page/SurfaceHeader.vue'
import { useI18nStore } from '@/i18n/store'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import LoadingState from '@/ui/notices/LoadingState.vue'
import SheetContent from '@/ui/overlays/SheetContent.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import { Sheet, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/ui/components/sheet'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import AttemptNavigator from './AttemptNavigator.vue'
import AttemptResults from './AttemptResults.vue'
import { namedItself, placesAbove, sourceLabel } from './attemptSource'
import { useExamClock } from './examClock'
import AfterMistake from '@/assistant/entries/AfterMistake.vue'
import { useAssistantPlace } from '@/assistant/place'
import { examOf, useAttempt } from './useAttempt'
import ContentName from '@/ui/text/ContentName.vue'

/**
 * An attempt, whatever it asks from: one question at a time, any question at any time, and its results once it is over.
 * Practice says at once whether an answer is right. An exam has a clock, keeps what it thinks to itself until the end,
 * and saves an answer that can still be changed.
 */
const props = defineProps<{ attemptId: string }>()
const i18n = useI18nStore()
const clock = useExamClock(() => void reload())
const { attempt, active, current, response, pending, review, busy, answering, message, act, answer, draft, retry, reload } = useAttempt(props.attemptId, (saved, receivedAt) =>
  clock.set(saved.status === 'in_progress' ? examOf(saved.source)?.remainingMs ?? null : null, receivedAt))
const { remaining, level } = clock
const trail = computed(() => attempt.value ? placesAbove(attempt.value.source, attempt.value.title, i18n.t): [])
const exam = computed(() => attempt.value ? examOf(attempt.value.source) : null)
const over = computed(() => level.value === 'over')
/** An exam's answer can be changed while the one before it is being saved. Anything else waits for what is under way. */
const locked = computed(() => over.value || !attempt.value?.can.answer || (!(exam.value && answering.value) && (busy.value || !!pending.value)))
const unanswered = computed(() => attempt.value ? attempt.value.questionCount - attempt.value.answered : 0)

/** Ending says what it means for the questions left: an exam counts them as wrong, and practice leaves them out. */
const ending = computed(() => exam.value
  ? { title: i18n.t('examSubmit'), description: unanswered.value ? i18n.t('examSubmitUnanswered', { n: unanswered.value }) : i18n.t('examSubmitAllAnswered') }
  : { title: i18n.t('practiceEnd'), description: i18n.t('practiceEndDescription', { questions: i18n.t('practiceEndQuestions', { answered: attempt.value?.answered ?? 0 }, attempt.value?.questionCount ?? 0) }) })
const confirmingEnd = ref(false)
const sheetOpen = ref(false)

useAssistantPlace(() => {
  const [saved, slot] = [attempt.value, current.value]
  if (!saved) return null
  return {
    place: { kind: 'attempt', attemptId: props.attemptId }, asleep: !!exam.value && active.value,
    ...slot && { label: i18n.t('assistantQuestion', { n: i18n.n(slot.position + 1) }) },
    ...slot && !slot.response ? { question: 'waits' as const } : slot?.feedback && !slot.feedback.correct && { question: 'wrong' as const },
  }
})

function end() {
  confirmingEnd.value = false
  void act({ type: 'finish' })
}
function move(position: number) {
  sheetOpen.value = false
  if (position !== attempt.value?.position) void act({ type: 'move', position })
}
const last = (saved: SavedAttempt) => saved.position === saved.questionCount - 1

/** What the clock's latest warning tells a screen reader. */
const warning = computed(() => level.value === 'normal' ? '' : over.value ? i18n.t('examTimeUp')
  : i18n.t('examTimeWarning', examClockWarnings[level.value === 'low' ? 'lowMs' : 'urgentMs'] / minuteMs))

/** What comes after an answered question: the next one, or, once every question of a practice is answered, its results. */
const following = computed(() => {
  const saved = attempt.value
  if (!saved) return null
  if (!last(saved)) return { label: i18n.t('practiceNextBtn'), main: !!current.value?.response, go: () => move(saved.position + 1) }
  return !exam.value && !unanswered.value ? { label: i18n.t('practiceSeeResults'), main: true, go: end } : null
})

// Another question, and the results, begin at the top, and say where the learner is.
const scrollArea = useTemplateRef<HTMLElement>('scrollArea')
const place = useTemplateRef<HTMLElement>('place')
/** Saving takes a moment. Someone who went on meanwhile to write to the assistant beside the page is not taken from it. */
function focusOn(element?: { focus: (options: FocusOptions) => void } | null) {
  const at = document.activeElement
  if (!at || at === document.body || scrollArea.value?.contains(at)) element?.focus({ preventScroll: true })
}
watch(() => [attempt.value?.position, attempt.value?.status], (_now, [before]) => {
  if (before === undefined) return
  scrollArea.value?.scrollTo({ top: 0 })
  focusOn(place.value)
}, { flush: 'post' })
// Once an answer is checked its button is gone, and going on is what is left to do.
const onward = useTemplateRef<ComponentPublicInstance>('onward')
const checked = ref(false)
watch(busy, working => {
  if (working || !checked.value) return
  checked.value = false
  if (current.value?.feedback) focusOn(unrefElement(onward))
}, { flush: 'post' })
function check(response: ItemResponse) {
  checked.value = !exam.value
  void answer(response)
}
</script>

<template>
  <div ref="scrollArea" class="min-h-0 flex-1 overflow-y-auto">
    <p aria-live="polite" aria-atomic="true" class="sr-only">{{ warning }}</p>
    <SurfaceHeader v-if="attempt" class="sticky top-0 z-10" :trail="trail">
      <ContentName v-if="namedItself(attempt.source)">{{ attempt.title }}</ContentName><template v-else>{{ i18n.t(sourceLabel(attempt.source)) }}</template>
      <template #detail>
        <p ref="place" tabindex="-1" class="text-sm text-muted-foreground tabular-nums outline-none">
          {{ active ? i18n.t('savedProgress', { position: attempt.position + 1, total: attempt.questionCount }) : i18n.t('lectureCompleted') }}
        </p>
      </template>
      <template #actions>
        <div v-if="active && remaining !== null" role="timer" aria-live="off" class="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-md border px-2.5 text-sm font-semibold tabular-nums"
          :class="{ normal: 'bg-muted', low: 'border-primary bg-primary/10 text-primary', urgent: 'border-destructive bg-destructive/10 text-destructive', over: 'border-destructive bg-destructive/10 text-destructive' }[level]">
          <component :is="level === 'normal' ? Timer : TriangleAlert" class="size-4" aria-hidden="true" />
          <template v-if="over">{{ i18n.t('examTimeUp') }}</template>
          <template v-else><span class="sr-only">{{ i18n.t('examTimer') }}</span><bdi dir="ltr">{{ formatExamClock(remaining, i18n.n) }}</bdi></template>
        </div>
      </template>
      <template v-if="active" #progress>
        <ProgressBar class="h-2 min-w-24 flex-1" :value="attempt.answered" :max="attempt.questionCount" :label="i18n.t('savedAnswered', { answered: attempt.answered, total: attempt.questionCount })" />
        <Sheet v-model:open="sheetOpen">
          <SheetTrigger as-child>
            <Button type="button" variant="outline" size="sm" class="min-h-10 lg:hidden"><Grid2X2 aria-hidden="true" />{{ i18n.t('savedAnswered', { answered: attempt.answered, total: attempt.questionCount }) }}</Button>
          </SheetTrigger>
          <SheetContent side="bottom" class="max-h-[80dvh] overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <SheetHeader class="px-0 pe-8 text-start">
              <SheetTitle>{{ i18n.t('examNavigator') }}</SheetTitle>
              <SheetDescription>{{ i18n.t('examNavigatorHint') }}</SheetDescription>
            </SheetHeader>
            <AttemptNavigator :attempt="attempt" :disabled="busy" @move="move" />
          </SheetContent>
        </Sheet>
        <ConfirmAction v-model:open="confirmingEnd" :title="ending.title" :description="ending.description" :confirm-label="ending.title" @confirm="end">
          <Button type="button" size="sm" class="min-h-10" :variant="unanswered ? 'outline' : 'default'" :disabled="busy || over">{{ ending.title }}</Button>
        </ConfirmAction>
      </template>
    </SurfaceHeader>

    <div class="page-column grid gap-4 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <LoadingState v-if="busy && !attempt" />
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
        <Button size="sm" variant="outline" :disabled="busy" @click="retry">{{ i18n.t('commonRetry') }}</Button>
        <Button v-if="!attempt" size="sm" variant="outline" as-child><RouterLink :to="{ name: 'records' }">{{ i18n.t('learningRecords') }}</RouterLink></Button>
      </WorkspaceNotice>
      <div v-if="attempt && active" class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div class="grid min-w-0 gap-4">
          <QuestionCard v-if="current" :key="current.position" :exam="!!exam" :question="current.question" :question-number="current.position + 1" :response="response"
            :verdict="current.feedback" :locked="locked" :image-src="current.question.image && questionImageUrl(current.question.image.id)" @draft="draft" @submit="check">
            <template v-if="current.feedback && !current.feedback.correct && !exam" #after-verdict><AfterMistake :question="current.question.item.prompt" /></template>
          </QuestionCard>
          <WorkspaceNotice v-else :text="i18n.t('attemptQuestionUnavailable')" />

          <nav class="flex justify-between gap-2" :aria-label="i18n.t('examNavigator')">
            <Button variant="outline" type="button" :disabled="busy || attempt.position === 0" @click="move(attempt.position - 1)">
              <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('practicePrevBtn') }}
            </Button>
            <Button v-if="following" ref="onward" type="button" :variant="following.main ? 'default' : 'outline'" :disabled="busy" @click="following.go">
              {{ following.label }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" />
            </Button>
          </nav>
        </div>
        <aside class="sticky top-36 hidden max-h-[calc(100dvh-14rem)] overflow-y-auto rounded-xl border bg-card p-4 lg:block">
          <AttemptNavigator :attempt="attempt" :disabled="busy" @move="move" />
        </aside>
      </div>
      <AttemptResults v-else-if="attempt" :attempt="attempt" :review="review" />
    </div>
  </div>
</template>
