<script setup lang="ts">
import type { RequestMessage } from '@/app/useRequestTask'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { onKeyStroke, useElementSize } from '@vueuse/core'
import { ArrowDown, ArrowLeft, BookOpen, Focus, MessageCircleQuestion, Play } from '@lucide/vue'
import {
  boardViewOf, lessonObjects, type BoardItem, type BoardPlacement, type CitationPlace, type DocumentPageRef, type LearnerLesson,
  type LearningMaterial, type MaterialReference, type TutorBoardState,
} from '@testready/shared'
import { silenceSpeech } from '@/ui/speechOutput'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import { provideTaughtPages } from './board/taughtPages'
import { useCitationSheet } from '@/tutor/citations'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import BoardTranscript from './conversations/BoardTranscript.vue'
import BoardTutor from './conversations/BoardTutor.vue'
import type { LearningConversation } from './conversations/useLearningConversation'
import BoardButton from './board/BoardButton.vue'
import BoardEditor from './board/BoardEditor.vue'
import BoardSelectionBar from './board/BoardSelectionBar.vue'
import BoardStage from './board/BoardStage.vue'
import { boardBounds, type BoardArea } from './board/board-map'
import { useBoardMaterials } from './board/board-materials'
import { usePagedDocuments } from './materials/paged-documents'
import { useBoardSelection } from './board/useBoardSelection'
import type { BoardConnection } from './board/useLearnerBoard'
import { useLessonFrames } from './lesson/frames'
import LessonFrames from './lesson/LessonFrames.vue'
import LessonPageView from './lesson/LessonPageView.vue'
import LessonPlayer from './lesson/LessonPlayer.vue'
import LessonStart from './lesson/LessonStart.vue'
import { provideLessonPlayback, type LessonPlayback } from './lesson/useLessonPlayback'
import { provideLessonMacros } from './objects/lessonMath'
import { textLanguage } from './objects/language'
import { objectLabel } from './objects/objectLabel'

/**
 * A lesson as a layer of a board: its document and the published revision a learner plays (which a question to the tutor
 * names; none in the authors' preview), how far it is played, its images, and its lecture's start card.
 */
interface LessonLayer {
  document: LearnerLesson
  revision?: number
  playback: LessonPlayback
  mediaUrl: (media: string) => string
  title: string
  objectives: string
}

/** The learner's own layer of a board: where it loads and saves, and what its document viewers can show and ask. */
interface LearnerLayer {
  key: string
  connection: BoardConnection
  /** The sections the learning or lecture cites, which the tutor may teach from when a viewer shows one. */
  citedSections?: readonly LearningMaterial[]
  readonly?: boolean
  tutor?: LearningConversation
  canAsk?: boolean
  notice?: RequestMessage
}

/**
 * Every board in Learning, one composition: a lesson (`lesson`), as a lecture shows it and its authors preview it, is a
 * layer of pages under the learner's layer (`learner`), which a learner's own board has alone. The lesson's pages are
 * frames the camera follows as it plays, with its start card and its floating player; on phones (`column`) the current
 * page shows in one column with the player docked under it, and the board stays as it was. Without a learner layer (the
 * authors' preview) the board is read-only. One selection (`selected`) holds the lesson's objects and the learner's items
 * alike, and the bar under the board names it and offers what can be done with it including asking the tutor.
 * The board stays laid out under the phone's column, so the tutor always reads it as the board has it (`tutorBoard`).
 */
