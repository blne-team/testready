<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Download, ImagePlus, SlidersHorizontal } from '@lucide/vue'
import { lessonDocument, lessonSteps, newId, requestBodyLimits, type HostedErrorCode, type LectureDraft, type LessonLayoutWarning } from '@testready/shared'
import SidebarToggle from '@/app/SidebarToggle.vue'
import { useHostedSession } from '@/app/session'
import { prepareStoredImage } from '@/app/storedImages'
import { HostedRequestError } from '@/app/http'
import { schemaIssueLine } from '@/app/schemaIssues'
import { requestMessage, useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import CopyButton from '@/ui/CopyButton.vue'
import { downloadFile } from '@/ui/download'
import FilePicker from '@/ui/FilePicker.vue'
import { storedImageAccept } from '@/ui/image'
import PublicationActions from '@/ui/PublicationActions.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Separator } from '@/ui/components/separator'
import { Spinner } from '@/ui/components/spinner'
import LearningBreadcrumb from '../LearningBreadcrumb.vue'
import LessonPreview from '../lesson/LessonPreview.vue'
import { lectureImage, lectureNarrationClip } from '../api'
import { useAuthoringTrail, useAuthoringWorkspace } from './context'
import LectureDetailsSheet from './LectureDetailsSheet.vue'
import { syllabusOrder, updateSyllabusLecture } from './syllabus'
import { useBankQuestions } from './useBankQuestions'
import { LessonPageTooLarge } from './lessonSaves'
import { useLectureWorkspace } from './useLectureWorkspace'

/**
 * A lecture's editor: the draft lesson played as learners will see it, the lesson file it is imported from and exported
 * to, its images and narration, and the lecture's details. Agents write lessons through MCP into the same draft.
 */
const props = defineProps<{ lecture: LectureDraft }>()
const workspace = useAuthoringWorkspace()
const session = useHostedSession()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const author = useLectureWorkspace(props.lecture, (lecture, modules) => {
  workspace.value = updateSyllabusLecture(workspace.value, lecture, modules)
})
const { draft, dirty, stale, revision, publishedRevision } = author
const { editorTrail: trail } = useAuthoringTrail(workspace)
const bank = useBankQuestions(props.lecture.learningId)
const canWrite = computed(() => workspace.value.can.edit)
const speechAvailable = computed(() => session.siteAi.capabilities.includes('speech'))
const detailsOpen = ref(false)
const preparingNarration = ref(false)
const moduleId = computed(() => workspace.value.lectures.find(lecture => lecture.id === props.lecture.id)!.moduleId)
const canSave = computed(() => canWrite.value && dirty.value && !stale.value && !!draft.value.title.trim())
/** Narration a publication still needs: every narrated step voiced, when the site speaks. */
const narrationMissing = computed(() => speechAvailable.value && !!voiced.value && voiced.value.done < voiced.value.total)
const publishBlocker = computed<TextKey | undefined>(() => {
  if (!author.lesson.value) return 'lecturePublishNeedsLesson'
  // Publishing prepares what narration is missing first; an author who may not narrate needs someone who may.
  return narrationMissing.value && !workspace.value.can.narrate ? 'lecturePublishNeedsNarration' : undefined
})

/** Problems of the last file the author tried to import, by path in the file. */
const issues = ref<string[]>([])
/** The layout warnings the server found in the lesson last saved here. */
const warnings = ref<LessonLayoutWarning[]>([])
const uploaded = ref<string[]>([])
const voiced = computed(() => {
  const lesson = author.lesson.value
  if (!lesson) return undefined
  const spoken = lessonSteps(lesson).map(({ step }) => step).filter(step => step.say)
  return { done: spoken.filter(step => author.narration.value?.[step.id]).length, total: spoken.length }
})

/** The refusals of a lesson save that name what the file holds: images the lecture lacks, ids it repeats, pages it orders. */
const lessonFileCodes: ReadonlySet<HostedErrorCode> = new Set(['lesson_image_unknown', 'lesson_id_taken', 'lesson_page_unknown'])

/** The lesson file's media types, for its file chooser. */
const lessonFileAccept = 'application/json,.json'

function importLesson(file: File) {
  if (!canWrite.value || busy.value) return
  issues.value = []
  return run(async signal => {
    let value: unknown
    try {
      value = JSON.parse(await file.text())
    } catch {
      message.value = 'lessonFileUnreadable'
      return
    }
    const parsed = lessonDocument.safeParse(value)
    if (!parsed.success) {
      issues.value = parsed.error.issues.map(issue => schemaIssueLine(issue, i18n))
      return
    }
    let saved: LessonLayoutWarning[]
    try {
      saved = await author.saveLesson(parsed.data, signal)
    } catch (error) {
      // What the file holds that the lecture cannot take is the file's problem: it shows with the file's other problems.
      if (error instanceof LessonPageTooLarge) {
        issues.value = [i18n.t('schemaIssueAt', { path: `pages.${error.page}`, problem: i18n.t('lessonPageTooLarge', { size: i18n.formatFileSize(requestBodyLimits.lesson) }) })]
        return
      }
      if (error instanceof HostedRequestError && error.code && lessonFileCodes.has(error.code)) {
        issues.value = [i18n.t(requestMessage(error, 'lessonSaveError'))]
        return
      }
      throw error
    }
    if (signal.aborted) return
    warnings.value = saved
    toast.success(i18n.t('managerSaved'))
  }, 'lessonSaveError')
}

function downloadLesson() {
  const lesson = author.lesson.value
  if (!lesson) return
  downloadFile(`${draft.value.title.trim() || i18n.t('lessonFileName')}.lesson.json`, new Blob([JSON.stringify(lesson, null, 2)], { type: 'application/json' }))
}

function uploadImage(file: File) {
  if (!canWrite.value) return
  const id = newId()
  return run(async signal => {
    const { blob } = await prepareStoredImage(file)
    await author.uploadImage(id, blob, signal)
    if (!signal.aborted) uploaded.value = [id, ...uploaded.value]
  }, 'boardImageError')
}

function prepareNarration() {
  if (!workspace.value.can.narrate || !speechAvailable.value || busy.value) return
  return run(async signal => {
    preparingNarration.value = true
    try {
      await author.prepareNarration(signal)
      if (!signal.aborted) toast.success(i18n.t('lectureNarrationReady'))
    } finally {
      preparingNarration.value = false
    }
  }, 'lectureNarrationFailed')
}

function save() {
  if (!canSave.value) return
  const { title, objectives, references, practice } = draft.value
  const input = { title: title.trim(), objectives: objectives.trim(), references, practice }
  return run(async signal => {
    await author.saveDetails(input, signal)
    toast.success(i18n.t('managerSaved'))
  })
}

function status(action: 'publish' | 'withdraw', done?: () => void) {
  if (dirty.value || busy.value) return
  return run(async signal => {
    // A lecture is published with every clip of its narration, prepared first in as many rounds as it needs.
    if (action === 'publish' && narrationMissing.value && workspace.value.can.narrate) {
      preparingNarration.value = true
      try {
        await author.prepareNarration(signal)
      } finally {
        preparingNarration.value = false
      }
    }
    await author.status(action, signal)
    toast.success(i18n.t('managerSaved'))
    if (!signal.aborted) done?.()
  })
}

async function moveToModule(targetId: string) {
  if (targetId === moduleId.value || busy.value || dirty.value) return
  await run(async signal => {
    const order = syllabusOrder(workspace.value)
    const source = order.modules.find(module => module.id === moduleId.value)!
    const target = order.modules.find(module => module.id === targetId)!
    const [moving] = source.lectures.splice(source.lectures.findIndex(lecture => lecture.id === props.lecture.id), 1)
    target.lectures.push(moving!)
    const result = await author.move(order, signal)
    if (!signal.aborted) workspace.value = { ...workspace.value, ...result }
  }, 'learningOrderError')
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <DiscardChangesGuard :dirty="dirty" />
    <header class="flex shrink-0 flex-wrap items-center gap-x-2 border-b bg-background px-4">
      <div class="flex h-12 min-w-0 flex-1 items-center gap-2 max-sm:basis-full">
        <SidebarToggle class="-ms-1" />
        <Separator orientation="vertical" class="me-2 data-[orientation=vertical]:h-4" />
        <div class="min-w-0 flex-1"><LearningBreadcrumb :trail="trail" :current="draft.title" :current-lang="i18n.contentLocale" /></div>
      </div>
      <div class="flex flex-wrap items-center gap-2 py-1 max-sm:w-full max-sm:border-t">
        <PublicationActions :revision="revision" :published-revision="publishedRevision" :can-publish="workspace.can.publish"
          :busy="busy" :publish-disabled="dirty" :withdraw-disabled="dirty" :publish-blocker="publishBlocker"
          :error="message && i18n.t(message)" @status="status" />
        <Button variant="outline" size="sm" :aria-expanded="detailsOpen" @click="detailsOpen = true">
          <SlidersHorizontal aria-hidden="true" />{{ i18n.t('learningDetails') }}
        </Button>
      </div>
    </header>
    <WorkspaceNotice v-if="message && !detailsOpen" :text="i18n.t(message)" tone="error" />
    <div class="grid min-h-0 flex-1 overflow-y-auto bg-muted xl:grid-cols-[minmax(0,1fr)_22rem] xl:overflow-hidden">
      <section class="flex min-w-0 flex-col xl:min-h-0 xl:overflow-hidden" :aria-label="i18n.t('lessonPreview')">
        <LessonPreview v-if="author.lesson.value" :key="revision" :lesson="author.lesson.value" :narration="author.narration.value"
          :title="draft.title" :objectives="draft.objectives"
          :clip-url="clip => lectureNarrationClip(lecture.id, clip)" :image-url="media => lectureImage(lecture.id, media)" />
        <div v-else class="grid flex-1 place-items-center p-4">
          <Empty class="max-w-md border bg-background">
            <EmptyHeader>
              <EmptyMedia variant="icon"><domain.lecture aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>{{ i18n.t('lessonEmptyTitle') }}</EmptyTitle>
              <EmptyDescription>{{ i18n.t('lessonEmpty') }}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent v-if="canWrite">
              <FilePicker :accept="lessonFileAccept" variant="default" :label="i18n.t('lessonImport')" :disabled="busy" @select="importLesson" />
            </EmptyContent>
          </Empty>
        </div>
      </section>
      <aside class="grid content-start gap-4 border-s bg-background p-4 xl:overflow-y-auto">
        <Card class="gap-3 py-4">
          <CardHeader class="px-4">
            <CardTitle>{{ i18n.t('lessonFile') }}</CardTitle>
            <CardDescription>{{ i18n.t('lessonFileHint') }}</CardDescription>
          </CardHeader>
          <CardContent class="grid gap-3 px-4">
            <p v-if="author.lesson.value" class="text-sm text-muted-foreground">
              {{ i18n.t('lessonSummary', { pages: author.lesson.value.pages.length, steps: lessonSteps(author.lesson.value).length }) }}
            </p>
            <div class="flex flex-wrap gap-2">
              <FilePicker v-if="canWrite" :accept="lessonFileAccept" size="sm" :label="i18n.t('lessonImport')" :disabled="busy" @select="importLesson" />
              <Button v-if="author.lesson.value" variant="outline" size="sm" @click="downloadLesson"><Download aria-hidden="true" />{{ i18n.t('lessonDownload') }}</Button>
            </div>
            <div v-if="issues.length" role="alert" class="grid gap-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
              <p class="font-medium text-destructive">{{ i18n.t('lessonInvalid') }}</p>
              <ul class="grid gap-0.5 font-mono text-xs wrap-anywhere" dir="ltr">
                <li v-for="issue in issues" :key="issue">{{ issue }}</li>
              </ul>
            </div>
            <div v-if="warnings.length" class="grid gap-1 rounded-md border p-3 text-sm">
              <p class="font-medium">{{ i18n.t('lessonWarnings') }}</p>
              <ul class="grid gap-0.5 text-xs wrap-anywhere" dir="ltr">
                <li v-for="warning in warnings" :key="warning.ids.join(' ')"><code>{{ warning.ids.join(', ') }}</code>: {{ warning.message }}</li>
              </ul>
            </div>
          </CardContent>
        </Card>
        <Card v-if="canWrite" class="gap-3 py-4">
          <CardHeader class="px-4"><CardTitle>{{ i18n.t('lessonImages') }}</CardTitle></CardHeader>
          <CardContent class="grid gap-3 px-4">
            <FilePicker :accept="storedImageAccept" size="sm" class="w-fit" :label="i18n.t('lessonUploadImage')" :disabled="busy" @select="uploadImage">
              <template #icon><ImagePlus aria-hidden="true" /></template>
            </FilePicker>
            <ul v-if="uploaded.length" class="grid gap-2">
              <li v-for="image in uploaded" :key="image" class="flex items-center gap-2">
                <img :src="lectureImage(lecture.id, image)" alt="" class="size-10 rounded border object-cover">
                <code class="min-w-0 flex-1 truncate text-xs" dir="ltr">{{ image }}</code>
                <CopyButton variant="ghost" size="icon-sm" :text="image" :label="i18n.t('lessonCopyImageId')" />
              </li>
            </ul>
          </CardContent>
        </Card>
        <Card v-if="workspace.can.narrate && voiced" class="gap-3 py-4">
          <CardHeader class="px-4">
            <CardTitle>{{ i18n.t('lectureNarration') }}</CardTitle>
            <CardDescription>{{ speechAvailable ? i18n.t('lessonNarrationStatus', { done: voiced.done }, voiced.total) : i18n.t('lectureNarrationUnavailable') }}</CardDescription>
          </CardHeader>
          <CardContent class="px-4">
            <Button variant="outline" size="sm" :disabled="busy || !speechAvailable" :aria-busy="preparingNarration" @click="prepareNarration">
              <Spinner v-if="preparingNarration" />{{ i18n.t(preparingNarration ? 'lectureNarrationPreparing' : 'lectureNarrationPrepare') }}
            </Button>
          </CardContent>
        </Card>
      </aside>
    </div>
    <LectureDetailsSheet v-model:open="detailsOpen" :draft="draft" :module-id="moduleId" :bank="bank" :dirty="dirty" :stale="stale"
      :busy="busy" :can-save="canSave" :error="message ? i18n.t(message) : undefined" :move="moveToModule" @save="save" @discard="author.discardDetails()" />
  </div>
</template>
