<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Pencil, Play, Plus, SlidersHorizontal, Sparkles } from '@lucide/vue'
import { deckLimits, lectureDeck, type LectureDraft, type QuizQuestionRef } from '@testready/shared'
import SidebarToggle from '@/app/SidebarToggle.vue'
import { useHostedSession } from '@/app/session'
import { Separator } from '@/ui/components/separator'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import { Button } from '@/ui/components/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Spinner } from '@/ui/components/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { lectureSlideImage } from '../api'
import LearningBreadcrumb from '../LearningBreadcrumb.vue'
import LearningCanvasEditor from '../LearningCanvasEditor.vue'
import { referenceLabel } from '../sourceLabel'
import LecturePresentationControls from '../LecturePresentationControls.vue'
import { useSlideDecks, type SlideLocation } from '../canvas/slide-decks'
import LectureDeckPlayer from '../deck/LectureDeckPlayer.vue'
import type { SlideMedia } from '../deck/slideContext'
import { authoringDocument } from './api'
import { useAuthoringTrail, useAuthoringWorkspace } from './context'
import DeckEditor from './deck/DeckEditor.vue'
import QuizSlidePreview from './deck/QuizSlidePreview.vue'
import { makeSlide } from './deck/deckFields'
import { useBankQuestions } from './useBankQuestions'
import { syllabusOrder, updateSyllabusLecture } from './syllabus'
import LectureDetailsSheet from './LectureDetailsSheet.vue'
import LectureDraftDialog from './LectureDraftDialog.vue'
import LectureSlidesDialog from './LectureSlidesDialog.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import { useLectureWorkspace } from './useLectureWorkspace'
import { useNarrationPreview } from './useNarrationPreview'

/**
 * A lecture's editor: its slide deck, the canvas around the deck where the author adds their own items, and the
 * lecture's details. The deck, the canvas and the details save at the lecture's one revision.
 */
const props = defineProps<{ lecture: LectureDraft }>()
const workspace = useAuthoringWorkspace()
const session = useHostedSession()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
/** The last drafting or narration outcome. A new request clears it. */
const draftNotice = ref<MessageKey | null>(null)
watch(busy, started => { if (started) draftNotice.value = null })
const outcome = computed(() => message.value ?? draftNotice.value)
const notice = computed(() => outcome.value ? { text: outcome.value, tone: message.value ? 'error' as const : 'info' as const } : undefined)
const author = useLectureWorkspace(props.lecture, (lecture, modules) => {
  workspace.value = updateSyllabusLecture(workspace.value, lecture, modules)
})
const { draft, captions, cues, dirty, stale, revision, publishedRevision, recording, deck, deckDirty, deckStale } = author
const { editorTrail: trail } = useAuthoringTrail(workspace)
const canWrite = computed(() => workspace.value.can.edit)
const canDraft = computed(() => workspace.value.can.plan && !!session.account?.tutorModel)
const speechAvailable = computed(() => !!session.account?.aiCapabilities.includes('speech'))
const view = ref<'slides' | 'canvas'>('slides')
const selectedSlide = ref<string>()
const previewIndex = ref(0)
const previewFull = ref(false)
const detailsOpen = ref(false)
const drafting = ref(false)
const preparingNarration = ref(false)
const pickingSlides = ref(false)
/** Validation messages show once the author tries to save, and stay until the deck saves. */
const validateDeck = ref(false)
const materialTitle = (id: string, revision: number) =>
  workspace.value.materials.find(material => material.id === id && material.revision === revision)?.title
