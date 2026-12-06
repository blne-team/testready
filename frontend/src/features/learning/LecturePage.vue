<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { studyBreakpoints } from './breakpoints'
import { useRouter } from 'vue-router'
import { Check, CircleCheck, Ellipsis, MessageCircleQuestion, Play } from '@lucide/vue'
import type { LearningCanvas, LearningLecture, RecordingMoment, QuizResult } from '@testready/shared'
import { newId, slideText } from '@testready/shared'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { learning, lectureSlideImage, studyCanvas } from './api'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import LectureCard from './LectureCard.vue'
import LecturePresentationControls from './LecturePresentationControls.vue'
import LectureQuizPanel from './LectureQuizPanel.vue'
import { useLecturePresentation } from './useLecturePresentation'
import StudyMaterialCards from './StudyMaterialCards.vue'
import BoardMaterialsMenu from './BoardMaterialsMenu.vue'
import { useSlideDecks, type SlideLocation } from './canvas/slide-decks'
import LectureDeckPlayer from './deck/LectureDeckPlayer.vue'
import LectureDeckReader from './deck/LectureDeckReader.vue'
import type { SlideMedia } from './deck/slideContext'
import StudyLayout from './StudyLayout.vue'
import StudyTutor from './StudyTutor.vue'
import { latestCompletedCheckpoints } from './checkpointResults'
import { sectionLabel } from './sourceLabel'
import { recordsRoute } from './routes'
import { useStudyBoard } from './useStudyBoard'
import { useLearningStore } from './store'
import { useLearningAccess, useLearningOverview } from './learningContext'
import { domainIcons as domain } from '@/ui/domainIcons'

/** The lecture's canvas, materials, checkpoint and tutor. */
const props = defineProps<{ lecture: LearningLecture; initialCanvas: LearningCanvas }>()
const overview = useLearningOverview()
const { canAsk, canPractise, canReadPractice } = useLearningAccess()
const emit = defineEmits<{ changed: [] }>()
const i18n = useI18nStore()
const router = useRouter()
const practiceHandoff = usePracticeHandoff()
const overviews = useLearningStore()
const card = ref<InstanceType<typeof LectureCard>>()
const layout = ref<InstanceType<typeof StudyLayout>>()
const learningId = props.lecture.learningId
const lectureId = props.lecture.id
const connection = studyCanvas('lecture', learningId, lectureId, props.initialCanvas)
const quizzes = ref(props.lecture.quizzes)
watch(() => props.lecture.quizzes, value => { quizzes.value = value })
const {
  editor, tutorOpen, chat, selectionCount, openedKeys, openedSections, toggleSection,
  showSlides, askSlide: discussSlide, askSelection: discussSelection, saveToCanvas, discardDrawing, transcribe,
} = useStudyBoard(connection, () => props.lecture.sections, {
  learningId: props.lecture.learningId,
  anchor: { lectureId: props.lecture.id },
})
const recording = computed(() => {
  const media = props.lecture.media
  return media ? {
    id: media.id, url: learning.media(learningId, lectureId, media.id, props.lecture.revision), contentType: media.contentType,
  } : undefined
})
const checkpoint = computed(() => overview.value.attempts.find(attempt => attempt.lectureId === props.lecture.id && attempt.status === 'in_progress'))
const latestCheckpoint = computed(() => latestCompletedCheckpoints(overview.value.attempts).get(lectureId))
const checkpointScore = computed(() => {
  const attempt = latestCheckpoint.value
  return attempt && i18n.t('learningSyllabusCheckpointScore', { correct: attempt.correct, total: attempt.questionCount })
})
const canTakeCheckpoint = computed(() => canPractise.value && !!props.lecture.practice)
const checkpointLabel = computed(() => checkpoint.value ? 'lectureResumeCheckpoint' : latestCheckpoint.value ? 'lectureRetakeCheckpoint' : 'lectureTakeCheckpoint')
const finishLabel = computed(() => {
  if (!props.lecture.practice) return props.lecture.completed ? undefined : 'lectureMarkComplete'
  if (canTakeCheckpoint.value && (checkpoint.value || !latestCheckpoint.value)) return checkpointLabel.value
})

