<script setup lang="ts">
import CitationSheet from '@/tutor/CitationSheet.vue'
import { provideCitationSheet } from '@/tutor/citations'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Download, Lock, Sparkles } from '@lucide/vue'
import { canLearn, type AttemptSummary, type CatalogSet, type PaidContent, type SavedQuestion } from '@testready/shared'
import AreaLayout from '@/app/AreaLayout.vue'
import BackLink from '@/ui/BackLink.vue'
import PageHeader from '@/ui/PageHeader.vue'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/ui/components/breadcrumb'
import {
  SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from '@/ui/components/sidebar'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { questionSpeech } from '@/ui/question/questionSpeech'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { Badge } from '@/ui/components/badge'
import ReadAloud from '@/tutor/ReadAloud.vue'
import { catalogImageUrl } from '@/app/catalogFiles'
import type { TextKey } from '@/i18n/messages'
import PracticeSetStart from './PracticeSetStart.vue'
import PaidBadge from '@/ui/PaidBadge.vue'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'
import { Button } from '@/ui/components/button'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import TutorConversation from '@/tutor/TutorConversation.vue'
import TutorDock from '@/tutor/TutorDock.vue'
import { useConversation } from '@/tutor/useConversation'
import { useI18nStore } from '@/i18n/store'
import { usePracticeAttempt } from './usePracticeAttempt'
import { domainIcons as domain } from '@/ui/domainIcons'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'

const route = useRoute()
const props = defineProps<{ historyOnly?: boolean }>()
const i18n = useI18nStore()
provideCitationSheet()
const attemptId = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const requestedSet = computed(() => typeof route.query.set === 'string' ? route.query.set : '')
const {
  account, canViewPractice, canSubmitPractice, canExplain, sets, setsCursor, history, attempt, slot, current, busy, loading, loadFailed, error, pending, retrying,
  reviewPosition, load, fail, start, change, answer, openReview, review, reviewRows, reviews, more, moreSets, retryLoad,
} = usePracticeAttempt({ attemptId, setSlug: requestedSet })
const questionStart = ref<HTMLElement | null>(null)
const tutorOpen = ref(false)
/** The Practice Tutor explains a practice set's question; a lesson's question has the lesson's tutor. */
const canExplainCurrent = computed(() => canExplain.value && !!current.value?.feedback && !current.value.lecture)
const conversation = useConversation({
  kind: 'practice',
  place: () => ({ attemptId: attempt.value!.id, questionId: current.value!.question.id }),
  onDenied: error => fail(error, 'workspaceAiExplanationError'),
})
// Another attempt or question has a tutor of its own.
watch(() => `${attempt.value?.id}:${current.value?.question.id}`, () => {
  conversation.changePlace()
  tutorOpen.value = false
})

function showTutor() {
  tutorOpen.value = true
  conversation.resume()
}
const offeredSets = computed(() => requestedSet.value ? sets.value.filter(set => set.slug === requestedSet.value) : sets.value)

const canUseBoards = computed(() => canLearn(account.value, 'learning.boards'))
/**
 * The practice sidebar lists My practice with the sets on offer, each resuming its unfinished attempt or opening the
 * set to start, and Records. It folds to icons while a question is in progress.
 */
const inProgress = computed(() => !!attemptId.value && attempt.value?.status === 'in_progress')
const onList = computed(() => !props.historyOnly && !attemptId.value && !requestedSet.value)
/** The learner's unfinished attempt at `set` among the loaded history, which its link resumes. */
const openAttempt = (set: CatalogSet) => history.value.attempts.find(row => row.status === 'in_progress' && row.canOpen && row.set?.slug === set.slug)
/** The paid set the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)

function setLink(set: CatalogSet) {
  const open = openAttempt(set)
  return open ? { name: 'my-practice', params: { id: open.id } } : { name: 'my-practice', query: { set: set.slug } }
}
const isCurrentSet = (set: CatalogSet) => requestedSet.value === set.slug || (!!attemptId.value && attempt.value?.set?.slug === set.slug)
const pageTitle = computed(() => attempt.value?.title ?? i18n.t(props.historyOnly ? 'mineRecords' : 'savedPracticeTitle'))
const modeLabels: Record<AttemptSummary['mode'], TextKey> = { exam: 'examMode', sequential: 'practiceModeSequential', random: 'practiceModeRandom', mistakes: 'practiceModeMistakes' }
/** A practice session may end once a question is answered; a lecture checkpoint asks every question. */
const canEnd = computed(() => !!attempt.value && !attempt.value.checkpoint && attempt.value.answered > 0 &&
  attempt.value.answered < attempt.value.questionCount)
const endOpen = ref(false)
/** The positions a completed attempt can review: those the learner answered. */
const reviewIndex = computed(() => reviewRows.value.findIndex(row => row.position === reviewPosition.value))
const nextReview = computed(() => reviewRows.value[reviewIndex.value + 1])
const previousReview = computed(() => reviewRows.value[reviewIndex.value - 1])
const { cursor: reviewCursor } = reviews
const spokenQuestion = computed(() => current.value && !current.value.feedback ? questionSpeech(current.value.question) : '')
/** An attempt's mode as the learner knows it: a lecture checkpoint, or how they chose to practise. */
const modeLabel = (row: AttemptSummary) => i18n.t(row.checkpoint ? 'practiceModeCheckpoint' : modeLabels[row.mode])
/** The set of a finished attempt among those on offer, whose mistakes the learner can retry. */
const retrySet = computed(() => {
  const slug = attempt.value?.set?.slug
  return slug && !attempt.value?.checkpoint ? sets.value.find(set => set.slug === slug) : undefined
})
const missedQuestions = computed(() => reviewRows.value.filter((question): question is SavedQuestion => question.state === 'available' && question.feedback?.correct === false))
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
watch(() => attempt.value?.position, (position, previous) => {
  if (position !== undefined && previous !== undefined) questionStart.value?.focus()
}, { flush: 'post' })

</script>

<template>
  <AreaLayout :label="i18n.t('savedPracticeTitle')" :collapsed="inProgress">
    <template #sidebar>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-if="canViewPractice">
              <SidebarMenuButton as-child :is-active="onList" :tooltip="i18n.t('savedPracticeTitle')" class="pointer-coarse:h-11">
                <RouterLink :to="{ name: 'my-practice' }" :aria-current="onList ? 'page' : undefined">
                  <domain.myPractice aria-hidden="true" /><span>{{ i18n.t('savedPracticeTitle') }}</span>
                </RouterLink>
              </SidebarMenuButton>
              <SidebarMenuSub v-if="sets.length">
                <SidebarMenuSubItem v-for="set in sets" :key="`${set.slug}:${set.version}`">
                  <SidebarMenuSubButton v-if="set.paid" as-child class="w-full pointer-coarse:h-11">
                    <button type="button" @click="paid = set.paid">
                      <span class="min-w-0 flex-1 truncate text-start" v-bind="i18n.content">{{ set.title }}</span>
                      <Lock role="img" :aria-label="i18n.t('paidContentBadge')" />
                    </button>
                  </SidebarMenuSubButton>
                  <SidebarMenuSubButton v-else as-child :is-active="isCurrentSet(set)" class="pointer-coarse:h-11">
                    <RouterLink :to="setLink(set)"><span v-bind="i18n.content">{{ set.title }}</span></RouterLink>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
                <SidebarMenuSubItem v-if="setsCursor">
                  <SidebarMenuSubButton as-child class="pointer-coarse:h-11">
                    <button type="button" :disabled="busy" @click="moreSets">{{ i18n.t('savedMore') }}</button>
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
    <section class="mx-auto w-full max-w-3xl space-y-6 has-[.tutor-dock]:max-w-none">
      <header class="grid gap-2">
        <BackLink v-if="attempt?.lecture && attempt.id === attemptId" :label="i18n.t('lectureBack')"
          :to="{ name: 'learning-lecture', params: { learningId: attempt.lecture.learningId, lectureId: attempt.lecture.id } }" />
        <BackLink v-else-if="attempt?.learning && attempt.id === attemptId" :label="i18n.t('learningRecords')"
          :to="{ name: 'learning-records', params: { learningId: attempt.learning.id } }" />
        <BackLink v-else-if="attemptId || requestedSet" :to="{ name: 'my-practice' }" :label="i18n.t(attemptId ? 'savedPracticeTitle' : 'savedAllSets')" />
        <PageHeader :title="pageTitle" />
      </header>

      <LoadingState v-if="loading || busy" :label="i18n.t(busy && attempt?.status === 'in_progress' ? 'savedSaving' : 'commonLoading')" />
      <WorkspaceNotice v-if="error" :text="i18n.t(error)">
        <Button v-if="pending" variant="outline" size="sm" :disabled="busy" @click="change()">{{ i18n.t('commonRetry') }}</Button>
        <Button v-else-if="loadFailed" variant="outline" size="sm" @click="retryLoad">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>

      <p v-if="!historyOnly && !canSubmitPractice" role="status" class="text-sm">{{ i18n.t('workspacePracticeReadOnly') }}</p>

      <template v-if="!attemptId && !loading">
        <p v-if="requestedSet && canViewPractice && !offeredSets.length && !loadFailed" role="status" class="text-sm">{{ i18n.t('savedSetUnavailable') }}</p>
        <PracticeSetStart v-if="requestedSet && canViewPractice && offeredSets[0]" :key="offeredSets[0].slug" :set="offeredSets[0]"
          :busy="busy" :can-start="!!canSubmitPractice" :retrying="retrying" @start="start" />
        <ul v-else-if="canViewPractice && !historyOnly && offeredSets.length" class="divide-y border-y">
          <li v-for="set in offeredSets" :key="`${set.slug}:${set.version}`" class="flex flex-wrap items-center justify-between gap-3 py-4">
            <div class="min-w-0">
              <h2 class="font-semibold" v-bind="i18n.content">{{ set.title }}</h2>
              <p class="text-sm text-muted-foreground">
                <span v-if="set.collectionTitle !== set.title" v-bind="i18n.content">{{ set.collectionTitle }} · </span>{{ i18n.t('catalogQuestionCount', set.questionCount) }}
              </p>
              <p v-if="set.requiresAiGrading" class="text-sm text-muted-foreground">{{ i18n.t('practiceRequiresAiGrading') }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <template v-if="set.paid">
                <PaidBadge />
                <Button variant="outline" @click="paid = set.paid">{{ i18n.t('practiceOpenSet') }}</Button>
              </template>
              <Badge v-if="!set.paid && set.mistakeCount" variant="outline">{{ i18n.t('practiceMistakeCount', { n: set.mistakeCount }) }}</Badge>
              <Button v-if="!set.paid" :variant="openAttempt(set) ? 'default' : 'outline'" as-child>
                <RouterLink :to="setLink(set)">{{ i18n.t(openAttempt(set) ? 'savedResume' : 'practiceOpenSet') }}</RouterLink>
              </Button>
            </div>
          </li>
        </ul>
        <Button v-if="canViewPractice && !historyOnly && !requestedSet && setsCursor" variant="link" class="justify-self-start px-0" :disabled="busy"
          @click="moreSets">{{ i18n.t('savedMore') }}</Button>
        <section class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-xl font-semibold">{{ i18n.t('savedHistory') }}</h2>
            <Button v-if="history.attempts.length" variant="link" as-child>
              <RouterLink :to="{ name: 'settings', hash: '#privacy-data' }"><Download aria-hidden="true" />{{ i18n.t('accountExport') }}</RouterLink>
            </Button>
          </div>
          <Empty v-if="shownAttempts.length === 0 && !loadFailed" class="border">
          <EmptyHeader>
            <EmptyMedia variant="icon"><domain.practiceRecords aria-hidden="true" /></EmptyMedia>
            <EmptyTitle>{{ i18n.t('savedEmpty') }}</EmptyTitle>
          </EmptyHeader>
        </Empty>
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
                  · <time :datetime="new Date(row.updatedAt).toISOString()">{{ i18n.d(row.updatedAt, 'date') }}</time>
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
        <template v-if="attempt.status === 'completed'">
          <p ref="summaryStart" tabindex="-1" class="scroll-mt-32 text-xl font-semibold outline-none sm:scroll-mt-20">{{ scoreText(attempt) }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <!-- The next step after misses: retry them, or for a checkpoint, make a Mistake board where the learning keeps its results. -->
            <Button v-if="retrySet && canSubmitPractice && attempt.answered > attempt.correct" :disabled="busy" @click="start({ ...retrySet, mode: 'mistakes' })">
              {{ i18n.t(retrying({ ...retrySet, mode: 'mistakes' }) ? 'commonRetry' : 'practiceRetryMistakes') }}
            </Button>
            <template v-if="attempt.learning">
              <Button v-if="canSubmitPractice && attempt.answered > attempt.correct" :disabled="busy" @click="start({ learningId: attempt.learning.id, mode: 'mistakes' })">
                {{ i18n.t('practiceRetryMistakes') }}
              </Button>
              <Button variant="outline" as-child>
                <RouterLink :to="{ name: 'learning-records', params: { learningId: attempt.learning.id } }">{{ i18n.t('learningRecords') }}</RouterLink>
              </Button>
            </template>
            <Button v-if="attempt.lecture && canUseBoards && attempt.answered > attempt.correct" as-child>
              <RouterLink :to="{ name: 'learning-records', params: { learningId: attempt.lecture.learningId } }">{{ i18n.t('learningMakeMistakeBoard') }}</RouterLink>
            </Button>
            <Button v-if="reviewPosition === null" variant="outline" :disabled="busy" @click="openReview">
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
                  <span class="line-clamp-2 min-w-0" v-bind="i18n.content">{{ missed.question.item.prompt }}</span>
                </button>
              </li>
            </ul>
          </section>
        </template>
        <p v-else ref="questionStart" tabindex="-1" class="scroll-mt-32 text-sm text-muted-foreground sm:scroll-mt-20">
          {{ modeLabel(attempt) }} · {{ i18n.t('savedProgress', { position: attempt.position + 1, total: attempt.questionCount }) }}
        </p>
        <p v-if="current?.lecture && attempt.learning" class="flex items-center gap-1.5 text-sm text-muted-foreground">
          <domain.lecture class="size-4" aria-hidden="true" />
          <span>{{ i18n.t('learningMistakeFromLesson') }} ·</span>
          <RouterLink class="underline-offset-2 hover:underline" v-bind="i18n.content"
            :to="{ name: 'learning-lecture', params: { learningId: attempt.learning.id, lectureId: current.lecture.id } }">{{ current.lecture.title }}</RouterLink>
        </p>
        <TutorDock v-if="slot" v-model:open="tutorOpen">
          <div class="space-y-5">
            <QuestionCard v-if="current"
              :key="current.question.id" :question="current.question"
              :question-number="current.position + 1" :response="current.response" :verdict="current.feedback"
              :locked="busy || pending !== null || !canSubmitPractice"
              :image-src="current.question.image && catalogImageUrl(current.question.image.id)"
              @submit="answer"
            >
              <template #actions>
                <ReadAloud v-if="spokenQuestion" compact :text="spokenQuestion" :locale="i18n.contentLocale" />
              </template>
            </QuestionCard>
            <WorkspaceNotice v-else :text="i18n.t('attemptQuestionUnavailable')" />
            <Button v-if="canExplainCurrent" variant="secondary"
              :aria-expanded="tutorOpen" @click="showTutor">
              <Sparkles aria-hidden="true" />{{ i18n.t('workspaceAiExplainQuestion') }}
            </Button>
            <div v-if="reviewPosition !== null && attempt.status === 'completed'" class="flex flex-wrap justify-between gap-2">
              <Button variant="outline" :disabled="busy || !previousReview" @click="previousReview && review(previousReview.position)">{{ i18n.t('practicePrevBtn') }}</Button>
              <Button variant="outline" :disabled="busy || !nextReview" @click="nextReview && review(nextReview.position)">{{ i18n.t('practiceNextBtn') }}</Button>
              <Button v-if="reviewCursor" variant="link" :disabled="busy" @click="reviews.more">{{ i18n.t('savedMore') }}</Button>
            </div>
            <div v-if="attempt.status === 'in_progress' && canSubmitPractice" ref="moveControls" class="flex scroll-mb-24 flex-wrap justify-between gap-2">
              <Button variant="outline" :disabled="busy || !!pending || attempt.position === 0" @click="change({ type: 'move', position: attempt.position - 1 })">{{ i18n.t('practicePrevBtn') }}</Button>
              <Button v-if="attempt.position < attempt.questionCount - 1" :disabled="busy || !!pending || (current !== null && !current.feedback)" @click="change({ type: 'move', position: attempt.position + 1 })">{{ i18n.t('practiceNextBtn') }}</Button>
              <Button v-else :disabled="busy || !!pending || attempt.answered !== attempt.questionCount" @click="change({ type: 'finish' })">{{ i18n.t('savedFinish') }}</Button>
            </div>
            <ConfirmAction v-if="attempt.status === 'in_progress' && canSubmitPractice && canEnd" v-model:open="endOpen"
              :title="i18n.t('practiceEndTitle')" :description="i18n.t('practiceEndDescription', { questions: i18n.t('practiceEndQuestions', { answered: attempt.answered }, attempt.questionCount) })"
              :confirm-label="i18n.t('practiceEnd')" :busy="busy" @confirm="done => { done(); change({ type: 'finish' }) }">
              <Button variant="ghost" class="self-start" :disabled="busy || !!pending">{{ i18n.t('practiceEnd') }}</Button>
            </ConfirmAction>
          </div>
          <template v-if="canExplainCurrent && current?.feedback" #tutor>
            <TutorConversation :conversation="conversation" can-ask first-request reportable prompt="learnPlaceholderAsk"
              :suggestions="current.feedback.correct
                ? ['workspaceTutorWalkThrough', 'workspaceTutorCheckUnderstanding']
                : ['workspaceTutorExplainMistake', 'workspaceTutorWalkThrough', 'workspaceTutorCheckUnderstanding']"
              @close="tutorOpen = false">
              <template #context>
                <span>{{ i18n.t('savedProgress', { position: current.position + 1, total: attempt.questionCount }) }}</span>
              </template>
            </TutorConversation>
          </template>
        </TutorDock>
      </template>
    </section>
    <CitationSheet />
    <PaidContentDialog v-model="paid" />
  </AreaLayout>
</template>
