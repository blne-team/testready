<script setup lang="ts">
import { computed, ref, toRef, useId, watch } from 'vue'
import { useRoute } from 'vue-router'
import { createReusableTemplate } from '@vueuse/core'
import { ChartColumn, ClipboardCheck, Download, Sparkles } from '@lucide/vue'
import { canLearn, hasPermission, practiceAnswerLimit, type CatalogSet } from '@testready/shared'
import AreaLayout from '@/app/AreaLayout.vue'
import PageHeader from '@/ui/PageHeader.vue'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/ui/components/breadcrumb'
import {
  SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from '@/ui/components/sidebar'
import QuestionCard from '@/ui/question/QuestionCard.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import TutorChat from '@/tutor/TutorChat.vue'
import SignInPrompt from '@/app/SignInPrompt.vue'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import { usePracticeAttempt } from './usePracticeAttempt'

const route = useRoute()
const props = defineProps<{ historyOnly?: boolean }>()
const i18n = useI18nStore()
const hostedSession = useHostedSession()
const attemptId = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const {
  account, canViewPractice, canSubmitPractice, canExplain, sets, history, attempt, current, busy, loading, loadFailed, error, pending, retryStart, reviewPosition,
  load, handleError, start, change, answer, review, more, retryLoad, tutor: tutorCommands,
} = usePracticeAttempt({ attemptId, historyOnly: toRef(() => !!props.historyOnly) })
const questionStart = ref<HTMLElement | null>(null)
const answerInput = ref<string | null>(null)
const tutorId = useId()
const tutor = ref<InstanceType<typeof TutorChat>>()
const displayQuestion = computed(() => current.value && {
  ...current.value.question,
  answer: current.value.feedback?.answer ?? '',
  analysis: current.value.feedback?.analysis ?? '',
})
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
function setLink(set: CatalogSet) {
  const open = history.value.attempts.find(row => row.status === 'in_progress' && row.canOpen && row.set.slug === set.slug)
  return open ? { name: 'my-practice', params: { id: open.id } } : { name: 'my-practice', query: { set: set.slug } }
}
const isCurrentSet = (set: CatalogSet) => requestedSet.value === set.slug || (!!attemptId.value && attempt.value?.set.slug === set.slug)
const pageTitle = computed(() => attempt.value?.set.title ?? i18n.t(props.historyOnly ? 'mineRecords' : 'savedPracticeTitle'))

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
        <ul v-if="canViewPractice && !historyOnly && offeredSets.length" class="divide-y border-y">
          <li v-for="set in offeredSets" :key="`${set.slug}:${set.version}`" class="flex flex-wrap items-center justify-between gap-3 py-4">
            <div>
              <h2 class="font-semibold" v-bind="i18n.content">{{ set.title }}</h2>
              <p class="text-sm text-muted-foreground">
                <span v-if="set.collectionTitle !== set.title" v-bind="i18n.content">{{ set.collectionTitle }} · </span>{{ i18n.t('catalogQuestionCount', { n: set.questionCount }) }}
              </p>
              <p v-if="set.requiresAiGrading" class="text-sm text-muted-foreground">{{ i18n.t('practiceRequiresAiGrading') }}</p>
            </div>
            <Button v-if="canSubmitPractice" :disabled="busy" @click="start(set)">{{ i18n.t(retryStart?.set === set ? 'savedRetry' : 'savedStart') }}</Button>
          </li>
        </ul>
        <section class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-xl font-semibold">{{ i18n.t('savedHistory') }}</h2>
            <Button v-if="history.attempts.length" variant="link" as-child>
              <RouterLink :to="{ name: 'settings', hash: '#privacy-data' }"><Download aria-hidden="true" />{{ i18n.t('practiceExport') }}</RouterLink>
            </Button>
          </div>
          <p v-if="history.attempts.length === 0 && !loadFailed" class="text-sm">{{ i18n.t('savedEmpty') }}</p>
          <ul class="divide-y">
            <li v-for="row in history.attempts" :key="row.id" class="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p class="font-medium" v-bind="i18n.content">{{ row.set.title }}</p>
                <p class="text-sm text-muted-foreground">
                  {{ row.status === 'completed' ? i18n.t('savedScore', { correct: row.correct, total: row.set.questionCount }) : i18n.t('savedAnswered', { answered: row.answered, total: row.set.questionCount }) }}
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <Button v-if="row.lecture" variant="ghost" as-child>
                  <RouterLink :to="{ name: 'learning-lecture', params: { learningId: row.lecture.learningId, lectureId: row.lecture.id } }">{{ i18n.t('lectureBack') }}</RouterLink>
                </Button>
                <Button v-if="row.canOpen" variant="outline" as-child>
                  <RouterLink :to="{ name: 'my-practice', params: { id: row.id } }">{{ i18n.t(row.status === 'completed' ? 'savedReview' : 'savedResume') }}</RouterLink>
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
          <p class="text-xl font-semibold">{{ i18n.t('savedScore', { correct: attempt.correct, total: attempt.set.questionCount }) }}</p>
          <div class="flex flex-wrap items-center gap-2">
            <Button v-if="reviewPosition === null" variant="outline" :disabled="busy" @click="review(0)">
              {{ i18n.t('savedReviewQuestions') }}
            </Button>
            <!-- A checkpoint's Mistake board is made where the learning keeps its checkpoint results. -->
            <Button v-if="attempt.lecture && canUseBoards && attempt.missedPositions.length" variant="outline" as-child>
              <RouterLink :to="{ name: 'learning-records', params: { learningId: attempt.lecture.learningId } }">
                {{ i18n.t('learningCheckpointResults') }}
              </RouterLink>
            </Button>
          </div>
          <div v-if="attempt.missedPositions.length" class="flex flex-wrap items-center gap-2">
            <h2 class="me-2 text-sm font-semibold">{{ i18n.t('savedMissed') }}</h2>
            <Button v-for="position in attempt.missedPositions" :key="position" :variant="reviewPosition === position ? 'secondary' : 'outline'"
              :disabled="busy" :aria-pressed="reviewPosition === position" @click="review(position)">
              {{ i18n.t('savedProgress', { position: position + 1, total: attempt.set.questionCount }) }}
            </Button>
          </div>
        </template>
        <p v-else ref="questionStart" tabindex="-1" class="scroll-mt-32 text-sm text-muted-foreground sm:scroll-mt-20">
          {{ i18n.t('savedProgress', { position: attempt.position + 1, total: attempt.set.questionCount }) }}
        </p>
        <div v-if="current && displayQuestion" class="hosted-tutor-layout">
          <div class="min-w-0 space-y-5">
            <QuestionCard
              :key="displayQuestion.id" :question="displayQuestion"
              :question-number="current.position + 1" :user-answer="current.feedback?.selected ?? answerInput"
              :is-correct="current.feedback?.correct ?? null" :submitted="current.feedback !== null" :ai-feedback="current.feedback?.aiFeedback"
              :locked="busy || pending !== null || !canSubmitPractice" :answer-max-length="practiceAnswerLimit"
              @select="answerInput = $event" @submit="answer"
            />
            <Button v-if="canExplain && current.feedback" variant="secondary"
              :aria-controls="tutorId" :aria-expanded="tutor?.isOpen ?? false"
              @click="tutor?.show($event.currentTarget as HTMLButtonElement)">
              <Sparkles aria-hidden="true" />{{ i18n.t('workspaceAiExplainQuestion') }}
            </Button>
            <div v-if="reviewPosition !== null && attempt.status === 'completed'" class="flex flex-wrap justify-between gap-2">
              <Button variant="outline" :disabled="busy || reviewPosition === 0" @click="review(reviewPosition - 1)">{{ i18n.t('practicePrevBtn') }}</Button>
              <Button variant="outline" :disabled="busy || reviewPosition >= attempt.set.questionCount - 1" @click="review(reviewPosition + 1)">{{ i18n.t('practiceNextBtn') }}</Button>
            </div>
            <div v-if="attempt.status === 'in_progress' && canSubmitPractice" class="flex flex-wrap justify-between gap-2">
              <Button variant="outline" :disabled="busy || !!pending || attempt.position === 0" @click="change({ type: 'move', position: attempt.position - 1 })">{{ i18n.t('practicePrevBtn') }}</Button>
              <Button v-if="attempt.position < attempt.set.questionCount - 1" :disabled="busy || !!pending || !current.feedback" @click="change({ type: 'move', position: attempt.position + 1 })">{{ i18n.t('practiceNextBtn') }}</Button>
              <Button v-else :disabled="busy || !!pending || attempt.answered !== attempt.set.questionCount" @click="change({ type: 'finish' })">{{ i18n.t('savedFinish') }}</Button>
            </div>
          </div>
          <TutorChat v-if="canExplain && current.feedback" :id="tutorId" ref="tutor"
            :key="`${account?.id}:${attempt.id}:${current.question.id}`"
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
  </DefinePage>

  <AreaLayout v-if="hostedSession.account" :label="i18n.t('navPractice')" :collapsed="inProgress">
    <template #sidebar>
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-if="practiceNav">
              <SidebarMenuButton as-child :is-active="onList" :tooltip="i18n.t('savedPracticeTitle')" class="pointer-coarse:h-11">
                <RouterLink :to="{ name: 'my-practice' }" :aria-current="onList ? 'page' : undefined">
                  <ClipboardCheck aria-hidden="true" /><span>{{ i18n.t('savedPracticeTitle') }}</span>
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
                  <ChartColumn aria-hidden="true" /><span>{{ i18n.t('mineRecords') }}</span>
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
          <template v-if="attemptId || requestedSet">
            <BreadcrumbItem class="max-md:hidden">
              <BreadcrumbLink as-child><RouterLink :to="{ name: 'my-practice' }">{{ i18n.t('savedPracticeTitle') }}</RouterLink></BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator class="max-md:hidden rtl:rotate-180" />
          </template>
          <BreadcrumbItem class="min-w-0">
            <BreadcrumbPage class="block truncate">{{ attemptId ? pageTitle : requestedSet ? offeredSets[0]?.title ?? i18n.t('savedPracticeTitle') : pageTitle }}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </template>
    <Page />
  </AreaLayout>
  <div v-else class="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-9"><Page /></div>
</template>
