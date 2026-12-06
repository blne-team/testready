<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { createReusableTemplate } from '@vueuse/core'
import { Download, Sparkles } from '@lucide/vue'
import { canLearn, hasPermission, practiceAnswerLimit, type AttemptMode, type AttemptSummary, type CatalogSet } from '@testready/shared'
import AreaLayout from '@/app/AreaLayout.vue'
import PageHeader from '@/ui/PageHeader.vue'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/ui/components/breadcrumb'
import {
  SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from '@/ui/components/sidebar'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { savedQuestionDisplay } from '@/ui/question/savedQuestion'
import { questionSpeech } from '@/ui/question/questionSpeech'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { Badge } from '@/ui/components/badge'
import ReadAloud from '@/tutor/ReadAloud.vue'
import { catalogImageUrl } from '@/app/catalogImages'
import type { MessageKey } from '@/i18n/messages'
import PracticeSetStart from './PracticeSetStart.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import TutorChat from '@/tutor/TutorChat.vue'
import SignInPrompt from '@/app/SignInPrompt.vue'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import { usePracticeAttempt } from './usePracticeAttempt'
import { domainIcons as domain } from '@/ui/domainIcons'

const route = useRoute()
const props = defineProps<{ historyOnly?: boolean }>()
const i18n = useI18nStore()
const hostedSession = useHostedSession()
const attemptId = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const {
  account, canViewPractice, canSubmitPractice, canExplain, sets, history, attempt, current, busy, loading, loadFailed, error, pending, retryStart, reviewPosition,
  load, fail, start, change, answer, review, more, retryLoad, tutor: tutorCommands,
} = usePracticeAttempt({ attemptId })
const questionStart = ref<HTMLElement | null>(null)
const answerInput = ref<string | null>(null)
const tutorId = useId()
const tutor = ref<InstanceType<typeof TutorChat>>()
const displayQuestion = computed(() => current.value && savedQuestionDisplay(current.value))
const requestedSet = computed(() => typeof route.query.set === 'string' ? route.query.set : '')
const offeredSets = computed(() => requestedSet.value ? sets.value.filter(set => set.slug === requestedSet.value) : sets.value)

/**
 * The practice sidebar: My practice with the sets on offer, each resuming its unfinished attempt or opening the set to
 * start, and Records. It folds to icons while a question is in progress.
 */
const [DefinePage, Page] = createReusableTemplate()
const practiceNav = computed(() => !!hostedSession.account && hasPermission(hostedSession.account, 'practice.view'))
const canUseBoards = computed(() => !!hostedSession.account && canLearn(hostedSession.account, 'learning.boards'))
const inProgress = computed(() => !!attemptId.value && attempt.value?.status === 'in_progress')
const onList = computed(() => !props.historyOnly && !attemptId.value && !requestedSet.value)
/** The learner's unfinished attempt at `set` among the loaded history, which its link resumes. */
const openAttempt = (set: CatalogSet) => history.value.attempts.find(row => row.status === 'in_progress' && row.canOpen && row.set?.slug === set.slug)
function setLink(set: CatalogSet) {
  const open = openAttempt(set)
  return open ? { name: 'my-practice', params: { id: open.id } } : { name: 'my-practice', query: { set: set.slug } }
}
const isCurrentSet = (set: CatalogSet) => requestedSet.value === set.slug || (!!attemptId.value && attempt.value?.set?.slug === set.slug)
const pageTitle = computed(() => attempt.value?.title ?? i18n.t(props.historyOnly ? 'mineRecords' : 'savedPracticeTitle'))
const modeLabels: Record<AttemptMode, MessageKey> = { exam: 'examMode', sequential: 'practiceModeSequential', random: 'practiceModeRandom', mistakes: 'practiceModeMistakes' }
/** A practice session may end once a question is answered; a lecture checkpoint asks every question. */
const canEnd = computed(() => !!attempt.value && !attempt.value.checkpoint && attempt.value.answered > 0 &&
  attempt.value.answered < attempt.value.questionCount)
const endOpen = ref(false)
/** The positions a completed attempt can review: those the learner answered. */
const reviewable = computed(() => new Set(attempt.value?.reviewQuestions?.map(question => question.position) ?? []))
const spokenQuestion = computed(() => current.value && !current.value.feedback
  ? questionSpeech(current.value.question, { A: i18n.t('workspaceTrue'), B: i18n.t('workspaceFalse') }) : '')
/** An attempt's mode as the learner knows it: a lecture checkpoint, or how they chose to practise. */
const modeLabel = (row: AttemptSummary) => i18n.t(row.checkpoint ? 'practiceModeCheckpoint' : modeLabels[row.mode])
/** The set of a finished attempt among those on offer, whose mistakes the learner can retry. */
const retrySet = computed(() => {
  const slug = attempt.value?.set?.slug
  return slug && !attempt.value?.checkpoint ? sets.value.find(set => set.slug === slug) : undefined
})
const missedQuestions = computed(() => attempt.value?.reviewQuestions?.filter(question => question.feedback && !question.feedback.correct) ?? [])
/** On a set's page, the attempts at that set; elsewhere, all of them. */
const shownAttempts = computed(() => requestedSet.value ? history.value.attempts.filter(row => row.set?.slug === requestedSet.value) : history.value.attempts)
const summaryStart = ref<HTMLElement | null>(null)
const moveControls = ref<HTMLElement | null>(null)
watch(() => attempt.value?.status, (status, previous) => {
  if (status !== 'completed' || previous !== 'in_progress') return
  void nextTick(() => {
    window.scrollTo({ top: 0 })
    summaryStart.value?.focus({ preventScroll: true })
  })
})
// After an answer, bring its feedback's next step into view, which a phone otherwise leaves below the fold.
watch(() => current.value?.feedback, (feedback, previous) => {
  if (feedback && !previous && attempt.value?.status === 'in_progress') void nextTick(() => moveControls.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
})
const scoreText = (row: AttemptSummary) => row.mode !== 'exam' && row.answered < row.questionCount
  ? i18n.t('practiceScoreOfAnswered', { correct: row.correct, answered: row.answered, total: row.questionCount })
  : i18n.t('savedScore', { correct: row.correct, total: row.questionCount })
const attemptLink = (row: AttemptSummary) => row.mode === 'exam'
  ? { name: 'exam-attempt', params: { examId: row.exam.id, attemptId: row.id } }
  : { name: 'my-practice', params: { id: row.id } }

watch([attemptId, () => props.historyOnly], () => void load(), { immediate: true })
watch(() => current.value?.question.id, () => { answerInput.value = null }, { flush: 'sync' })
watch(() => attempt.value?.position, (position, previous) => {
  if (position !== undefined && previous !== undefined) questionStart.value?.focus()
}, { flush: 'post' })

</script>

<template>
  <DefinePage>
    <section class="mx-auto w-full max-w-3xl space-y-6" :class="{ 'lg:max-w-none': tutor?.isOpen }">
      <header>
        <Button v-if="attemptId || requestedSet" variant="link" class="h-auto px-0" as-child>
          <RouterLink :to="{ name: 'my-practice' }">{{ i18n.t(attemptId ? 'savedPracticeTitle' : 'savedAllSets') }}</RouterLink>
        </Button>
        <PageHeader :title="pageTitle" />
      </header>

      <p v-if="loading || busy" role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner aria-hidden="true" />{{ i18n.t(busy && attempt?.status === 'in_progress' ? 'savedSaving' : 'savedLoading') }}
      </p>
      <WorkspaceNotice v-if="error" :text="i18n.t(error)">
        <Button v-if="pending" variant="outline" size="sm" :disabled="busy" @click="change()">{{ i18n.t('savedRetry') }}</Button>
        <Button v-else-if="loadFailed" variant="outline" size="sm" @click="retryLoad">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>

      <div v-if="!account && !loading && !loadFailed" class="space-y-4 border-t pt-5">
        <SignInPrompt prompt="savedPracticeGuest" />
      </div>

      <p v-if="account && !historyOnly && !canViewPractice" role="status" class="text-sm">{{ i18n.t('workspacePageDenied') }}</p>
      <p v-else-if="account && !historyOnly && !canSubmitPractice" role="status" class="text-sm">{{ i18n.t('workspacePracticeReadOnly') }}</p>

      <template v-if="account && !attemptId && !loading">
        <p v-if="requestedSet && canViewPractice && !offeredSets.length && !loadFailed" role="status" class="text-sm">{{ i18n.t('savedSetUnavailable') }}</p>
        <PracticeSetStart v-if="requestedSet && canViewPractice && offeredSets[0]" :key="offeredSets[0].slug" :set="offeredSets[0]"
          :busy="busy" :can-start="!!canSubmitPractice" :retrying="retryStart?.set === offeredSets[0]" @start="start(offeredSets[0], $event)" />
        <ul v-else-if="canViewPractice && !historyOnly && offeredSets.length" class="divide-y border-y">
          <li v-for="set in offeredSets" :key="`${set.slug}:${set.version}`" class="flex flex-wrap items-center justify-between gap-3 py-4">
            <div class="min-w-0">
              <h2 class="font-semibold" v-bind="i18n.content">{{ set.title }}</h2>
              <p class="text-sm text-muted-foreground">
                <span v-if="set.collectionTitle !== set.title" v-bind="i18n.content">{{ set.collectionTitle }} · </span>{{ i18n.t('catalogQuestionCount', { n: set.questionCount }) }}
              </p>
              <p v-if="set.requiresAiGrading" class="text-sm text-muted-foreground">{{ i18n.t('practiceRequiresAiGrading') }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Badge v-if="set.mistakeCount" variant="outline">{{ i18n.t('practiceMistakeCount', { n: set.mistakeCount }) }}</Badge>
              <Button :variant="openAttempt(set) ? 'default' : 'outline'" as-child>
                <RouterLink :to="setLink(set)">{{ i18n.t(openAttempt(set) ? 'savedResume' : 'practiceOpenSet') }}</RouterLink>
              </Button>
            </div>
          </li>
        </ul>
        <section class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-xl font-semibold">{{ i18n.t('savedHistory') }}</h2>
            <Button v-if="history.attempts.length" variant="link" as-child>
              <RouterLink :to="{ name: 'settings', hash: '#privacy-data' }"><Download aria-hidden="true" />{{ i18n.t('practiceExport') }}</RouterLink>
            </Button>
          </div>
          <p v-if="shownAttempts.length === 0 && !loadFailed" class="text-sm">{{ i18n.t('savedEmpty') }}</p>
          <ul class="divide-y">
            <li v-for="row in shownAttempts" :key="row.id" class="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p class="font-medium" v-bind="i18n.content">{{ row.title }}</p>
                <p class="text-sm text-muted-foreground">
                  {{ modeLabel(row) }} ·
                  {{ row.status === 'completed' ? scoreText(row) : i18n.t('savedAnswered', { answered: row.answered, total: row.questionCount }) }}
                  <template v-if="row.status === 'completed' && row.exam?.passed != null">
                    · {{ i18n.t(row.exam.passed ? 'examPassed' : 'examFailed') }}
                  </template>
                  · <time :datetime="new Date(row.updatedAt).toISOString()">{{ i18n.formatDate(row.updatedAt) }}</time>
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <Button v-if="row.lecture" variant="ghost" as-child>
                  <RouterLink :to="{ name: 'learning-lecture', params: { learningId: row.lecture.learningId, lectureId: row.lecture.id } }">{{ i18n.t('lectureBack') }}</RouterLink>
                </Button>
                <Button v-if="row.canOpen" variant="outline" as-child>
                  <RouterLink :to="attemptLink(row)">{{ i18n.t(row.status === 'completed' ? 'savedReview' : 'savedResume') }}</RouterLink>
                </Button>
                <span v-else class="text-sm text-muted-foreground">{{ i18n.t('savedMissing') }}</span>
              </div>
            </li>
          </ul>
          <Button v-if="history.nextCursor" variant="link" class="px-0" :disabled="busy" @click="more">{{ i18n.t('savedMore') }}</Button>
        </section>
      </template>

      <template v-if="attempt && attempt.id === attemptId">
        <Button v-if="attempt.lecture" variant="link" class="h-auto self-start px-0" as-child>
          <RouterLink :to="{ name: 'learning-lecture', params: { learningId: attempt.lecture.learningId, lectureId: attempt.lecture.id } }">{{ i18n.t('lectureBack') }}</RouterLink>
        </Button>
        <template v-if="attempt.status === 'completed'">
          <p ref="summaryStart" tabindex="-1" class="scroll-mt-32 text-xl font-semibold outline-none sm:scroll-mt-20">{{ scoreText(attempt) }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <!-- The next step after misses: retry them, or for a checkpoint, make a Mistake board where the learning keeps its results. -->
            <Button v-if="retrySet && canSubmitPractice && attempt.missedPositions.length" :disabled="busy" @click="start(retrySet, { mode: 'mistakes' })">
              {{ i18n.t(retryStart?.set === retrySet ? 'savedRetry' : 'practiceRetryMistakes') }}
            </Button>
            <Button v-if="attempt.lecture && canUseBoards && attempt.missedPositions.length" as-child>
              <RouterLink :to="{ name: 'learning-records', params: { learningId: attempt.lecture.learningId } }">{{ i18n.t('learningMakeMistakeBoard') }}</RouterLink>
            </Button>
            <Button v-if="reviewPosition === null" variant="outline" :disabled="busy" @click="review(0)">
              {{ i18n.t('savedReviewQuestions') }}
            </Button>
            <Button v-if="attempt.set && !attempt.checkpoint && canSubmitPractice" variant="outline" as-child>
              <RouterLink :to="{ name: 'my-practice', query: { set: attempt.set.slug } }">{{ i18n.t('practiceAgain') }}</RouterLink>
            </Button>
          </div>
          <section v-if="missedQuestions.length" class="space-y-2">
            <h2 class="text-sm font-semibold">{{ i18n.t('savedMissed') }}</h2>
            <ul class="divide-y rounded-lg border">
              <li v-for="missed in missedQuestions" :key="missed.position">
                <button type="button" class="flex w-full items-baseline gap-3 p-3 text-start text-sm hover:bg-accent disabled:opacity-60"
                  :disabled="busy" :aria-pressed="reviewPosition === missed.position" @click="review(missed.position)">
                  <span class="shrink-0 tabular-nums text-muted-foreground">{{ missed.position + 1 }}</span>
                  <span class="line-clamp-2 min-w-0" v-bind="i18n.content">{{ missed.question.stem }}</span>
                </button>
              </li>
            </ul>
          </section>
        </template>
        <p v-else ref="questionStart" tabindex="-1" class="scroll-mt-32 text-sm text-muted-foreground sm:scroll-mt-20">
          {{ modeLabel(attempt) }} · {{ i18n.t('savedProgress', { position: attempt.position + 1, total: attempt.questionCount }) }}
        </p>
        <div v-if="current && displayQuestion" class="hosted-tutor-layout">
          <div class="min-w-0 space-y-5">
            <QuestionCard
              :key="displayQuestion.id" :question="displayQuestion"
              :question-number="current.position + 1" :user-answer="current.selected ?? answerInput"
              :is-correct="current.feedback?.correct ?? null" :submitted="current.feedback !== null" :ai-feedback="current.feedback?.aiFeedback"
              :locked="busy || pending !== null || !canSubmitPractice" :answer-max-length="practiceAnswerLimit"
              :image-src="displayQuestion.image && catalogImageUrl(displayQuestion.image.id)"
              @select="answerInput = $event" @submit="answer"
            >
              <template #actions>
                <ReadAloud v-if="spokenQuestion" compact :text="spokenQuestion" :locale="i18n.contentLocale" />
              </template>
            </QuestionCard>
            <Button v-if="canExplain && current.feedback" variant="secondary"
              :aria-controls="tutorId" :aria-expanded="tutor?.isOpen ?? false"
              @click="tutor?.show($event.currentTarget as HTMLButtonElement)">
              <Sparkles aria-hidden="true" />{{ i18n.t('workspaceAiExplainQuestion') }}
            </Button>
            <div v-if="reviewPosition !== null && attempt.status === 'completed'" class="flex flex-wrap justify-between gap-2">
              <Button variant="outline" :disabled="busy || reviewPosition === 0" @click="review(reviewPosition - 1)">{{ i18n.t('practicePrevBtn') }}</Button>
              <Button variant="outline" :disabled="busy || !reviewable.has(reviewPosition + 1)" @click="review(reviewPosition + 1)">{{ i18n.t('practiceNextBtn') }}</Button>
            </div>
            <div v-if="attempt.status === 'in_progress' && canSubmitPractice" ref="moveControls" class="flex scroll-mb-24 flex-wrap justify-between gap-2">
              <Button variant="outline" :disabled="busy || !!pending || attempt.position === 0" @click="change({ type: 'move', position: attempt.position - 1 })">{{ i18n.t('practicePrevBtn') }}</Button>
              <Button v-if="attempt.position < attempt.questionCount - 1" :disabled="busy || !!pending || !current.feedback" @click="change({ type: 'move', position: attempt.position + 1 })">{{ i18n.t('practiceNextBtn') }}</Button>
              <Button v-else :disabled="busy || !!pending || attempt.answered !== attempt.questionCount" @click="change({ type: 'finish' })">{{ i18n.t('savedFinish') }}</Button>
            </div>
            <ConfirmAction v-if="attempt.status === 'in_progress' && canSubmitPractice && canEnd" v-model:open="endOpen"
              :title="i18n.t('practiceEndTitle')" :description="i18n.t('practiceEndDescription', { answered: attempt.answered, total: attempt.questionCount })"
              :confirm-label="i18n.t('practiceEnd')" :busy="busy" @confirm="done => { done(); change({ type: 'finish' }) }">
              <Button variant="ghost" class="self-start" :disabled="busy || !!pending">{{ i18n.t('practiceEnd') }}</Button>
            </ConfirmAction>
          </div>
          <TutorChat v-if="canExplain && current.feedback" :id="tutorId" ref="tutor"
            :key="`${account?.id}:${attempt.id}:${current.question.id}`"
            :request="tutorCommands.request" :load-history="tutorCommands.loadHistory" :report="tutorCommands.report"
            :suggestions="current.feedback.correct
              ? ['workspaceTutorWalkThrough', 'workspaceTutorCheckUnderstanding']
              : ['workspaceTutorExplainMistake', 'workspaceTutorWalkThrough', 'workspaceTutorCheckUnderstanding']"
            @denied="fail($event, 'workspaceAiExplanationError')">
            <template #context>
              <span class="tutor-meta">{{ i18n.t('savedProgress', { position: current.position + 1, total: attempt.questionCount }) }}</span>
            </template>
          </TutorChat>
        </div>
      </template>
    </section>
  </DefinePage>

  <AreaLayout v-if="hostedSession.account" :label="i18n.t('navPractice')" :collapsed="inProgress">
    <template #sidebar>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-if="practiceNav">
              <SidebarMenuButton as-child :is-active="onList" :tooltip="i18n.t('savedPracticeTitle')" class="pointer-coarse:h-11">
                <RouterLink :to="{ name: 'my-practice' }" :aria-current="onList ? 'page' : undefined">
                  <domain.myPractice aria-hidden="true" /><span>{{ i18n.t('savedPracticeTitle') }}</span>
                </RouterLink>
              </SidebarMenuButton>
              <SidebarMenuSub v-if="sets.length">
                <SidebarMenuSubItem v-for="set in sets" :key="`${set.slug}:${set.version}`">
                  <SidebarMenuSubButton as-child :is-active="isCurrentSet(set)" class="pointer-coarse:h-11">
                    <RouterLink :to="setLink(set)"><span v-bind="i18n.content">{{ set.title }}</span></RouterLink>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              </SidebarMenuSub>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton as-child :is-active="!!historyOnly" :tooltip="i18n.t('mineRecords')" class="pointer-coarse:h-11">
                <RouterLink :to="{ name: 'practice-records' }" :aria-current="historyOnly ? 'page' : undefined">
                  <domain.practiceRecords aria-hidden="true" /><span>{{ i18n.t('mineRecords') }}</span>
                </RouterLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </template>
    <template #toolbar>
      <Breadcrumb>
        <BreadcrumbList class="flex-nowrap">
          <template v-if="attempt?.lecture && attempt.id === attemptId">
            <BreadcrumbItem class="max-md:hidden min-w-0">
              <BreadcrumbLink as-child>
                <RouterLink class="block truncate" :to="{ name: 'learning-lecture', params: { learningId: attempt.lecture.learningId, lectureId: attempt.lecture.id } }" v-bind="i18n.content">{{ attempt.lecture.title }}</RouterLink>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator class="max-md:hidden rtl:rotate-180" />
          </template>
          <template v-else-if="attemptId || requestedSet">
            <BreadcrumbItem class="max-md:hidden">
              <BreadcrumbLink as-child><RouterLink :to="{ name: 'my-practice' }">{{ i18n.t('savedPracticeTitle') }}</RouterLink></BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator class="max-md:hidden rtl:rotate-180" />
          </template>
          <BreadcrumbItem class="min-w-0">
            <BreadcrumbPage class="block truncate">{{ attempt?.checkpoint && attempt.id === attemptId ? i18n.t('practiceModeCheckpoint') : attemptId ? pageTitle : requestedSet ? offeredSets[0]?.title ?? i18n.t('savedPracticeTitle') : pageTitle }}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </template>
    <Page />
  </AreaLayout>
  <div v-else class="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-9"><Page /></div>
</template>