const acquire = useSlideDecks()
const bank = useBankQuestions(props.lecture.learningId)
const media = computed<SlideMedia>(() => ({
  image: image => lectureSlideImage(props.lecture.id, image),
  document: reference => authoringDocument(props.lecture.learningId, reference),
  sourceLabel: reference => referenceLabel(workspace.value.materials, reference),
  recording: recording.value ?? undefined,
}))
const previewSlide = computed(() => deck.value.slides[Math.min(previewIndex.value, deck.value.slides.length - 1)])
const { narration, preview } = useNarrationPreview(props.lecture.id, deck, { deck: author.savedDeck, narration: author.savedNarration }, selectedSlide)
const { active: previewActive, playing: previewPlaying, loading: previewLoading, failed: previewFailed,
  visibleBeat: previewBeat, rate: previewRate, captions: previewCaptions, caption: previewCaption } = preview
watch(view, preview.exit)

function addSlides(location: SlideLocation, title: string) {
  if (editor.value?.showSlides(location, title)) pickingSlides.value = false
}
const instructions = ref('')
const editor = ref<InstanceType<typeof LearningCanvasEditor>>()
const hasDeck = computed(() => deck.value.slides.length > 0)
/** The questions the deck's quiz slides ask, so its checkpoint can test others. */
const quizQuestions = computed<QuizQuestionRef[]>(() => deck.value.slides.flatMap(slide => slide.layout === 'quiz' && slide.question.id ? [slide.question] : []))
const mediaBusy = ref(false)
const imageBusy = ref(false)
const locked = computed(() => busy.value || mediaBusy.value || imageBusy.value)
const unsaved = computed(() => dirty.value || deckDirty.value)
const canSave = computed(() => canWrite.value && dirty.value && !stale.value && draft.value.title.trim() && cues.value !== null)
const publishBlocker = computed<MessageKey | undefined>(() => !author.savedDeck.value ? 'lecturePublishNeedsDeck'
  : draft.value.media && !draft.value.media.cues.length ? 'lecturePublishNeedsTranscript' : undefined)
const moduleId = computed(() => workspace.value.lectures.find(lecture => lecture.id === props.lecture.id)!.moduleId)
async function moveToModule(targetId: string) {
  if (targetId === moduleId.value || locked.value || dirty.value) return
  await run(async signal => {
    if (!await flushCanvas()) return
    const order = syllabusOrder(workspace.value)
    const source = order.modules.find(module => module.id === moduleId.value)!
    const target = order.modules.find(module => module.id === targetId)!
    const index = source.lectures.findIndex(lecture => lecture.id === props.lecture.id)
    const [moving] = source.lectures.splice(index, 1)
    target.lectures.push(moving!)
    const result = await updateCanvasAfter(() => author.move(order, signal))
    if (!signal.aborted) workspace.value = { ...workspace.value, ...result }
  }, 'learningOrderError')
}

async function flushCanvas() {
  editor.value?.finishEditing()
  if (editor.value && !await editor.value.flush()) {
    message.value = editor.value.error ?? 'canvasSaveError'
    return false
  }
  return true
}

function save() {
  if (!canSave.value || cues.value === null) return
  const { title, objectives, references, links, media, practice } = draft.value
  const input = { title: title.trim(), objectives: objectives.trim(), references,
    links: links.map(link => ({ title: link.title.trim(), url: link.url.trim() })), ...(media && JSON.stringify(cues.value) !== JSON.stringify(media.cues) ? { media: { ...media, cues: cues.value } } : {}), practice }
  return run(async signal => {
    if (await flushCanvas()) {
      await updateCanvasAfter(() => author.saveDetails(input, signal))
      toast.success(i18n.t('managerSaved'))
    }
  })
}

function saveDeck() {
  if (!canWrite.value || !deckDirty.value || deckStale.value || locked.value) return
  validateDeck.value = true
  const parsed = lectureDeck.safeParse(deck.value)
  if (!parsed.success) {
    message.value = 'deckInvalid'
    return
  }
  return run(async signal => {
    if (!await flushCanvas()) return
    await updateCanvasAfter(() => author.saveDeck(parsed.data, signal))
    validateDeck.value = false
    toast.success(i18n.t('managerSaved'))
  }, 'deckSaveError')
}

