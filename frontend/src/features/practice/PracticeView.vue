<script setup lang="ts">
import { computed, ref, toRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SparklesIcon } from '@heroicons/vue/24/outline'
import { practiceAnswerLimit } from '@testready/shared'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import TutorChat from '@/tutor/TutorChat.vue'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import { usePracticeAttempt } from './usePracticeAttempt'

const route = useRoute()
const props = defineProps<{ historyOnly?: boolean }>()
const router = useRouter()
const i18n = useI18nStore()
const hostedSession = useHostedSession()
const signInStatus = route.query['sign-in']
const signInPath = signInStatus ? hostedSession.takeSignInPath() : null
const signInTarget = signInPath?.startsWith('/') ? router.resolve(signInPath) : null
const returnToStaff = signInStatus === 'success' && signInTarget?.matched.some(record => record.path === '/staff')
const returnToLearner = ['my-practice', 'practice-records', 'learning', 'learning-lesson', 'learning-space', 'learning-personal-space', 'learning-personal-canvas']
  .some(name => name === signInTarget?.name)
const attemptId = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const {
  account, canViewPractice, canSubmitPractice, canExplain, sets, history, attempt, current, busy, loading, loadFailed, error, pending, retryStart, reviewPosition,
  load, handleError, signIn, signOut, start, change, answer, review, more, exportPractice, retryLoad, tutor: tutorCommands,
} = usePracticeAttempt({ attemptId, historyOnly: toRef(() => !!props.historyOnly) })
if (signInStatus === 'failed') error.value = 'savedSignInFailed'
const questionStart = ref<HTMLElement | null>(null)
const answerInput = ref<string | null>(null)
const tutorId = useId()
const tutor = ref<InstanceType<typeof TutorChat>>()
const displayQuestion = computed(() => current.value && {
  ...current.value.question,
  answer: current.value.feedback?.answer ?? '',
  analysis: current.value.feedback?.analysis ?? '',
})
const orderedSets = computed(() => [...sets.value].sort((a, b) => Number(b.locale === i18n.locale) - Number(a.locale === i18n.locale)))
const requestedSet = computed(() => typeof route.query.set === 'string' ? route.query.set : '')
const offeredSets = computed(() => {
  if (!requestedSet.value) return orderedSets.value
  const locale = route.query.locale
  const selected = orderedSets.value.find(set => set.slug === requestedSet.value && (locale == null || set.locale === locale))
  return selected ? [selected] : []
})

watch([attemptId, () => props.historyOnly], ([id]) => {
  if (id && attempt.value?.id === id) return // The start response already loaded this attempt.
  void load()
}, { immediate: !returnToStaff })
watch(() => current.value?.question.id, () => { answerInput.value = null }, { flush: 'sync' })
watch(() => attempt.value?.position, (position, previous) => {
  if (position !== undefined && previous !== undefined) questionStart.value?.focus()
}, { flush: 'post' })

if (signInStatus) {
  if (signInStatus === 'success') hostedSession.notifyChange()
  void router.replace((returnToStaff || returnToLearner) && signInTarget ? signInTarget.fullPath : { name: 'my-practice' })
}
</script>