const props = defineProps<{
  label: string; lesson?: LessonLayer; learner?: LearnerLayer; column?: boolean
  /** Where the citations of the board's objects open from, by placement: a lecture's lesson, and the learner's board. */
  citationPlaces?: Partial<Record<BoardPlacement, CitationPlace>>
}>()
const emit = defineEmits<{ showBoard: [open: boolean] }>()
const selected = ref<string[]>([])
const { boardWide } = useLayoutBreakpoints()
const readingColumn = useTemplateRef<HTMLElement>('readingColumn')
const { select, selectItem: selectObject } = useBoardSelection(selected, () => editor.value?.finishEditing())
const pages = provideTaughtPages(select, readingColumn)
const { reading } = pages
const returnView = ref<(() => void)>()
watch(boardWide, wide => { if (wide) reading.value = undefined })
defineSlots<{ tools?: () => unknown }>()
const thread = computed(() => props.learner?.tutor)
const tutor = computed(() => props.learner?.canAsk ? thread.value : undefined)
const discussing = computed(() => !!thread.value?.tutorOpen.value)
const readingThread = computed(() => discussing.value && !boardWide.value)
const preview = computed(() => thread.value?.inspected.value?.proposal)
const i18n = useI18nStore()
const editor = useTemplateRef<InstanceType<typeof BoardEditor>>('editor')
const stage = useTemplateRef<InstanceType<typeof BoardStage>>('stage')
const lessonFrames = useTemplateRef<InstanceType<typeof LessonFrames>>('lessonFrames')
const acquireDocument = usePagedDocuments()
const materials = useBoardMaterials()
const playback = props.lesson?.playback
provideLessonMacros(() => props.lesson?.document.macros)
if (playback) provideLessonPlayback(playback)
const showBox = (box: BoardArea, animate: boolean) => (editor.value ?? stage.value)?.showBox(box, animate)
const { frames, fitPage } = playback ? useLessonFrames(playback, showBox) : { frames: undefined, fitPage: () => {} }
// The camera fits the lesson and the tutor's work above the actual combined height of the controls.
const controls = useTemplateRef<HTMLElement>('controls')
const { height: controlsHeight } = useElementSize(controls, undefined, { box: 'border-box' })
const covered = computed(() => props.column ? 0 : controlsHeight.value)
// Leave the start card behind when the tutor takes the board before the lesson starts. Play still starts at step one.
const startPadding = computed(() => `${covered.value}px`)
const showingWork = ref(false)
// A preview uses the proposed coordinates. A kept drawing opens at the current position of the editable items.
const boardItems = computed(() => new Map(editor.value?.items.map(item => [item.id, item])))
watch(() => thread.value?.inspected.value, async reply => {
  if (!reply) {
    returnView.value = undefined
    return
  }
  const source = reading.value
  const fromLecture = props.column
  const before = showingWork.value
  const selection = [...selected.value]
  const kept = reply.drawing
  const boxes = kept && [...kept.shapes, ...kept.updates].flatMap(item => {
    const copy = boardItems.value.get(item.id)
    return copy ? [copy.box] : []
  })
  showingWork.value = true
  leaveReading()
  returnView.value = () => {
    silenceSpeech()
    if (reply.proposal) editor.value?.undoPreview(true)
    showingWork.value = before
    select(selection)
    reading.value = !boardWide.value && source && pages.steps.has(source) ? source : undefined
    if (fromLecture) emit('showBoard', false)
    if (thread.value) thread.value.tutorOpen.value = true
  }
  await nextTick()
  if (boxes?.length && thread.value?.inspected.value === reply) showBox(boardBounds(boxes), true)
})
function leaveReading() {
  silenceSpeech()
  emit('showBoard', true)
  reading.value = undefined
}
function returnToPage() {
  showingWork.value = false
  fitPage()
}
// Play restarts a finished lesson. At either end or a question stop, just show the page.
const canResume = computed(() => playback && playback.applied.value > 0 && playback.applied.value < playback.reachable.value)
async function backToLecture() {
  if (!thread.value || !playback) return
  silenceSpeech()
  thread.value.tutorOpen.value = false
  reading.value = undefined
  if (!boardWide.value) emit('showBoard', false)
  // Let the transcript restore the previous camera before following the lesson again.
  await nextTick()
  if (canResume.value) playback.play()
  else returnToPage()
}
const noItems: BoardItem[] = []
const noPreview = new Map<string, BoardItem>()

