<script setup lang="ts">
import BackLink from '@/ui/BackLink.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ChevronDown, Download, Flag } from '@lucide/vue'
import { itemText, responseText, type TutorKind, type TutorReport } from '@testready/shared'
import { managerLinks } from '@/app/navigation'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/ui/components/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import { downloadFile } from '@/ui/download'
import MarkdownText from '@/ui/MarkdownText.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { dataApi } from './api'

/**
 * Tutor exchanges that learners shared for review, from Search, Practice and Learning. The list loads once; opening a
 * report (its path, `managerLinks.tutorReport`) reads it from the Worker, which records the read in the owner-only audit
 * history.
 */
const i18n = useI18nStore()
const route = useRoute()
const selected = ref<TutorReport>()
const heading = ref<HTMLElement>()
const { rows: reports, cursor, task: listTask, load, more, retry } = usePagedList('reports', dataApi.tutorReports)
const reportTask = useRequestTask()
const reportId = computed(() => typeof route.params.reportId === 'string' ? route.params.reportId : '')

function openReport(id: string) {
  selected.value = undefined
  return reportTask.run(async signal => {
    const report = await dataApi.tutorReport(id, signal)
    if (signal.aborted) return
    selected.value = report
    await nextTick()
    heading.value?.focus()
  }, 'workspaceTutorReportLoadError')
}

/** Where each kind of conversation takes place, as learners know it. */
const kindLabels: Record<TutorKind, TextKey> = { search: 'navSearch', practice: 'savedPracticeTitle', learning: 'learningTitle' }

function download(report: TutorReport) {
  downloadFile(`tutor-report-${report.id}.json`, new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
}

const reportLink = (id?: string) => managerLinks.tutorReport(id)

watch(reportId, id => {
  if (id) void openReport(id)
  else if (!reports.value) void load()
}, { immediate: true })
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <template v-if="reportId">
      <BackLink :to="reportLink()" :label="i18n.t('workspaceTutorReports')" />
      <WorkspaceNotice v-if="reportTask.message.value" tone="error" :text="i18n.t(reportTask.message.value)">
        <Button variant="outline" size="sm" type="button" :disabled="reportTask.busy.value" @click="openReport(reportId)">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <LoadingState v-else-if="!selected" />
      <article v-else class="grid min-w-0 gap-4 wrap-break-word">
        <header class="flex flex-wrap items-end justify-between gap-3">
          <div class="grid gap-1">
            <h1 ref="heading" tabindex="-1" class="text-2xl font-semibold tracking-tight outline-none">{{ i18n.t('workspaceTutorReportDetail') }}</h1>
            <p class="text-sm text-muted-foreground">{{ [i18n.t(kindLabels[selected.kind]), selected.title, selected.locale, i18n.d(selected.reportedAt, 'dateTime')].join(' · ') }}</p>
          </div>
          <Button variant="outline" type="button" @click="download(selected)"><Download aria-hidden="true" />{{ i18n.t('workspaceTutorDownloadReport') }}</Button>
        </header>
        <div v-if="selected.context.kind === 'practice'" class="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>{{ i18n.t('workspaceTutorQuestion') }}</CardTitle></CardHeader>
            <CardContent><MarkdownText :text="itemText(selected.context.item)" /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{{ i18n.t('workspaceTutorLearnerAnswer') }}</CardTitle></CardHeader>
            <CardContent><MarkdownText :text="responseText(selected.context.item, selected.context.response)" /></CardContent>
          </Card>
        </div>
        <Card v-else-if="selected.context.kind === 'learning'">
          <CardHeader><CardTitle>{{ i18n.t('learningTitle') }}</CardTitle></CardHeader>
          <CardContent>
            <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt class="text-muted-foreground">{{ i18n.t('learningTitle') }}</dt><dd>{{ selected.context.learning }}</dd>
              <template v-if="selected.context.lecture">
                <dt class="text-muted-foreground">{{ i18n.t('workspaceTutorReportLecture') }}</dt><dd>{{ selected.context.lecture }}</dd>
              </template>
              <template v-if="selected.context.board">
                <dt class="text-muted-foreground">{{ i18n.t('board') }}</dt><dd>{{ selected.context.board }}</dd>
              </template>
            </dl>
          </CardContent>
        </Card>
        <Card v-if="selected.question">
          <CardHeader><CardTitle>{{ i18n.t('workspaceTutorLearnerMessage') }}</CardTitle></CardHeader>
          <CardContent><p class="whitespace-pre-wrap">{{ selected.question }}</p></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{{ i18n.t('workspaceAiExplanation') }}</CardTitle></CardHeader>
          <CardContent class="grid gap-3">
            <MarkdownText :text="selected.reply.explanation" tutor />
            <ol v-if="selected.reply.citations?.length" class="grid gap-1 border-t pt-3 text-sm text-muted-foreground">
              <li v-for="source in selected.reply.citations" :key="source.number">
                [{{ source.number }}] {{ [source.title, source.edition, source.locator].filter(Boolean).join(' · ') }}
              </li>
            </ol>
          </CardContent>
        </Card>
        <Collapsible v-if="selected.trace" class="rounded-xl border">
          <CollapsibleTrigger as-child>
            <Button variant="ghost" type="button" class="group w-full justify-between px-6 py-5 font-semibold">
              {{ i18n.t('workspaceTutorExecutionTrace') }}
              <ChevronDown class="transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre class="mx-6 mb-6 max-h-[32rem] overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{{ JSON.stringify(selected.trace, null, 2) }}</pre>
          </CollapsibleContent>
        </Collapsible>
      </article>
    </template>
    <template v-else>
      <PageHeader :title="i18n.t('workspaceTutorReports')" :description="i18n.t('workspaceTutorReportsIntro')" />
      <WorkspaceNotice v-if="listTask.message.value" tone="error" :text="i18n.t(listTask.message.value)">
        <Button variant="outline" size="sm" type="button" :disabled="listTask.busy.value" @click="retry">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <LoadingState v-if="!reports && !listTask.message.value" />
      <Empty v-else-if="reports && !reports.length" class="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><Flag aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('workspaceTutorReportsEmptyTitle') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t('workspaceTutorReportsEmpty') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
      <Card v-else-if="reports" class="py-0">
        <Table :aria-label="i18n.t('workspaceTutorReports')">
          <TableHeader>
            <TableRow>
              <TableHead class="ps-4">{{ i18n.t('workspaceTutorReportConversation') }}</TableHead>
              <TableHead>{{ i18n.t('workspaceTutorReportKind') }}</TableHead>
              <TableHead>{{ i18n.t('settingsLanguage') }}</TableHead>
              <TableHead class="pe-4">{{ i18n.t('workspaceTutorReportedAt') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="item in reports" :key="item.id">
              <TableCell class="ps-4 font-medium whitespace-normal wrap-anywhere">
                <RouterLink :to="reportLink(item.id)" class="underline-offset-4 hover:underline" dir="auto">{{ item.title }}</RouterLink>
              </TableCell>
              <TableCell>{{ i18n.t(kindLabels[item.kind]) }}</TableCell>
              <TableCell>{{ item.locale }}</TableCell>
              <TableCell class="pe-4 text-muted-foreground tabular-nums">{{ i18n.d(item.reportedAt, 'dateTime') }}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Card>
      <Button v-if="cursor" variant="outline" type="button" class="justify-self-start" :disabled="listTask.busy.value" @click="more">
        {{ i18n.t('workspaceTutorMoreReports') }}
      </Button>
    </template>
  </section>
</template>