const quizBySlide = computed(() => new Map(quizzes.value.map(quiz => [quiz.slideId, quiz])))
const slides = computed(() => props.lecture.deck.slides)
const slideNumbers = computed(() => new Map(slides.value.map((slide, index) => [slide.id, index + 1])))
const slideNumber = (id: string) => slideNumbers.value.get(id)
const acquire = useSlideDecks()
const media = computed<SlideMedia>(() => ({
  image: id => lectureSlideImage(lectureId, id),
  document: learning.document,
  sourceLabel(reference) {
    const section = props.lecture.sections.find(source => source.materialId === reference.materialId &&
      source.revision === reference.revision && source.id === reference.sectionId)
    return section && sectionLabel(section, section.locator)
  },
  recording: recording.value,
}))
const wideBoard = useMediaQuery(studyBreakpoints.boardWide)
const reader = ref(!wideBoard.value)
const full = ref(false)
const narration = computed(() => props.lecture.narration)
const presentation = useLecturePresentation(slides, narration, lectureId, id => !!quizBySlide.value.get(id)?.result)
const { slide, index, active, playing, loading, failed, rate, captions, caption, visibleBeat, waiting, blockNext } = presentation
const askAvailable = computed(() => canAsk.value && !chat.busy.value && chat.contextAvailable.value)
const noteCount = (id: string) => editor.value?.slideNotes(id).length ?? 0

function openSlide(id: string) {
  const number = slideNumber(id)
  if (number === undefined) return
  presentation.exit()
  presentation.enter(number - 1, false)
}

async function showNotes(id: string, add: boolean) {
  openSlide(id)
  reader.value = false
  await nextTick()
  if (add) editor.value?.addNote({ slide: id })
  else editor.value?.revealNotes({ slide: id })
}

function askDeckSlide(id: string) {
  const number = slideNumber(id)
  if (number === undefined || !askAvailable.value) return
  const current = slides.value[number - 1]!
  const question = quizBySlide.value.get(id)?.question
  const text = [question?.stem, slideText(current)].filter(Boolean).join('\n')
  pauseExcept()
  editor.value?.select([])
  tutorOpen.value = true
  chat.startNew({ number, text })
}

function discussQuiz(id: string) {
  full.value = false
  askDeckSlide(id)
  chat.ask({ text: i18n.t('lectureQuizDiscussPrompt') })
}

function startPresentation() {
  reader.value = false
  pauseExcept('narration')
  tutorOpen.value = false
  if (!wideBoard.value) full.value = true
  presentation.play()
  void nextTick(() => editor.value?.focusDeck())
}

function changeSlide(next: number) {
  const autoplay = playing.value || waiting.value
  pauseExcept('narration')
  presentation.enter(next, autoplay)
}

function switchMode() {
  if (!reader.value) presentation.exit()
  reader.value = !reader.value
  if (!reader.value) void nextTick(() => editor.value?.focusDeck())
}

function togglePlayback(replay = false) {
  if (playing.value && !replay) {
    presentation.pause()
    return
  }
  pauseExcept('narration')
  if (replay) presentation.replay()
  else presentation.play()
}

const { busy, message: notice, failure, run } = useRequestTask()
const needsReload = computed(() => failure.value?.code === 'lecture_changed' || failure.value?.status === 404)
let pendingAttempt: string | undefined

watch(() => props.lecture.revision, () => {
  presentation.exit()
  presentation.enter(0, false)
  pendingAttempt = undefined
  notice.value = null
  failure.value = null
})

watch(() => props.initialCanvas, canvas => editor.value?.updateSaved(canvas))
watch(tutorOpen, open => { if (open) presentation.pause() })
watch(full, open => { if (!open) presentation.pause() })

function askSlide(slide: SlideLocation) {
  presentation.pause()
  discussSlide(slide)
}

function practise() {
  const practice = props.lecture.practice
  if (!practice) return
  return run(async signal => {
    if (checkpoint.value) {
      await router.push({ name: 'my-practice', params: { id: checkpoint.value.id } })
      return
    }
    pendingAttempt ??= newId()
    const id = pendingAttempt
    await practiceHandoff.start(id, { ...practice, lectureId }, signal)
    if (!signal.aborted) await router.push({ name: 'my-practice', params: { id } })
  }, 'savedSaveError')
}

function complete() {
  return run(async signal => {
    const completed = !props.lecture.completed
    await learning.progress(learningId, lectureId, props.lecture.revision, completed, signal)
    if (!signal.aborted) overviews.patch(learningId, overview => ({
      lectures: overview.lectures.map(lecture => lecture.id === lectureId ? { ...lecture, completed } : lecture),
    }))
  }, 'savedSaveError')
}

function finishLecture() {
  return props.lecture.practice ? practise() : complete()
}

