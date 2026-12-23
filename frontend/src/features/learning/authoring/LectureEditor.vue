<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Download, Film, ImagePlus, SlidersHorizontal } from '@lucide/vue'
import {
  lessonDocument, lessonSteps, stepPhrases, lottieMediaType, materialFormatOf, newId, viewAccept, requestBodyLimits, storedFileLimits, type HostedErrorCode, type LectureDraft, type LessonDocument, type LessonLayoutWarning,
  type LessonMediaKind,
} from '@testready/shared'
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
import { isAnimationFile, storedAnimation } from '@/ui/animation'
import { isSvgFile, storedImageAccept } from '@/ui/image'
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
import { lectureMedia, lectureNarrationClip } from '../api'
import { useAuthoringTrail, useAuthoringWorkspace } from './context'
import LectureDetailsSheet from './LectureDetailsSheet.vue'
import { syllabusOrder, updateSyllabusLecture } from './syllabus'
import { useBankQuestions } from './useBankQuestions'
import { LessonPageTooLarge } from './lessonSaves'
import { figureAlt, withFigures, type Figure } from './figurePages'
import { useLectureWorkspace } from './useLectureWorkspace'

/**
 * A lecture's editor: the draft lesson played as learners will see it, the lesson file it is imported from and exported
 * to, the files and pages added to it, its narration, and the lecture's details. Agents write lessons through MCP into the same draft.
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
const uploaded = ref<{ kind: LessonMediaKind; media: string }[]>([])
const voiced = computed(() => {
  const lesson = author.lesson.value
  if (!lesson) return undefined
  const spoken = lessonSteps(lesson).map(({ step }) => step).filter(step => step.say)
  return { done: spoken.filter(step => author.narration.value?.[step.id]).length, total: spoken.length }
})
/** Whether the lesson names a phrase whose time its narration does not know, which the player then estimates. */
const timingEstimated = computed(() => !narrationMissing.value && !!author.lesson.value && lessonSteps(author.lesson.value).some(({ step }) => {
  const known = author.narration.value?.[step.id]?.phrases
  return stepPhrases(step).some(({ said, nth = 1 }) => !known?.some(phrase => phrase.said === said && phrase.nth === nth))
}))

/** The refusals of a lesson save that name what the file holds: files the lecture lacks, ids it repeats, pages it orders. */
const lessonFileCodes: ReadonlySet<HostedErrorCode> = new Set(['lesson_media_unknown', 'lesson_id_taken', 'lesson_page_unknown'])

/** The lesson file's media types, for its file chooser. */
const lessonFileAccept = 'application/json,.json'
/** A lecture file: an image, or a Lottie animation's JSON. */
const mediaAccept = `${storedImageAccept},${lottieMediaType},.json`
/** What becomes lesson pages: a slide deck exported as a PDF, a picture, an SVG figure or a Lottie animation. */
const pagesAccept = `${viewAccept('pdf')},${mediaAccept}`
/** The pages of the deck being added: how many are stored, of how many. */
const pagesProgress = ref<{ stored: number; total: number }>()

/** `value` as a lesson document, or undefined when the schema refuses it, its problems listed with their paths. */
function checkedLesson(value: unknown) {
  const parsed = lessonDocument.safeParse(value)
  if (!parsed.success) issues.value = parsed.error.issues.map(issue => schemaIssueLine(issue, i18n))
  return parsed.data
}

/**
 * Saves `lesson` as the draft's lesson, its layout warnings shown: whether it was saved. What it holds that the lecture
 * cannot take (a page past a save's size, a file the lecture lacks, an id it repeats, a page it does not have) is the
 * lesson's problem, listed with its other problems.
 */
