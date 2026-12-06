<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Plus } from '@lucide/vue'
import type { ExamSetChoice, ExamSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { manager } from './api'
import ExamEditor from './ExamEditor.vue'
import { useManagerRoute } from './useManagerRoute'
import { withSavedRow } from './savedRow'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ published: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const { param } = useManagerRoute()
const selected = param('exam')
const { busy, message, run } = useRequestTask()
const exams = ref<ExamSummary[]>()
const sets = ref<ExamSetChoice[]>([])
const created = ref('')

function load() {
  return run(async signal => {
    const result = await manager(signal).exams(props.collectionId)
    if (signal.aborted) return
    exams.value = result.exams
    sets.value = result.sets
  }, 'requestLoadFailed')
}

function saved(exam: ExamSummary) {
  if (selected.value === 'new') created.value = exam.id
  if (exams.value) exams.value = withSavedRow(exams.value, exam, i18n.locale)
}

function published(exam: ExamSummary) {
  saved(exam)
  emit('published')
}

onMounted(load)
const link = (id: string) => ({ query: { ...route.query, exam: id } })
</script>

<template>
  <ExamEditor v-if="selected && exams && (selected !== 'new' || canWrite)" :key="selected === created ? 'new' : selected"
    :collection-id="collectionId" :exam-id="selected" :sets="sets" :can-write="canWrite" :can-publish="canPublish"
    @saved="saved" @refresh="load()" @published="published" />
  <Card v-else>
    <CardHeader>
      <CardTitle>{{ i18n.t('navExams') }}</CardTitle>
      <CardDescription class="max-sm:col-span-2">{{ i18n.t('managerExamsHint') }}</CardDescription>
      <CardAction v-if="canWrite" class="max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start max-sm:pt-2">
        <Button as-child><RouterLink :to="link('new')"><Plus aria-hidden="true" />{{ i18n.t('managerExamNew') }}</RouterLink></Button>
      </CardAction>
    </CardHeader>
    <CardContent>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button variant="outline" size="sm" :disabled="busy" @click="load()">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <div v-else-if="!exams" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
        <Skeleton v-for="n in 2" :key="n" class="h-12 w-full" />
      </div>
      <ul v-else-if="exams.length" class="divide-y border-y">
        <li v-for="exam in exams" :key="exam.id" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div class="min-w-0 space-y-1">
            <RouterLink :to="link(exam.id)" class="font-medium wrap-anywhere underline-offset-4 hover:underline" v-bind="i18n.content">{{ exam.title }}</RouterLink>
            <ul class="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
              <li>{{ i18n.t('catalogQuestionCount', { n: exam.questionCount }) }}</li>
              <li>{{ i18n.t('examMinutes', { n: exam.minutes }) }}</li>
            </ul>
          </div>
          <PublicationBadge :revision="exam.revision" :published-revision="exam.publishedRevision" />
        </li>
      </ul>
      <Empty v-else>
        <EmptyHeader>
          <EmptyMedia variant="icon"><domain.exam aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('managerExamEmpty') }}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