function prepareNarration() {
  if (!workspace.value.can.narrate || !speechAvailable.value || locked.value || deckDirty.value) return
  return run(async signal => {
    preparingNarration.value = true
    try {
      if (!await flushCanvas()) return
      await updateCanvasAfter(() => author.prepareNarration(signal))
      if (!signal.aborted) draftNotice.value = 'lectureNarrationReady'
    } finally {
      preparingNarration.value = false
    }
  }, 'lectureNarrationFailed')
}

function listenToNarration() {
  editor.value?.pauseClips()
  preview.play()
}

function discardDeck() {
  author.discardDeck()
  validateDeck.value = false
  message.value = null
}

function addTitleSlide() {
  const slide = makeSlide('title')
  slide.title = [...draft.value.title.trim()].slice(0, deckLimits.titleChars).join('')
  deck.value.slides.push(slide)
  selectedSlide.value = slide.id
}

function editSlide(id: string) {
  selectedSlide.value = id
  previewFull.value = false
  view.value = 'slides'
}

function status(action: 'publish' | 'withdraw', done?: () => void) {
  if (unsaved.value || locked.value) return
  return run(async signal => {
    if (await flushCanvas()) {
      await updateCanvasAfter(() => author.status(action, signal))
      toast.success(i18n.t('managerSaved'))
      if (!signal.aborted) done?.()
    }
  })
}

function draftDeck() {
  if (!canDraft.value || locked.value || unsaved.value) return
  return run(async signal => {
    if (!await flushCanvas()) return
    const unknown = await updateCanvasAfter(() => author.draftDeck(instructions.value.trim(), signal))
    if (!signal.aborted) {
      drafting.value = false
      validateDeck.value = false
      selectedSlide.value = deck.value.slides[0]?.id
      view.value = 'slides'
      draftNotice.value = unknown.length ? 'lectureDraftReview' : 'lectureDraftReady'
    }
  }, 'lectureDraftError')
}

async function updateCanvasAfter<T>(mutation: () => Promise<T>) {
  try {
    return await mutation()
  } finally {
    await editor.value?.updateSaved(author.currentCanvas())
  }
}

function removeMedia() {
  if (locked.value || dirty.value || stale.value || !draft.value.media) return
  void run(async signal => {
    if (!await flushCanvas()) return
    await updateCanvasAfter(() => author.removeMedia(signal))
    toast.success(i18n.t('managerSaved'))
  }, 'lectureMediaRemoveError')
}