const lessonById = computed(() => new Map(props.lesson ? lessonObjects(props.lesson.document).map(item => [item.id, item]) : []))
const visible = computed(() => new Set(playback?.board.value.visible))
const currentPage = computed(() => props.lesson?.document.pages.find(page => page.id === playback?.board.value.page))
const pageNumber = computed(() => props.lesson && currentPage.value ? props.lesson.document.pages.indexOf(currentPage.value) + 1 : 0)
/** The lesson's selected objects, as they are on the board now. */
const lessonSelection = computed(() => selected.value.flatMap(id => visible.value.has(id) ? lessonById.value.get(id) ?? [] : []))
const selectedItems = computed(() => editor.value?.selectedItems ?? [])
const selectedPage = computed(() => {
  const item = selectedItems.value[0]
  if (selected.value.length !== 1 || item?.kind !== 'lesson') return
  const step = pages.step(selected.value)
  if (step !== undefined) return i18n.t('boardTaughtStep', { n: step, total: item.page.steps.length })
})
const citationSheet = props.citationPlaces ? useCitationSheet() : undefined
/** The sections the one selected object cites, a lesson object or a board item, with the place they open from. */
const selectionCites = computed(() => {
  const [object, ...rest] = [...lessonSelection.value.map(item => ({ item, placement: 'page' as const })),
    ...selectedItems.value.map(item => ({ item, placement: 'board' as const }))]
  const place = object && props.citationPlaces?.[object.placement]
  return !rest.length && place ? (object.item.cites ?? []).map(reference => ({ reference, place })) : []
})
const openCitation = (reference: MaterialReference, place: CitationPlace) => citationSheet?.open({ source: { ...reference, place } })
// Objects the lesson takes back off the board leave the selection.
watch(visible, shown => {
  const kept = selected.value.filter(id => !lessonById.value.has(id) || shown.has(id))
  if (kept.length !== selected.value.length) selected.value = kept
})
onKeyStroke('Escape', () => { if (selected.value.length && !editor.value?.editing) selected.value = [] })