function gradeQuiz(slideId: string, result: QuizResult) {
  const previous = quizBySlide.value.get(slideId)
  if (!previous) return
  const change = Number(result.correct) - Number(previous.result?.correct === true)
  quizzes.value = quizzes.value.map(quiz => quiz.slideId === slideId ? { ...quiz, result } : quiz)
  if (change) overviews.patch(learningId, overview => ({
    lectures: overview.lectures.map(lecture => lecture.id === lectureId ? { ...lecture, quizzesCorrect: lecture.quizzesCorrect + change } : lecture),
  }))
}

function askMoment(timeMs: number) {
  presentation.pause()
  if (!props.lecture.media) return
  tutorOpen.value = true
  chat.startNew({ id: props.lecture.media.id, revision: props.lecture.revision, timeMs })
}

function askSelection() {
  presentation.pause()
  discussSelection()
}

function seekMoment(target: RecordingMoment) {
  const media = props.lecture.media
  if (!media || target.id !== media.id || target.revision !== props.lecture.revision) return false
  reader.value = false
  if (!layout.value?.wide) tutorOpen.value = false
  void nextTick(() => {
    editor.value?.focusReading()
    card.value?.seek(target.timeMs)
  })
  return true
}

/**
 * Keeps one player going at a time: pauses the lecture recording, the clips on the board (the deck's included, as the
 * deck sits on the board) and the narration, apart from the one starting.
 */
function pauseExcept(starting?: 'recording' | 'board' | 'narration') {
  if (starting !== 'recording') card.value?.pause()
  if (starting !== 'board') editor.value?.pauseClips()
  if (starting !== 'narration') presentation.pause()
}
</script>