async function savedLesson(lesson: LessonDocument, signal: AbortSignal) {
  let saved: LessonLayoutWarning[]
  try {
    saved = await author.saveLesson(lesson, signal)
  } catch (error) {
    if (error instanceof LessonPageTooLarge) {
      issues.value = [i18n.t('schemaIssueAt', { path: `pages.${error.page}`, problem: i18n.t('lessonPageTooLarge', { size: i18n.formatFileSize(requestBodyLimits.lesson) }) })]
      return false
    }
    if (error instanceof HostedRequestError && error.code && lessonFileCodes.has(error.code)) {
      issues.value = [i18n.t(requestMessage(error, 'lessonSaveError'))]
      return false
    }
    throw error
  }
  if (signal.aborted) return false
  warnings.value = saved
  return true
}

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
    const lesson = checkedLesson(value)
    if (lesson && await savedLesson(lesson, signal)) toast.success(i18n.t('managerSaved'))
  }, 'lessonSaveError')
}

function downloadLesson() {
  const lesson = author.lesson.value
  if (!lesson) return
  downloadFile(`${draft.value.title.trim() || i18n.t('lessonFileName')}.lesson.json`, new Blob([JSON.stringify(lesson, null, 2)], { type: 'application/json' }))
}

/** A lecture file ready to store: its new id, its kind, and its bytes as the site stores them. */
type PreparedMedia = { media: string; kind: LessonMediaKind; blob: Blob }

/**
 * `file` prepared as a lecture file of `kind` under a new id: an animation once a lesson can play it (`storedAnimation`),
 * an image as the site stores images (`prepareStoredImage`).
 */
async function preparedMedia(file: Blob, kind: LessonMediaKind): Promise<PreparedMedia> {
  return { media: newId(), kind, blob: kind === 'animation' ? await storedAnimation(file) : (await prepareStoredImage(file)).blob }
}

/** A file the author uploads to write into the lesson file by its id. */
function uploadMedia(file: File) {
  if (!canWrite.value) return
  return run(async signal => {
    const { media, kind, blob } = await preparedMedia(file, isAnimationFile(file) ? 'animation' : 'image')
    await author.uploadMedia(media, blob, signal)
    if (!signal.aborted) uploaded.value = [{ media, kind }, ...uploaded.value]
  }, 'lessonMediaError')
}

/**
 * A file's figures added as lesson pages after the lesson's own (or as a lesson of them): each page of a PDF deck drawn in
 * the browser as an image; a Lottie animation; an SVG figure kept as an illustration, sharp at any size and with its named
 * parts (`svgIllustration`), or a picture when it draws with more than an illustration does; any other picture as an
 * image. The lesson the pages make is checked before any file is stored, then the files are stored and it is saved as an
 * imported lesson is. The author narrates and marks the pages in the lesson file, or an agent does through MCP.
 */
