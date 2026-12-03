<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import type { PracticeTutorReport, PracticeTutorReportSummary } from '@exameow/shared'
import { manager } from '@/api/manager'
import MarkdownText from '@/components/common/MarkdownText.vue'
import WorkspaceHeading from '@/components/workspace/WorkspaceHeading.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const reports = ref<PracticeTutorReportSummary[]>()
const cursor = ref<string | null>(null)
const selected = ref<PracticeTutorReport>()
const detailHeading = ref<HTMLElement>()
const { busy, message, run } = useManagerTask(() => emit('denied'))

function load(after?: string) {
  return run(async signal => {
    const page = await manager(signal).practiceTutorReports(after)
    reports.value = after ? [...(reports.value ?? []), ...page.reports] : page.reports
    cursor.value = page.nextCursor
  })
}

function openReport(id: string) {
  return run(async signal => {
    selected.value = await manager(signal).practiceTutorReport(id)
    await nextTick()
    detailHeading.value?.focus()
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

onMounted(() => void load())
</script>

<template>
  <section class="space-y-5" :aria-busy="busy">
    <WorkspaceHeading :title="i18n.t('workspaceTutorReports')" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <button v-if="!reports" class="btn-outlined" type="button" :disabled="busy" @click="load()">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
    <WorkspaceNotice v-else-if="reports?.length === 0" :text="i18n.t('workspaceTutorReportsEmpty')" />
    <ul v-if="reports?.length" class="workspace-result-list">
      <li v-for="item in reports" :key="item.id" class="flex flex-wrap items-center justify-between gap-2">
        <span class="break-words"><strong>{{ item.bankSlug }}</strong> · {{ item.locale }} · {{ new Date(item.reportedAt).toLocaleString(i18n.locale) }}</span>
        <button type="button" class="btn-outlined" :disabled="busy" @click="openReport(item.id)">{{ i18n.t('workspaceTutorOpenReport') }}</button>
      </li>
    </ul>
    <button v-if="cursor" type="button" class="btn-outlined" :disabled="busy" @click="load(cursor)">{{ i18n.t('workspaceTutorMoreReports') }}</button>
    <article v-if="selected" class="space-y-4 break-words">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 ref="detailHeading" tabindex="-1" class="text-title-lg font-semibold">{{ i18n.t('workspaceTutorReportDetail') }}</h2>
        <button type="button" class="btn-tonal" @click="download(selected)">{{ i18n.t('workspaceTutorDownloadReport') }}</button>
      </div>
      <MarkdownText :text="selected.stem" />
      <ul v-if="selected.options.length" class="list-disc ps-6">
        <li v-for="(option, index) in selected.options" :key="index"><MarkdownText :text="option" /></li>
      </ul>
      <div>
        <h3 class="font-semibold">{{ i18n.t('workspaceTutorLearnerAnswer') }}</h3>
        <p class="whitespace-pre-wrap">{{ selected.learnerAnswer }}</p>
      </div>
      <div>
        <h3 class="font-semibold">{{ i18n.t('workspaceTutorReferenceAnswer') }}</h3>
        <MarkdownText :text="selected.expectedAnswer" />
        <MarkdownText :text="selected.referenceAnalysis" />
      </div>
      <p v-if="selected.message" class="whitespace-pre-wrap"><strong>{{ i18n.t('workspaceTutorYou') }}</strong> {{ selected.message }}</p>
      <div>
        <h3 class="font-semibold">{{ i18n.t('workspaceAiExplanation') }}</h3>
        <MarkdownText :text="selected.reply.explanation" />
        <ul v-if="selected.reply.citations?.length" class="list-disc ps-6">
          <li v-for="source in selected.reply.citations" :key="source.number">[{{ source.number }}] {{ source.title }} {{ source.edition }} {{ source.locator }}</li>
        </ul>
      </div>
      <details>
        <summary class="cursor-pointer font-semibold">{{ i18n.t('workspaceTutorExecutionTrace') }}</summary>
        <pre class="mt-2 whitespace-pre-wrap rounded-lg bg-[rgb(var(--md-surface-container))] p-3 text-sm">{{ JSON.stringify(selected.trace, null, 2) }}</pre>
      </details>
    </article>
  </section>
</template>
