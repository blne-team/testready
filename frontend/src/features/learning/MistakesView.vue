<script setup lang="ts">
import { onMounted } from 'vue'
import { responseText, solutionText, type LearningMistake } from '@testready/shared'
import { questionImageUrl, useAttemptStart } from '@/app/attempts'
import { usePagedList } from '@/app/paging'
import PagedRows from '@/app/PagedRows.vue'
import PageFrame from '@/ui/PageFrame.vue'
import RowList from '@/ui/RowList.vue'
import { learningTrail } from '@/app/courses'
import { useI18nStore } from '@/i18n/store'
import { domainIcons as domain } from '@/ui/domainIcons'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { useLearning } from './learningContext'
import { placeOf } from './outline'
import { studyApi } from './studyApi'
import ContentName from '@/ui/ContentName.vue'

/** What the learner last got wrong in a learning's lessons and checkpoints, to look at and to practise as one attempt. */
const { overview } = useLearning()
const i18n = useI18nStore()
const learningId = overview.value.id
const mistakes = usePagedList('items', (cursor, signal) => studyApi.mistakes(learningId, cursor, signal), { idOf: ({ source, lecture, question }) => `${source}:${lecture.id}:${question.id}` })
onMounted(mistakes.load)
const { busy, message, start } = useAttemptStart()
const sources = {
  lesson: { icon: domain.lecture, label: 'learningMistakeFromLesson' }, checkpoint: { icon: domain.checkpoint, label: 'learningMistakeFromCheckpoint' },
} as const satisfies Record<LearningMistake['source'], unknown>
const solution = ({ key }: LearningMistake) => key && [solutionText(key), key.explanation].filter(Boolean).join('\n\n')
</script>

<template>
  <PageFrame width="reading" :trail="learningTrail(placeOf(overview), i18n.t)" :title="i18n.t('learningMistakesTitle')" :description="i18n.t('learningMistakesIntro')">
    <template #actions>
      <Button v-if="mistakes.rows.value?.length" :disabled="busy" @click="start({ kind: 'mistakes', learningId })">
        <Spinner v-if="busy" /><domain.myPractice v-else aria-hidden="true" />{{ i18n.t('learningPractiseMistakes') }}
      </Button>
    </template>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <PagedRows v-slot="{ rows }" :list="mistakes" :empty="{ title: 'learningNoMistakes' }">
      <RowList>
        <li v-for="mistake in rows" :key="`${mistake.source}:${mistake.lecture.id}:${mistake.question.id}`" class="grid gap-3 px-4 py-5">
          <RouterLink :to="{ name: 'lecture', params: { lectureId: mistake.lecture.id } }" class="flex w-fit items-start gap-1.5 text-sm text-muted-foreground underline-offset-2 hover:underline">
            <component :is="sources[mistake.source].icon" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{{ i18n.t(sources[mistake.source].label) }} · <ContentName>{{ mistake.lecture.title }}</ContentName></span>
          </RouterLink>
          <MarkdownText class="font-medium wrap-anywhere" :text="mistake.question.item.prompt" v-bind="i18n.content" />
          <img v-if="mistake.question.image" :src="questionImageUrl(mistake.question.image.id)" :alt="mistake.question.image.description" loading="lazy"
            class="max-h-72 w-auto max-w-full justify-self-start rounded-lg border bg-figure-backdrop object-contain" v-bind="i18n.content">
          <dl class="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <dt class="text-muted-foreground">{{ i18n.t('practiceReviewYourAnswer') }}</dt>
            <dd class="wrap-anywhere text-destructive"><MarkdownText :text="responseText(mistake.question.item, mistake.response)" v-bind="i18n.content" /></dd>
            <template v-if="solution(mistake)">
              <dt class="text-muted-foreground">{{ i18n.t('practiceReviewCorrectAnswer') }}</dt>
              <dd class="wrap-anywhere"><MarkdownText :text="solution(mistake)!" v-bind="i18n.content" /></dd>
            </template>
            <template v-if="mistake.aiFeedback">
              <dt class="text-muted-foreground">{{ i18n.t('practiceAiFeedback') }}</dt>
              <dd class="wrap-anywhere"><MarkdownText :text="mistake.aiFeedback" v-bind="i18n.content" /></dd>
            </template>
          </dl>
        </li>
      </RowList>
    </PagedRows>
  </PageFrame>
</template>