<template>
  <StudyLayout ref="layout" v-model:tutor="tutorOpen" :can-ask="canAsk">
    <template #title>
      <h1 class="truncate font-medium" v-bind="i18n.content">{{ lecture.title }}</h1>
      <RouterLink v-if="checkpointScore && canReadPractice" :to="recordsRoute(learningId)"
        class="block w-fit text-xs font-medium tabular-nums text-primary underline-offset-2 hover:underline">{{ checkpointScore }}</RouterLink>
      <span v-else-if="checkpointScore" class="block text-xs tabular-nums text-muted-foreground">{{ checkpointScore }}</span>
      <span v-else-if="lecture.completed" class="flex items-center gap-1 text-xs text-muted-foreground">
        <Check class="size-3 text-primary" aria-hidden="true" />{{ i18n.t('lectureCompleted') }}
      </span>
    </template>
    <template #actions>
      <Button v-if="finishLabel" size="sm" class="hidden max-w-full whitespace-normal sm:inline-flex" :disabled="busy" @click="finishLecture">
        <domain.checkpoint v-if="lecture.practice" aria-hidden="true" /><CircleCheck v-else aria-hidden="true" />{{ i18n.t(finishLabel) }}
      </Button>
      <Button v-if="!active" size="sm" class="pointer-coarse:h-10" @click="startPresentation">
        <Play aria-hidden="true" />{{ i18n.t('lecturePresent') }}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('lectureActions')"><Ellipsis aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem v-if="canTakeCheckpoint" :disabled="busy" @select="practise"><domain.checkpoint aria-hidden="true" />{{ i18n.t(checkpointLabel) }}</DropdownMenuItem>
          <DropdownMenuItem :disabled="busy" @select="complete">
            <CircleCheck aria-hidden="true" />{{ i18n.t(lecture.completed ? 'lectureMarkIncomplete' : lecture.practice ? 'lectureCompleteWithoutCheckpoint' : 'lectureMarkComplete') }}
          </DropdownMenuItem>
          <DropdownMenuItem @select="switchMode">
            <domain.board v-if="reader" aria-hidden="true" /><domain.slideReader v-else aria-hidden="true" />{{ i18n.t(reader ? 'canvasBoard' : 'deckReader') }}
          </DropdownMenuItem>
          <DropdownMenuItem v-if="latestCheckpoint" as-child>
            <RouterLink :to="recordsRoute(learningId)"><domain.checkpointResults aria-hidden="true" />{{ i18n.t('learningCheckpointResults') }}</RouterLink>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>
    <template #toolbar>
      <div v-if="needsReload" class="shrink-0 border-b bg-background px-2 py-1">
        <Button size="sm" variant="outline" @click="emit('changed')">{{ i18n.t('lectureReload') }}</Button>
      </div>
    </template>
    <template #board>
      <LectureDeckReader v-if="reader" :deck="lecture.deck" :media="media" :acquire="acquire" :note-count="noteCount"
        :can-annotate="!!editor?.ready" :show-ask="canAsk" :can-ask="askAvailable"
        @note="showNotes($event, true)" @reveal="showNotes($event, false)" @ask="askDeckSlide" @play-media="pauseExcept()">
        <template #quiz="{ id }">
          <LectureQuizPanel v-if="quizBySlide.get(id)" :learning-id="learningId" :lecture-id="lectureId" :quiz="quizBySlide.get(id)!"
            :gated="false" :can-ask="canAsk" :tutor-busy="!askAvailable"
            @graded="gradeQuiz(id, $event)" @discuss="discussQuiz(id)" @reload="emit('changed')" />
        </template>
      </LectureDeckReader>
      <div v-show="!reader" class="flex min-h-0 min-w-0 flex-1 flex-col">
        <LearningCanvasEditor ref="editor" :preview="chat.canvasPreview.value" :canvas-key="`lecture:${lecture.id}`"
          :connection="connection" :acquire-deck="acquire" :recording="recording" :external-notice="needsReload ? 'lectureChanged' : notice ?? undefined" documents deck
          :slide-number="slideNumber" :slide-sources="lecture.sections" :can-ask-about-slides="canAsk" :slide-ask-busy="chat.busy.value"
          @ask-slide="askSlide" @open-slide="openSlide" @media-interact="presentation.pause()">
          <template #deck>
            <LectureDeckPlayer v-if="!reader && slide" v-model:full="full" :title="lecture.title" :slide="slide"
              :index="index" :total="slides.length" :media="media" :acquire="acquire" :beat="visibleBeat" :block-next="blockNext"
              :notes="noteCount(slide.id)" :can-annotate="editor?.ready" :show-ask="canAsk" :can-ask="askAvailable"
              @page="changeSlide" @play-media="pauseExcept('board')" @note="showNotes(slide.id, true)"
              @reveal="showNotes(slide.id, false)" @ask="askDeckSlide(slide.id)">
              <template #controls>
                <LecturePresentationControls v-if="active" v-model:captions="captions" v-model:rate="rate" :playing="playing" :loading="loading" :waiting="waiting"
                  @toggle="togglePlayback()" @replay="togglePlayback(true)" @exit="presentation.exit(); full = false" />
              </template>
              <template #captions>
                <p v-if="failed" class="px-3 py-1 text-center text-sm text-destructive" role="alert">{{ i18n.t('lectureNarrationPlaybackError') }}</p>
                <p v-else-if="active && captions && caption" class="mx-auto max-w-prose px-3 py-1 text-center text-sm leading-snug wrap-anywhere"
                  v-bind="i18n.content">{{ caption }}</p>
              </template>
              <template #quiz>
                <LectureQuizPanel v-if="quizBySlide.get(slide.id)" :key="slide.id" :learning-id="learningId" :lecture-id="lectureId" :quiz="quizBySlide.get(slide.id)!"
                  :gated="waiting" :can-ask="canAsk" :tutor-busy="!askAvailable"
                  @graded="gradeQuiz(slide.id, $event)" @advance="presentation.advance()" @discuss="discussQuiz(slide.id)" @reload="emit('changed')" />
              </template>
            </LectureDeckPlayer>
          </template>
          <template #materials>
            <BoardMaterialsMenu :sections="lecture.sections" :opened="openedKeys" :disabled="!editor?.ready"
              @toggle="toggleSection" @slides="showSlides" />
          </template>
          <template #documents>
            <LectureCard ref="card" :lecture="lecture" :recording="recording" :can-ask="canAsk" :asking="chat.busy.value" @ask="askMoment" @play="pauseExcept('recording')" />
            <StudyMaterialCards :sections="openedSections" @close-section="toggleSection($event, false)" />
          </template>
          <template #selection>
            <Button v-if="canAsk" variant="secondary" size="sm" @click="askSelection"><MessageCircleQuestion aria-hidden="true" />{{ i18n.t('canvasAskSelection') }}</Button>
          </template>
        </LearningCanvasEditor>
      </div>
    </template>
    <template #tutor>
      <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskLecture" closable :selection-count="selectionCount"
        :transcribe="transcribe" :save-to-canvas="saveToCanvas" :discard-drawing="discardDrawing" :seek-media="seekMoment" :pause-media="pauseExcept"
        @close="tutorOpen = false" />
    </template>
  </StudyLayout>
</template>
