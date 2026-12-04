<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ArrowLeft, ChevronDown, Download, Flag } from '@lucide/vue'
import type { PracticeTutorReport, PracticeTutorReportSummary } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/ui/components/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { dataApi } from './api'

/**
 * Practice Tutor exchanges that learners shared for review. The list loads once; opening a report (`?report=`) reads it
 * from the Worker, which records the read in the owner-only audit history.
 */
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const reports = ref<PracticeTutorReportSummary[]>()
const cursor = ref<string | null>(null)
const selected = ref<PracticeTutorReport>()
const heading = ref<HTMLElement>()
const listTask = useManagerTask(() => emit('denied'))
const reportTask = useManagerTask(() => emit('denied'))
const reportId = computed(() => typeof route.query.report === 'string' ? route.query.report : '')

function load(after?: string) {
  return listTask.run(async signal => {
    const page = await dataApi(signal).tutorReports(after)
    reports.value = after ? [...(reports.value ?? []), ...page.reports] : page.reports
    cursor.value = page.nextCursor
  })
}

function openReport(id: string) {
  selected.value = undefined
  return reportTask.run(async signal => {
    const report = await dataApi(signal).tutorReport(id)
    if (signal.aborted) return
    selected.value = report
    await nextTick()
    heading.value?.focus()
  }, undefined, 'workspaceTutorReportLoadError')
}

function download(report: PracticeTutorReport) {
  const file = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = `practice-tutor-report-${report.id}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

const time = (value: number) => new Date(value).toLocaleString(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' })
const reportLink = (id?: string) => ({ query: { ...route.query, report: id } })

watch(reportId, id => {
  if (id) void openReport(id)
  else if (!reports.value) void load()
}, { immediate: true })
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <template v-if="reportId">
      <Button variant="ghost" size="sm" as-child class="-ms-2 justify-self-start">
        <RouterLink :to="reportLink()"><ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('workspaceTutorReports') }}</RouterLink>
      </Button>
      <WorkspaceNotice v-if="reportTask.message.value" tone="error" :text="i18n.t(reportTask.message.value)">
        <Button variant="outline" size="sm" type="button" :disabled="reportTask.busy.value" @click="openReport(reportId)">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <div v-else-if="!selected" class="grid gap-4" role="status" :aria-label="i18n.t('managerLoading')">
        <Skeleton class="h-8 w-64" />
        <Skeleton class="h-48 w-full" />
      </div>
      <article v-else class="grid min-w-0 gap-4 wrap-break-word">
        <header class="flex flex-wrap items-end justify-between gap-3">
          <div class="grid gap-1">
            <h1 ref="heading" tabindex="-1" class="text-2xl font-semibold tracking-tight outline-none">{{ i18n.t('workspaceTutorReportDetail') }}</h1>
            <p class="text-sm text-muted-foreground">{{ selected.locale }} · {{ time(selected.reportedAt) }}</p>
          </div>
          <Button variant="outline" type="button" @click="download(selected)"><Download aria-hidden="true" />{{ i18n.t('workspaceTutorDownloadReport') }}</Button>
        </header>
        <Card>
          <CardHeader><CardTitle>{{ i18n.t('workspaceTutorQuestion') }}</CardTitle></CardHeader>
          <CardContent class="grid gap-3">
            <MarkdownText :text="selected.stem" />
            <ol v-if="selected.options.length" class="list-[upper-alpha] ps-6">
              <li v-for="(option, index) in selected.options" :key="index"><MarkdownText :text="option" /></li>
            </ol>
          </CardContent>
        </Card>
        <div class="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>{{ i18n.t('workspaceTutorLearnerAnswer') }}</CardTitle></CardHeader>
            <CardContent class="grid gap-3">
              <p class="whitespace-pre-wrap">{{ selected.learnerAnswer }}</p>
              <p v-if="selected.message" class="border-t pt-3 whitespace-pre-wrap">
                <span class="font-medium">{{ i18n.t('workspaceTutorLearnerMessage') }}</span> {{ selected.message }}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{{ i18n.t('workspaceTutorReferenceAnswer') }}</CardTitle></CardHeader>
            <CardContent class="grid gap-3">
              <MarkdownText :text="selected.expectedAnswer" />
              <MarkdownText :text="selected.referenceAnalysis" />
            </CardContent>
          </Card>
        </div>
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
        <Collapsible class="rounded-xl border">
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
      <WorkspaceHeading :title="i18n.t('workspaceTutorReports')" :description="i18n.t('workspaceTutorReportsIntro')" />
      <WorkspaceNotice v-if="listTask.message.value" tone="error" :text="i18n.t(listTask.message.value)">
        <Button variant="outline" size="sm" type="button" :disabled="listTask.busy.value" @click="load(reports ? cursor ?? undefined : undefined)">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <div v-if="!reports && !listTask.message.value" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
        <Skeleton v-for="index in 3" :key="index" class="h-12 w-full" />
      </div>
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
              <TableHead class="ps-4">{{ i18n.t('workspaceTutorReportSet') }}</TableHead>
              <TableHead>{{ i18n.t('settingsLanguage') }}</TableHead>
              <TableHead class="pe-4">{{ i18n.t('workspaceTutorReportedAt') }}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="item in reports" :key="item.id">
              <TableCell class="ps-4 font-medium whitespace-normal break-all">
                <RouterLink :to="reportLink(item.id)" class="underline-offset-4 hover:underline">{{ item.bankSlug }}</RouterLink>
              </TableCell>
              <TableCell>{{ item.locale }}</TableCell>
              <TableCell class="pe-4 text-muted-foreground tabular-nums">{{ time(item.reportedAt) }}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Card>
      <Button v-if="cursor" variant="outline" type="button" class="justify-self-start" :disabled="listTask.busy.value" @click="load(cursor)">
        {{ i18n.t('workspaceTutorMoreReports') }}
      </Button>
    </template>
  </section>
</template>
