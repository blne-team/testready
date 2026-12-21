<script setup lang="ts">
import { onMounted } from 'vue'
import { ChevronRight } from '@lucide/vue'
import { lectureFeedbackKindLabels as kindLabels } from '@/app/lectureFeedback'
import { managerLinks } from '@/app/navigation'
import { usePagedList } from '@/app/paging'
import { useI18nStore } from '@/i18n/store'
import { domainIcons as domain } from '@/ui/domainIcons'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { dataApi } from './api'

/**
 * Learners' feedback on the lectures of staff learnings, newest first, without who sent it: its kind, the lecture with
 * where in its lesson the learner was, and their words. Each lecture opens in its editor. Owner-only.
 */
const i18n = useI18nStore()
const { rows: feedback, cursor, task, load, more, retry } = usePagedList('feedback', dataApi.lectureFeedback)
onMounted(load)
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <PageHeader :title="i18n.t('lectureFeedbackTitle')" :description="i18n.t('lectureFeedbackIntro')" />
    <WorkspaceNotice v-if="task.message.value" tone="error" :text="i18n.t(task.message.value)">
      <Button variant="outline" size="sm" type="button" :disabled="task.busy.value" @click="retry">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <LoadingState v-if="!feedback && !task.message.value" />
    <Empty v-else-if="feedback && !feedback.length" class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><domain.lectureFeedback aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t('lectureFeedbackEmptyTitle') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t('lectureFeedbackEmpty') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
    <Card v-else-if="feedback" class="gap-0 py-0">
      <ul class="divide-y">
        <li v-for="item in feedback" :key="item.id" class="grid min-w-0 gap-2 p-4">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <Badge :variant="item.kind === 'error' ? 'destructive' : 'secondary'">{{ i18n.t(kindLabels[item.kind]) }}</Badge>
            <span class="text-muted-foreground tabular-nums">{{ i18n.d(item.createdAt, 'dateTime') }}</span>
          </div>
          <p class="flex min-w-0 flex-wrap items-center gap-x-1 text-sm wrap-anywhere">
            <span class="text-muted-foreground" v-bind="i18n.content">{{ item.learning.title }}</span>
            <ChevronRight class="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            <RouterLink :to="managerLinks.lectureEditor(item.learning.id, item.lecture.id)" class="font-medium underline-offset-4 hover:underline"
              v-bind="i18n.content">{{ item.lecture.title }}</RouterLink>
            <span class="text-muted-foreground">· {{ i18n.t('lectureFeedbackPlace', { revision: i18n.n(item.revision), page: i18n.n(item.page), step: i18n.n(item.step) }) }}</span>
          </p>
          <p class="text-sm whitespace-pre-wrap wrap-anywhere" dir="auto">{{ item.message }}</p>
        </li>
      </ul>
    </Card>
    <Button v-if="cursor" variant="outline" type="button" class="justify-self-start" :disabled="task.busy.value" @click="more">
      {{ i18n.t('lectureFeedbackMore') }}
    </Button>
  </section>
</template>