async function uploadMedia(file: File, duration: number, signal: AbortSignal) {
  if (locked.value || dirty.value) return
  mediaBusy.value = true
  try {
    if (await flushCanvas()) return await updateCanvasAfter(() => author.upload(file, duration, signal))
  } finally {
    mediaBusy.value = false
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <DiscardChangesGuard :dirty="unsaved" />
    <header class="flex shrink-0 flex-wrap items-center gap-x-2 border-b bg-background px-4">
      <div class="flex h-12 min-w-0 flex-1 items-center gap-2 max-sm:basis-full">
        <SidebarToggle class="-ms-1" />
        <Separator orientation="vertical" class="me-2 data-[orientation=vertical]:h-4" />
        <div class="min-w-0 flex-1"><LearningBreadcrumb :trail="trail" :current="draft.title" :current-lang="i18n.contentLocale" /></div>
      </div>
      <div class="flex flex-wrap items-center gap-2 py-1 max-sm:w-full max-sm:border-t">
        <ToggleGroup type="single" variant="outline" size="sm" :model-value="view" :aria-label="i18n.t('lectureEditorView')"
          @update:model-value="value => { if (value === 'slides' || value === 'canvas') view = value }">
          <ToggleGroupItem value="slides" class="px-2.5"><domain.deck aria-hidden="true" />{{ i18n.t('deckTitle') }}</ToggleGroupItem>
          <ToggleGroupItem value="canvas" class="px-2.5"><domain.board aria-hidden="true" />{{ i18n.t('lectureCanvas') }}</ToggleGroupItem>
        </ToggleGroup>
        <PublicationActions :revision="revision" :published-revision="publishedRevision" :can-publish="workspace.can.publish"
          :busy="locked" :publish-disabled="unsaved" :withdraw-disabled="unsaved" :publish-blocker="publishBlocker"
          :error="message && i18n.t(message)" @status="status" />
        <Button v-if="canDraft" variant="outline" size="sm" :disabled="locked || unsaved" @click="message = null; draftNotice = null; drafting = true">
          <Sparkles aria-hidden="true" />{{ i18n.t('lectureDraftWithAi') }}
        </Button>
        <Button variant="outline" size="sm" :aria-expanded="detailsOpen" @click="detailsOpen = true">
          <SlidersHorizontal aria-hidden="true" />{{ i18n.t('learningDetails') }}
        </Button>
      </div>
    </header>
    <WorkspaceNotice v-if="notice && !detailsOpen && !drafting" :text="i18n.t(notice.text)" :tone="notice.tone" />
    <template v-if="view === 'slides'">
      <div v-if="hasDeck || deckDirty" class="flex shrink-0 flex-wrap items-center gap-2 border-b bg-background px-3 py-1.5" role="group" :aria-label="i18n.t('deckTitle')">
        <p class="me-auto text-xs text-muted-foreground" aria-live="polite">
          {{ i18n.t(deckStale ? 'managerConflict' : deckDirty ? 'canvasPending' : 'canvasSaved') }}
        </p>
        <Button v-if="deckDirty" variant="ghost" size="sm" :disabled="locked" @click="discardDeck">{{ i18n.t(deckStale ? 'canvasUseSaved' : 'contentDiscard') }}</Button>
        <template v-if="workspace.can.narrate && hasDeck">
          <span v-if="!speechAvailable" id="lecture-narration-unavailable" class="text-xs text-muted-foreground">{{ i18n.t('lectureNarrationUnavailable') }}</span>
          <Button variant="outline" size="sm" :disabled="locked || deckDirty || !speechAvailable" :aria-busy="preparingNarration"
            :aria-describedby="!speechAvailable ? 'lecture-narration-unavailable' : undefined" @click="prepareNarration">
            <Spinner v-if="preparingNarration" />{{ i18n.t(preparingNarration ? 'lectureNarrationPreparing' : 'lectureNarrationPrepare') }}
          </Button>
        </template>
        <Button v-if="canWrite" size="sm" :disabled="locked || !deckDirty || deckStale" @click="saveDeck">
          <Spinner v-if="busy && !preparingNarration" />{{ i18n.t('deckSave') }}
        </Button>
      </div>
      <DeckEditor v-if="hasDeck" v-model:selected="selectedSlide" :deck="deck" :media="media" :acquire="acquire" :bank="bank"
        :lecture-id="lecture.id" :materials="workspace.materials" :banks="workspace.banks"
        :references="draft.references" :duration="draft.media?.durationMs" :readonly="!canWrite || busy || mediaBusy"
        :validate="validateDeck" :narration="narration" :beat="previewBeat" @busy="imageBusy = $event" @play-media="preview.pause()">
        <template #narration="{ slide }">
          <div v-if="narration?.[slide.id]" class="flex items-center justify-end border-t px-2 py-1">
            <LecturePresentationControls v-if="previewActive" v-model:captions="previewCaptions" v-model:rate="previewRate"
              :playing="previewPlaying" :loading="previewLoading"
              @toggle="previewPlaying ? preview.pause() : listenToNarration()" @replay="preview.replay()" @exit="preview.exit()" />
            <Button v-else variant="outline" size="sm" class="pointer-coarse:h-10" @click="listenToNarration">
              <Play aria-hidden="true" />{{ i18n.t('lectureNarrationListen') }}
            </Button>
          </div>
          <p v-if="previewFailed" class="px-3 py-1 text-center text-sm text-destructive" role="alert">{{ i18n.t('lectureNarrationPlaybackError') }}</p>
          <p v-else-if="previewActive && previewCaptions && previewCaption" class="mx-auto max-w-prose px-3 py-1 text-center text-sm leading-snug wrap-anywhere"
            v-bind="i18n.content">{{ previewCaption }}</p>
        </template>
      </DeckEditor>
      <div v-else class="grid min-h-0 flex-1 place-items-center overflow-y-auto bg-muted/40 p-4">
        <Empty class="max-w-md border bg-background">
          <EmptyHeader>
            <EmptyMedia variant="icon"><domain.deck aria-hidden="true" /></EmptyMedia>
            <EmptyTitle>{{ i18n.t('deckEmptyTitle') }}</EmptyTitle>
            <EmptyDescription>{{ i18n.t(canWrite ? 'deckEmpty' : 'deckEmptyReadonly') }}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent v-if="canWrite" class="flex-row flex-wrap justify-center">
            <Button v-if="canDraft" :disabled="locked || unsaved" @click="message = null; draftNotice = null; drafting = true">
              <Sparkles aria-hidden="true" />{{ i18n.t('lectureDraftWithAi') }}
            </Button>
            <Button variant="outline" :disabled="locked" @click="addTitleSlide"><Plus aria-hidden="true" />{{ i18n.t('deckStartTitle') }}</Button>
          </EmptyContent>
        </Empty>
      </div>
    </template>
    <div v-show="view === 'canvas'" class="flex min-h-0 flex-1 flex-col">
      <LearningCanvasEditor ref="editor" :canvas-key="`author:${lecture.id}`" :connection="author.connection" :acquire-deck="acquire" :recording="recording ?? undefined"
        :readonly="!canWrite || locked" :material-title="materialTitle" authoring deck @pick-slides="pickingSlides = true">
        <template #deck>
          <LectureDeckPlayer v-if="previewSlide" v-model:full="previewFull" :title="draft.title" :slide="previewSlide"
            :index="deck.slides.indexOf(previewSlide)" :total="deck.slides.length" :media="media" :acquire="acquire" :notes="0"
            @page="previewIndex = $event">
            <template #controls>
              <Button variant="ghost" size="sm" class="pointer-coarse:h-10" @click="editSlide(previewSlide.id)">
                <Pencil aria-hidden="true" />{{ i18n.t('deckEditSlide') }}
              </Button>
            </template>
            <template #quiz><QuizSlidePreview v-if="previewSlide.layout === 'quiz'" :question="previewSlide.question" :bank="bank" /></template>
          </LectureDeckPlayer>
          <Empty v-else class="size-full bg-background">
            <EmptyHeader>
              <EmptyMedia variant="icon"><domain.deck aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>{{ i18n.t('deckEmptyTitle') }}</EmptyTitle>
              <EmptyDescription>{{ i18n.t('deckCanvasHint') }}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent><Button variant="outline" @click="view = 'slides'"><domain.deck aria-hidden="true" />{{ i18n.t('deckOpenEditor') }}</Button></EmptyContent>
          </Empty>
        </template>
      </LearningCanvasEditor>
    </div>
    <LectureSlidesDialog v-model:open="pickingSlides" :materials="workspace.materials" @show="addSlides" />
    <LectureDraftDialog v-model:open="drafting" v-model:instructions="instructions" :busy="busy" :replaces="hasDeck" :error="message" @draft="draftDeck" />
    <LectureDetailsSheet v-model:open="detailsOpen" v-model:captions="captions" :lecture-id="lecture.id" :draft="draft" :revision="revision"
      :module-id="moduleId" :quizzes="quizQuestions" :bank="bank" :dirty="dirty" :stale="stale" :locked="locked" :busy="busy" :can-save="!!canSave"
      :captions-invalid="cues === null" :notice="notice" :move="moveToModule" :upload-media="uploadMedia"
      @save="save" @discard="author.discardDetails()" @remove-media="removeMedia" />
  </div>
</template>