function addPages(file: File) {
  if (!canWrite.value || busy.value) return
  issues.value = []
  return run(async signal => {
    const name = file.name.replace(/\.[^.]+$/, '')
    const figures: Figure[] = []
    const files: PreparedMedia[] = []
    const prepared = async (source: Blob, kind: LessonMediaKind, alt: string) => {
      const media = await preparedMedia(source, kind)
      files.push(media)
      figures.push({ kind, media: media.media, alt })
    }
    let pictured = false
    try {
      if (materialFormatOf(file.name)?.view === 'pdf') {
        const { pdfSlides } = await import('@/ui/pdfText')
        for await (const slide of pdfSlides(file, storedFileLimits.imageSide, signal)) {
          await prepared(slide.image, 'image', figureAlt(slide.text, `${name} ${slide.number}/${slide.count}`))
        }
      } else if (isAnimationFile(file)) {
        await prepared(file, 'animation', figureAlt('', name))
      } else {
        const drawing = await isSvgFile(file) ? await import('@/ui/svgFigure').then(({ svgIllustration }) => svgIllustration(file)) : undefined
        pictured = !drawing && await isSvgFile(file)
        if (drawing) figures.push({ kind: 'illustration', id: newId(), svg: drawing.svg, alt: figureAlt(drawing.title ?? '', name) })
        else await prepared(file, 'image', figureAlt('', name))
      }
      const lesson = figures.length && !signal.aborted ? checkedLesson(withFigures(author.lesson.value ?? undefined, figures, i18n.contentLocale)) : undefined
      if (!lesson) return
      for (const [index, { media, blob }] of files.entries()) {
        pagesProgress.value = { stored: index, total: files.length }
        await author.uploadMedia(media, blob, signal)
      }
      if (await savedLesson(lesson, signal)) {
        toast.success(i18n.t('lessonPagesAdded', figures.length), pictured ? { description: i18n.t('lessonFigureAsPicture') } : {})
      }
    } finally {
      pagesProgress.value = undefined
    }
  }, 'lessonPagesError')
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
  const { title, objectives, references, practice, announced } = draft.value
  const input = { title: title.trim(), objectives: objectives.trim(), references, practice, announced }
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
          :clip-url="clip => lectureNarrationClip(lecture.id, clip)" :media-url="media => lectureMedia(lecture.id, media)" />
        <div v-else class="grid flex-1 place-items-center p-4">
          <Empty class="max-w-md border bg-background">
            <EmptyHeader>
              <EmptyMedia variant="icon"><domain.lecture aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>{{ i18n.t('lessonEmptyTitle') }}</EmptyTitle>
              <EmptyDescription>{{ i18n.t('lessonEmpty') }}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent v-if="canWrite">
              <FilePicker :accept="lessonFileAccept" variant="default" :label="i18n.t('lessonImport')" :disabled="busy" @select="importLesson" />
              <FilePicker :accept="pagesAccept" :label="i18n.t('lessonAddPages')" :disabled="busy" @select="addPages" />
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
              <FilePicker v-if="canWrite" :accept="pagesAccept" size="sm" :label="i18n.t('lessonAddPages')" :disabled="busy" @select="addPages" />
              <Button v-if="author.lesson.value" variant="outline" size="sm" @click="downloadLesson"><Download aria-hidden="true" />{{ i18n.t('lessonDownload') }}</Button>
            </div>
            <p v-if="pagesProgress" class="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Spinner />{{ i18n.t('lessonPagesProgress', { stored: pagesProgress.stored, total: pagesProgress.total }) }}
            </p>
            <p v-if="canWrite" class="text-xs text-muted-foreground">{{ i18n.t('lessonAddPagesHint') }}</p>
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
          <CardHeader class="px-4"><CardTitle>{{ i18n.t('lessonMedia') }}</CardTitle></CardHeader>
          <CardContent class="grid gap-3 px-4">
            <FilePicker :accept="mediaAccept" size="sm" class="w-fit" :label="i18n.t('lessonUploadMedia')" :disabled="busy" @select="uploadMedia">
              <template #icon><ImagePlus aria-hidden="true" /></template>
            </FilePicker>
            <ul v-if="uploaded.length" class="grid gap-2">
              <li v-for="file in uploaded" :key="file.media" class="flex items-center gap-2">
                <img v-if="file.kind === 'image'" :src="lectureMedia(lecture.id, file.media)" alt="" class="size-10 rounded border object-cover">
                <span v-else class="grid size-10 place-items-center rounded border text-muted-foreground"><Film class="size-5" aria-hidden="true" /></span>
                <code class="min-w-0 flex-1 truncate text-xs" dir="ltr">{{ file.media }}</code>
                <CopyButton variant="ghost" size="icon-sm" :text="file.media" :label="i18n.t('lessonCopyMediaId')" />
              </li>
            </ul>
          </CardContent>
        </Card>
        <Card v-if="workspace.can.narrate && voiced" class="gap-3 py-4">
          <CardHeader class="px-4">
            <CardTitle>{{ i18n.t('lectureNarration') }}</CardTitle>
            <CardDescription>{{ speechAvailable ? i18n.t('lessonNarrationStatus', { done: voiced.done }, voiced.total) : i18n.t('lectureNarrationUnavailable') }}</CardDescription>
            <CardDescription v-if="timingEstimated">{{ i18n.t('lessonTimingEstimated') }}</CardDescription>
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