<template>
  <section class="mx-auto max-w-3xl space-y-6" :class="{ 'lg:max-w-none': tutor?.isOpen }">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <RouterLink v-if="attemptId || requestedSet" class="btn-text px-0!" :to="{ name: 'my-practice' }">{{ i18n.t(attemptId ? 'savedPracticeTitle' : 'savedAllSets') }}</RouterLink>
        <h1 class="text-2xl font-semibold sm:text-3xl">{{ attempt?.set.title ?? i18n.t(historyOnly ? 'mineRecords' : 'savedPracticeTitle') }}</h1>
      </div>
      <div v-if="account" class="flex flex-wrap gap-2">
        <button class="btn-outlined" type="button" :disabled="busy" @click="signOut">{{ i18n.t('savedSignOut') }}</button>
      </div>
    </header>

    <p v-if="loading || busy" role="status" class="text-sm text-[rgb(var(--md-on-surface-variant))]">
      {{ i18n.t(busy && attempt?.status === 'in_progress' ? 'savedSaving' : 'savedLoading') }}
    </p>
    <div v-if="error" role="status" class="flex flex-wrap items-center gap-3 rounded-xl bg-[rgb(var(--md-surface-container))] px-4 py-3 text-sm">
      <p>{{ i18n.t(error) }}</p>
      <button v-if="pending" class="btn-outlined" type="button" :disabled="busy" @click="change()">{{ i18n.t('savedRetry') }}</button>
      <button v-else-if="loadFailed" class="btn-outlined" type="button" @click="retryLoad">{{ i18n.t('savedRetry') }}</button>
    </div>

    <div v-if="!account && !loading && !loadFailed" class="space-y-4 border-t border-[rgb(var(--md-outline-variant))] pt-5">
      <p>{{ i18n.t('savedPracticeGuest') }}</p>
      <button class="btn-filled" type="button" :disabled="busy" @click="signIn">{{ i18n.t('savedSignIn') }}</button>
    </div>

    <p v-if="account && !historyOnly && !canViewPractice" role="status" class="text-sm">{{ i18n.t('workspacePageDenied') }}</p>
    <p v-else-if="account && !historyOnly && !canSubmitPractice" role="status" class="text-sm">{{ i18n.t('workspacePracticeReadOnly') }}</p>

    <template v-if="account && !attemptId && !loading">
      <p v-if="requestedSet && canViewPractice && !offeredSets.length && !loadFailed" role="status" class="text-sm">{{ i18n.t('savedSetUnavailable') }}</p>
      <ul v-if="canViewPractice && !historyOnly && offeredSets.length" class="divide-y divide-[rgb(var(--md-outline-variant))] border-y border-[rgb(var(--md-outline-variant))]">
        <li v-for="set in offeredSets" :key="`${set.slug}:${set.version}:${set.locale}`" class="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <h2 class="font-semibold" :lang="set.locale">{{ set.title }}</h2>
            <p class="text-sm text-[rgb(var(--md-on-surface-variant))]">
              <span v-if="set.collectionTitle !== set.title">{{ set.collectionTitle }} · </span>{{ i18n.supportedLocales.find(locale => locale.code === set.locale)?.nativeName }} · {{ i18n.t('catalogQuestionCount', { n: set.questionCount }) }}
            </p>
            <p v-if="set.requiresAiGrading" class="text-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('practiceRequiresAiGrading') }}</p>
          </div>
          <button v-if="canSubmitPractice" type="button" class="btn-filled" :disabled="busy" @click="start(set)">{{ i18n.t(retryStart?.set === set ? 'savedRetry' : 'savedStart') }}</button>
        </li>
      </ul>
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-xl font-semibold">{{ i18n.t('savedHistory') }}</h2>
          <button v-if="history.attempts.length" class="btn-text" type="button" :disabled="busy" @click="exportPractice">{{ i18n.t('savedExport') }}</button>
        </div>
        <p v-if="history.attempts.length === 0 && !loadFailed" class="text-sm">{{ i18n.t('savedEmpty') }}</p>
        <ul class="divide-y divide-[rgb(var(--md-outline-variant))]">
          <li v-for="row in history.attempts" :key="row.id" class="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p class="font-medium" :lang="row.set.locale">{{ row.set.title }}</p>
              <p class="text-sm text-[rgb(var(--md-on-surface-variant))]">
                {{ row.status === 'completed' ? i18n.t('savedScore', { correct: row.correct, total: row.set.questionCount }) : i18n.t('savedAnswered', { answered: row.answered, total: row.set.questionCount }) }}
              </p>
            </div>
            <RouterLink v-if="row.canOpen" class="btn-outlined" :to="{ name: 'my-practice', params: { id: row.id } }">{{ i18n.t(row.status === 'completed' ? 'savedReview' : 'savedResume') }}</RouterLink>
            <span v-else class="text-sm text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('savedMissing') }}</span>
          </li>
        </ul>
        <button v-if="history.nextCursor" class="btn-text" type="button" :disabled="busy" @click="more">{{ i18n.t('savedMore') }}</button>
      </section>
    </template>

    <template v-if="attempt && attempt.id === attemptId">
      <template v-if="attempt.status === 'completed'">
        <p class="text-xl font-semibold">{{ i18n.t('savedScore', { correct: attempt.correct, total: attempt.set.questionCount }) }}</p>
        <button v-if="reviewPosition === null" class="btn-outlined" type="button" :disabled="busy" @click="review(0)">
          {{ i18n.t('savedReviewQuestions') }}
        </button>
        <div v-if="attempt.missedPositions.length" class="flex flex-wrap items-center gap-2">
          <h2 class="me-2 text-sm font-semibold">{{ i18n.t('savedMissed') }}</h2>
          <button v-for="position in attempt.missedPositions" :key="position" class="btn-outlined" type="button" :disabled="busy" :aria-pressed="reviewPosition === position" @click="review(position)">
            {{ i18n.t('savedProgress', { position: position + 1, total: attempt.set.questionCount }) }}
          </button>
        </div>
      </template>
      <p v-else ref="questionStart" tabindex="-1" class="scroll-mt-32 text-sm text-[rgb(var(--md-on-surface-variant))] sm:scroll-mt-20">
        {{ i18n.t('savedProgress', { position: attempt.position + 1, total: attempt.set.questionCount }) }}
      </p>
      <div v-if="current && displayQuestion" class="hosted-tutor-layout">
        <div class="min-w-0 space-y-5">
          <QuestionCard
            :key="displayQuestion.id" :question="displayQuestion" mode="sequential"
            :question-number="current.position + 1" :user-answer="current.feedback?.selected ?? answerInput"
            :is-correct="current.feedback?.correct ?? null" :submitted="current.feedback !== null" :ai-feedback="current.feedback?.aiFeedback"
            :auto-advancing="false" :locked="busy || pending !== null || !canSubmitPractice" :answer-max-length="practiceAnswerLimit"
            hide-ai hosted-grading @select="answerInput = $event" @submit="answer" @ai-judge="answer(answerInput)"
          />
          <button v-if="canExplain && current.feedback" class="btn-tonal gap-2" type="button"
            :aria-controls="tutorId" :aria-expanded="tutor?.isOpen ?? false"
            @click="tutor?.show($event.currentTarget as HTMLButtonElement)">
            <SparklesIcon class="size-5" aria-hidden="true" />
            {{ i18n.t('workspaceAiExplainQuestion') }}
          </button>
          <div v-if="reviewPosition !== null && attempt.status === 'completed'" class="flex flex-wrap justify-between gap-2">
            <button class="btn-outlined" type="button" :disabled="busy || reviewPosition === 0" @click="review(reviewPosition - 1)">{{ i18n.t('practicePrevBtn') }}</button>
            <button class="btn-outlined" type="button" :disabled="busy || reviewPosition >= attempt.set.questionCount - 1" @click="review(reviewPosition + 1)">{{ i18n.t('practiceNextBtn') }}</button>
          </div>
          <div v-if="attempt.status === 'in_progress' && canSubmitPractice" class="flex flex-wrap justify-between gap-2">
            <button class="btn-outlined" type="button" :disabled="busy || !!pending || attempt.position === 0" @click="change({ type: 'move', position: attempt.position - 1 })">{{ i18n.t('practicePrevBtn') }}</button>
            <button v-if="attempt.position < attempt.set.questionCount - 1" class="btn-filled" type="button" :disabled="busy || !!pending || !current.feedback" @click="change({ type: 'move', position: attempt.position + 1 })">{{ i18n.t('practiceNextBtn') }}</button>
            <button v-else class="btn-filled" type="button" :disabled="busy || !!pending || attempt.answered !== attempt.set.questionCount" @click="change({ type: 'finish' })">{{ i18n.t('savedFinish') }}</button>
          </div>
        </div>
        <TutorChat v-if="canExplain && current.feedback" :id="tutorId" ref="tutor"
          :key="`${account?.id}:${attempt.id}:${current.question.id}:${i18n.locale}`"
          :request="tutorCommands.request" :load-history="tutorCommands.loadHistory" :report="tutorCommands.report"
          :suggestions="current.feedback.correct
            ? ['workspaceTutorWalkThrough', 'workspaceTutorCheckUnderstanding']
            : ['workspaceTutorExplainMistake', 'workspaceTutorWalkThrough', 'workspaceTutorCheckUnderstanding']"
          @denied="handleError($event, 'workspaceAiExplanationError')">
          <template #context>
            <span class="tutor-meta">{{ i18n.t('savedProgress', { position: current.position + 1, total: attempt.set.questionCount }) }}</span>
          </template>
        </TutorChat>
      </div>
    </template>
  </section>
</template>
