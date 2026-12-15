<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Plus } from '@lucide/vue'
import type { ExamSetChoice, ExamSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import { managerApi } from './api'
import ExamEditor from './ExamEditor.vue'
import { useCollectionItem } from './collectionItem'
import { byTitle, withSavedRow } from './savedRow'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ published: [] }>()
const i18n = useI18nStore()
const { selected, link } = useCollectionItem('exams')
const { busy, message, run } = useRequestTask()
const exams = ref<ExamSummary[]>()
const sets = ref<ExamSetChoice[]>([])
const created = ref('')

function load() {
  return run(async signal => {
    const result = await managerApi.exams(props.collectionId, signal)
    if (signal.aborted) return
    exams.value = result.exams
    sets.value = result.sets
  }, 'requestLoadFailed')
}

function saved(exam: ExamSummary) {
  if (selected.value === 'new') created.value = exam.id
  if (exams.value) exams.value = withSavedRow(exams.value, exam, i18n.locale, byTitle)
}

function published(exam: ExamSummary) {
  saved(exam)
  emit('published')
}

onMounted(load)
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
        <Button variant="outline" size="sm" :disabled="busy" @click="load()">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <LoadingState v-else-if="!exams" />
      <Table v-else-if="exams.length" :aria-label="i18n.t('navExams')">
        <TableHeader>
          <TableRow>
            <TableHead>{{ i18n.t('examTitleLabel') }}</TableHead>
            <TableHead class="text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="exam in exams" :key="exam.id">
            <TableCell class="font-medium whitespace-normal">
              <RouterLink :to="link(exam.id)" class="underline-offset-4 hover:underline"><bdi v-bind="i18n.content">{{ exam.title }}</bdi></RouterLink>
              <div class="text-xs font-normal text-muted-foreground">
                {{ i18n.t('catalogQuestionCount', exam.questionCount) }} · {{ i18n.formatMinutes(exam.minutes) }}
              </div>
            </TableCell>
            <TableCell class="text-end"><PublicationBadge :revision="exam.revision" :published-revision="exam.publishedRevision" /></TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Empty v-else>
        <EmptyHeader>
          <EmptyMedia variant="icon"><domain.exam aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('managerExamEmpty') }}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