defineExpose({
  reading,
  flush: () => editor.value?.flush() ?? Promise.resolve(true),
  finishEditing: () => editor.value?.finishEditing(),
  showDocument: (page: DocumentPageRef) => editor.value?.showDocument(page),
  /**
   * The board as a question to the tutor sends it, once the learner's items are saved (null when they cannot be): on a
   * lecture, the lesson's revision, its steps on the board and the box of each object they leave there as the browser
   * laid it out, the last of them shown as it ends; the selection, lesson objects and the learner's items alike; the part of the board in view, so the tutor
   * reads what is there first; and, when `attachImage`, a picture of the learner's selected drawings.
   */
  async tutorBoard(attachImage: boolean): Promise<{ board: TutorBoardState; image?: string } | null> {
    silenceSpeech()
    playback?.settle()
    const current = editor.value
    const learner = current && await current.tutorSelection(attachImage)
    if (!learner) return null
    const lesson = props.lesson?.revision !== undefined && playback
      ? { revision: props.lesson.revision, step: playback.applied.value, boxes: lessonFrames.value?.measure(playback.board.value.visible) ?? [] }
      : undefined
    const view = current.view()
    if (!view) return null
    const selection = [...lessonSelection.value.map(item => item.id), ...learner.ids]
    const board: TutorBoardState = {
      lesson, selection, view: boardViewOf(view), pageSpots: current.pageSpots(view),
      newPage: tutor.value?.newPage.value || undefined,
      taughtStep: tutor.value?.documentPage.value ? undefined : pages.step(selection),
    }
    return { board, ...learner.image && { image: learner.image } }
  },
  async keepProposal(proposal: string) {
    const kept = await editor.value?.keepProposal(proposal)
    if (!kept || kept === 'changed') {
      // Conflict recovery is on the board, under the reading column.
      if (thread.value) thread.value.tutorOpen.value = false
      if (reading.value || props.column) leaveReading()
      if (kept === 'changed') returnView.value = undefined
      return kept ?? false
    }
    return true
  },
  async discardProposal(proposal: string) {
    if (!await editor.value?.discardProposal(proposal)) {
      if (thread.value) thread.value.tutorOpen.value = false
      if (reading.value || props.column) leaveReading()
      return false
    }
    return true
  },
  ready: computed(() => !!editor.value?.ready),
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-lesson-keys>
    <div class="@container relative flex min-h-0 flex-1 flex-col">
      <BoardTranscript v-if="readingThread && thread && learner" :tutor="thread" :can-ask="!!tutor" :media-url="learner.connection.imageUrl" :items="boardItems" />
      <div v-if="reading" v-show="!readingThread" ref="readingColumn" class="flex min-h-0 flex-1 flex-col">
        <div class="flex items-center gap-2 px-2 py-1">
          <BoardButton :label="i18n.t('boardReturn')" @click="returnView ? returnView() : leaveReading()">
            <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />
          </BoardButton>
          <span class="text-sm font-medium">{{ i18n.t('boardTaughtPage') }}</span>
          <Button variant="ghost" size="sm" class="ms-auto" @click="leaveReading">{{ i18n.t('lessonOpenBoard') }}</Button>
        </div>
      </div>
      <div v-if="column && lesson && playback" v-show="!reading && !readingThread" class="min-h-0 flex-1 overflow-y-auto bg-muted p-2" data-scrolls>
        <div v-if="!playback.applied.value" class="grid min-h-full place-items-center">
          <LessonStart :title="lesson.title" :objectives="lesson.objectives" @start="playback.play()" />
        </div>
        <template v-else-if="currentPage">
          <p class="px-1 pb-1 text-xs font-medium text-muted-foreground">{{ i18n.t('lessonPage', { n: pageNumber, total: lesson.document.pages.length }) }}</p>
          <LessonPageView :page="currentPage" :board="playback.board.value" :selected="selected" :media-url="lesson.mediaUrl" v-bind="textLanguage(lesson.document.lang)"
            @select="selectObject" />
        </template>
      </div>
      <!-- Under the phone's column the board stays laid out, out of sight and inert, so the lesson's objects keep their measured boxes. -->
      <div class="flex min-h-0 flex-1 flex-col" :class="column || reading || readingThread ? 'invisible absolute inset-0' : 'relative'" :inert="column || !!reading || readingThread">
        <BoardEditor v-if="learner" ref="editor" v-model:selected="selected" :board-key="learner.key" :connection="learner.connection"
          :acquire-document="acquireDocument" :materials="materials" :preview="preview" :readonly="learner.readonly" :cited-sections="learner.citedSections"
          :can-ask-about-pages="!!tutor" :page-ask-busy="tutor?.conversation.busy.value" :external-notice="learner.notice && i18n.t(learner.notice)"
          :frames="frames" :covered-bottom="covered" @ask-page="page => tutor?.askAboutPage(page)">
          <template v-if="discussing && boardWide && thread" #conversation="{ camera, left }">
            <BoardTranscript :tutor="thread" :can-ask="!!tutor" :media-url="learner.connection.imageUrl" :items="boardItems" :camera="camera" :left="left" />
          </template>
          <template #tools>
            <BoardButton v-if="returnView" :label="i18n.t('boardReturn')" @click="returnView()">
              <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />
            </BoardButton>
            <slot name="tools" />
          </template>
          <template v-if="lesson && playback" #frames>
            <LessonFrames ref="lessonFrames" :lesson="lesson.document" :playback="playback" :frames="frames!" :selected="selected" :media-url="lesson.mediaUrl"
              @select="selectObject" @clear="selected = []" />
          </template>
          <template v-if="lesson && playback && !playback.applied.value && !showingWork && !discussing" #overlay>
            <div class="start-layer pointer-events-none absolute inset-0 z-10 grid place-items-center p-4">
              <LessonStart class="pointer-events-auto min-h-0" :title="lesson.title" :objectives="lesson.objectives" @start="playback.play()" />
            </div>
          </template>
        </BoardEditor>
        <div v-else class="relative isolate min-h-0 flex-1 overflow-hidden">
          <BoardStage ref="stage" :label="label" :items="noItems" :preview-ids="noPreview" :selected="selected" tool="select" readonly
            :frames="frames" :covered-bottom="covered">
            <template v-if="lesson && playback" #frames>
              <LessonFrames :lesson="lesson.document" :playback="playback" :frames="frames!" :selected="selected" :media-url="lesson.mediaUrl"
                @select="selectObject" @clear="selected = []" />
            </template>
          </BoardStage>
          <div v-if="lesson && playback && !playback.applied.value" class="start-layer pointer-events-none absolute inset-0 z-10 grid place-items-center p-4">
            <LessonStart class="pointer-events-auto min-h-0" :title="lesson.title" :objectives="lesson.objectives" @start="playback.play()" />
          </div>
        </div>
      </div>
      <div v-if="playback || tutor || (discussing && boardWide)" ref="controls" class="flex shrink-0 flex-col items-center justify-center"
        :class="column || reading || readingThread ? 'gap-1 bg-background pb-[env(safe-area-inset-bottom)]' : 'pointer-events-none absolute inset-x-0 bottom-0 z-20 gap-2 px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] @4xl:flex-row @4xl:items-end @4xl:gap-3 @4xl:px-4'">
        <LessonPlayer v-if="lesson && playback && !reading && !discussing" class="w-full min-w-0 max-w-3xl" :playback="playback" :lang="lesson.document.lang" :floating="!column">
          <BoardButton v-if="!column" :label="i18n.t('lessonFitPage')" class="size-9 rounded-full" @click="returnToPage"><Focus aria-hidden="true" /></BoardButton>
        </LessonPlayer>
        <div v-if="discussing && thread && (playback || boardWide)" class="pointer-events-auto flex items-center gap-2 self-center">
          <Button v-if="playback" size="sm" class="pointer-coarse:h-11" @click="backToLecture">
            <Play v-if="canResume" aria-hidden="true" /><BookOpen v-else aria-hidden="true" />
            {{ i18n.t(canResume ? 'lectureContinue' : 'lectureBack') }}
          </Button>
          <Button v-if="boardWide" variant="secondary" size="sm" class="shadow-sm" @click="thread.conversation.view.value?.jumpToLatest()">
            <ArrowDown aria-hidden="true" />{{ i18n.t('workspaceTutorLatest') }}
          </Button>
        </div>
        <BoardTutor v-if="tutor" :tutor="tutor" :prompt="lesson ? 'learningAskLecture' : 'learningAskBoard'"
          class="max-w-xl" :class="[column || reading || readingThread ? 'mb-2 w-[calc(100%-1rem)]' : 'w-full', playback && !discussing && '@4xl:w-2/5 @4xl:max-w-md @4xl:shrink-0']">
          <template v-if="selected.length || tutor.documentPage.value" #context>
            <span v-if="lessonSelection[0] && selected.length === 1" class="truncate" v-bind="textLanguage(lesson?.document.lang)">{{ objectLabel(lessonSelection[0]) }}</span>
            <span v-else-if="selectedPage">{{ selectedPage }}</span>
            <span v-else-if="selected.length">{{ i18n.t('boardItemsSelected', { n: selected.length }) }}</span>
            <span v-if="tutor.documentPage.value">{{ i18n.t('boardPageNumber', { n: tutor.documentPage.value.page }) }}</span>
          </template>
        </BoardTutor>
      </div>
    </div>
    <BoardSelectionBar v-if="learner && selected.length && !reading && !discussing" :count="selected.length" :items="selectedItems" :editable="!!editor?.editable"
      :lesson-label="lessonSelection[0] && objectLabel(lessonSelection[0])" :lang="lesson?.document.lang"
      :cites="selectionCites.length" @cite="index => openCitation(selectionCites[index]!.reference, selectionCites[index]!.place)"
      @edit="item => editor?.editItem(item.id, true)" @color="(item, color) => editor?.changeColor(item, color)" @remove="editor?.removeSelection()">
      <template #actions>
        <Button v-if="!boardWide && selected.length === 1 && selectedItems[0]?.kind === 'lesson'" variant="secondary" size="sm"
          class="pointer-coarse:h-11" @click="reading = selected[0]">
          <BookOpen aria-hidden="true" />{{ i18n.t('boardTaughtPage') }}
        </Button>
        <Button v-if="tutor && (lessonSelection.length || selectedItems.some(item => item.kind !== 'document'))" variant="secondary" size="sm" class="pointer-coarse:h-11" :disabled="tutor.conversation.busy.value" @click="tutor.askAboutSelection()">
          <MessageCircleQuestion aria-hidden="true" />{{ i18n.t('boardAskSelection') }}
        </Button>
      </template>
    </BoardSelectionBar>
  </div>
</template>

<style scoped>
.start-layer { padding-bottom: v-bind(startPadding); }
</style>
