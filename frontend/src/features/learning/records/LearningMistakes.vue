<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
import { responseText, solutionText, type LearningMistake } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/LoadingState.vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { domainIcons as domain } from '@/ui/domainIcons'
import { learning } from '../api'
import MistakeBoardButton from '../boards/MistakeBoardButton.vue'
import { useLearningAccess, useLearningOverview } from '../learningContext'
import { lectureRoute } from '../routes'
import { usePracticeStart } from '@/app/practiceHandoff'

/**
 * The learner's open mistakes in the learning: each question they last answered wrongly, in a lesson or a checkpoint,
 * where it came from, their answer and, with the answers grant, the correct answer. They practise the list as one
 * attempt or lay it out on a Mistake board.
 */
const overview = useLearningOverview()
const { canPractise, canUseBoards } = useLearningAccess()
const i18n = useI18nStore()
const mistakes = shallowRef<LearningMistake[]>()
const { busy: loading, message: loadError, run } = useRequestTask()
const practice = usePracticeStart()

function load() {
  return run(async signal => {
    const { mistakes: open } = await learning.mistakes(overview.value.id, signal)
    if (!signal.aborted) mistakes.value = open
  }, 'learningMistakesLoadError')
}
onMounted(load)

const answer = (mistake: LearningMistake) => responseText(mistake.question.item, mistake.response)
const solution = (mistake: LearningMistake) => mistake.key && [solutionText(mistake.key), mistake.key.explanation].filter(Boolean).join('\n\n')
</script>

<template>
  <section class="grid gap-3" aria-labelledby="open-mistakes">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 id="open-mistakes" class="flex items-center gap-2 text-lg font-semibold">
        {{ i18n.t('learningMistakesTitle') }}
        <Badge v-if="mistakes?.length" variant="outline">{{ i18n.t('practiceMistakeCount', { n: mistakes.length }) }}</Badge>
      </h2>
      <div v-if="mistakes?.length" class="flex flex-wrap gap-2">
        <Button v-if="canPractise" size="sm" class="pointer-coarse:h-11" :disabled="practice.busy.value" @click="practice.start({ learningId: overview.id, mode: 'mistakes' })">
          <Spinner v-if="practice.busy.value" /><domain.myPractice v-else aria-hidden="true" />{{ i18n.t('learningPractiseMistakes') }}
        </Button>
        <MistakeBoardButton v-if="canUseBoards" :learning-id="overview.id" :learning-title="overview.title" />
      </div>
    </div>
    <p class="text-sm text-muted-foreground">{{ i18n.t('learningMistakesIntro') }}</p>
    <WorkspaceNotice v-if="practice.message.value" :text="i18n.t(practice.message.value)" tone="error" />
    <LoadingState v-if="loading && !mistakes" />
    <WorkspaceNotice v-else-if="loadError" :text="i18n.t(loadError)" tone="error">
      <Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <p v-else-if="mistakes && !mistakes.length" class="text-sm text-muted-foreground">{{ i18n.t('learningNoMistakes') }}</p>
    <ul v-else-if="mistakes" class="divide-y rounded-lg border">
      <li v-for="mistake in mistakes" :key="`${mistake.lecture.id}:${mistake.source}:${mistake.question.id}`" class="grid gap-2 px-4 py-3">
        <RouterLink :to="lectureRoute(overview.id, mistake.lecture.id)"
          class="flex w-fit items-start gap-1.5 text-xs text-muted-foreground underline-offset-2 hover:underline">
          <domain.lecture v-if="mistake.source === 'lesson'" class="size-3.5 shrink-0" aria-hidden="true" /><domain.checkpoint v-else class="size-3.5 shrink-0" aria-hidden="true" />
          <span>{{ i18n.t(mistake.source === 'lesson' ? 'learningMistakeFromLesson' : 'learningMistakeFromCheckpoint') }} ·
            <span v-bind="i18n.content">{{ mistake.lecture.title }}</span></span>
        </RouterLink>
        <div class="text-sm wrap-anywhere" v-bind="i18n.content"><MarkdownText :text="mistake.question.item.prompt" /></div>
        <dl class="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
          <dt class="text-muted-foreground">{{ i18n.t('practiceReviewYourAnswer') }}</dt>
          <dd class="wrap-anywhere" v-bind="i18n.content"><MarkdownText :text="answer(mistake)" /></dd>
          <template v-if="solution(mistake)">
            <dt class="text-muted-foreground">{{ i18n.t('practiceReviewCorrectAnswer') }}</dt>
            <dd class="wrap-anywhere" v-bind="i18n.content"><MarkdownText :text="solution(mistake)!" /></dd>
          </template>
          <template v-if="mistake.aiFeedback">
            <dt class="text-muted-foreground">{{ i18n.t('practiceAiFeedback') }}</dt>
            <dd class="wrap-anywhere">{{ mistake.aiFeedback }}</dd>
          </template>
        </dl>
      </li>
    </ul>
  </section>
</template>
