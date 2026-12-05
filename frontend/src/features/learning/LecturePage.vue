<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { studyBreakpoints } from './breakpoints'
import { useRouter } from 'vue-router'
import { BookOpen, CircleCheck, LayoutTemplate, ListChecks, MessageCircleQuestion, Play } from '@lucide/vue'
import type { LearningCanvas, LearningLecture, RecordingMoment, QuizResult } from '@testready/shared'
import { newId } from '@testready/shared'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { learning, studyCanvas } from './api'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import LectureCard from './LectureCard.vue'
import LecturePresentationControls from './LecturePresentationControls.vue'
import LectureQuizPanel from './LectureQuizPanel.vue'
import { useLecturePresentation } from './useLecturePresentation'
import StudyMaterialCards from './StudyMaterialCards.vue'
import BoardMaterialsMenu from './BoardMaterialsMenu.vue'
import type { SlideLocation } from './canvas/slide-decks'
import StudyLayout from './StudyLayout.vue'
import StudyTutor from './StudyTutor.vue'
import MistakeBoardButton from './MistakeBoardButton.vue'
import { useStudyBoard } from './useStudyBoard'
import { useLearningStore } from './store'
import { useLearningAccess, useLearningOverview } from './learningContext'

/** The lecture's canvas, materials, checkpoint and tutor. */
const props = defineProps<{ lecture: LearningLecture; initialCanvas: LearningCanvas }>()
const overview = useLearningOverview()
const { canAsk, canPractise, canReadPractice, canUseBoards } = useLearningAccess()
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
const missed = computed(() => overview.value.attempts.find(attempt => attempt.lectureId === props.lecture.id &&
  attempt.status === 'completed' && attempt.answered > attempt.correct))

const activeQuiz = ref<string>()
const quizStates = computed(() => new Map(quizzes.value.map(quiz => [quiz.itemId, quiz.result?.correct ?? null])))
const quiz = computed(() => quizzes.value.find(quiz => quiz.itemId === activeQuiz.value))
const base = computed(() => editor.value?.baseItems ?? props.initialCanvas.base ?? [])
const wideBoard = useMediaQuery(studyBreakpoints.boardWide)
const narrow = computed(() => !wideBoard.value)
const showBoard = ref(false)
const currentStep = ref<string>()
const presentation = useLecturePresentation(base, id => quizStates.value.has(id), openQuiz)
const { step, steps, index, visited, visible, caption, captions, playing, loadingSpeech, gate } = presentation
const readingIndex = computed(() => Math.max(0, steps.value.findIndex(entry => entry.frame.id === currentStep.value)))
const readingStep = computed(() => narrow.value && !showBoard.value ? steps.value[readingIndex.value] : undefined)
const stepFrames = computed(() => steps.value.map(entry => entry.frame))

function openQuiz(id: string) {
  presentation.pause()
  editor.value?.pauseClips()
  activeQuiz.value = id
  editor.value?.select([id])
}

function nextStep(next: number, autoplay = playing.value) {
  activeQuiz.value = undefined
  editor.value?.select([])
  presentation.enter(next, autoplay)
}

function startPresentation() {
  card.value?.pause()
  tutorOpen.value = false
  nextStep(readingIndex.value, true)
}

function exitPresentation() {
  activeQuiz.value = undefined
  presentation.exit()
  editor.value?.select([])
}

function openBoard() {
  exitPresentation()
  showBoard.value = true
}

function readStep(next: number) {
  const target = steps.value[next]
  if (!target) return
  activeQuiz.value = undefined
  editor.value?.select([])
  currentStep.value = target.frame.id
}

function advanceQuiz() {
  const id = activeQuiz.value
  activeQuiz.value = undefined
  if (id) presentation.passQuiz(id)
  if (!gate.value && id && step.value) resumePresentation()
}

function resumePresentation() {
  card.value?.pause()
  editor.value?.pauseClips()
  presentation.play()
}

function discussQuiz() {
  const id = activeQuiz.value
  if (!id) return
  activeQuiz.value = undefined
  editor.value?.select([id])
  askSelection()
  presentation.passQuiz(id, false)
  chat.ask({ text: i18n.t('lectureQuizDiscussPrompt') })
}

function askStep() {
  presentation.pause()
  const current = step.value ?? readingStep.value
  const items = step.value ? visible.value : current?.items ?? []
  editor.value?.select(items.length ? items.map(item => item.id) : current ? [current.frame.id] : [])
  askSelection()
}

const { busy, message: notice, failure, run } = useRequestTask()
const needsReload = computed(() => failure.value?.code === 'lecture_changed' || failure.value?.status === 404)
let pendingAttempt: string | undefined

watch(() => props.lecture.revision, () => {
  exitPresentation()
  pendingAttempt = undefined
  notice.value = null
  failure.value = null
})

watch(() => props.initialCanvas, canvas => editor.value?.updateSaved(canvas))
watch(tutorOpen, open => { if (open) presentation.pause() })
watch(index, () => {
  if (step.value) currentStep.value = step.value.frame.id
  if (!gate.value) activeQuiz.value = undefined
})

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
  }, undefined, 'savedSaveError')
}

function complete() {
  return run(async signal => {
    const completed = !props.lecture.completed
    await learning.progress(learningId, lectureId, props.lecture.revision, completed, signal)
    if (!signal.aborted) overviews.patch(learningId, overview => ({
      lectures: overview.lectures.map(lecture => lecture.id === lectureId ? { ...lecture, completed } : lecture),
    }))
  }, undefined, 'savedSaveError')
}

function gradeQuiz(itemId: string, result: QuizResult) {
  const previous = quizzes.value.find(quiz => quiz.itemId === itemId)!
  const change = Number(result.correct) - Number(previous.result?.correct === true)
  quizzes.value = quizzes.value.map(quiz => quiz.itemId === itemId ? { ...quiz, result } : quiz)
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
  openBoard()
  if (!layout.value?.wide) tutorOpen.value = false
  void nextTick(() => {
    editor.value?.focusReading()
    card.value?.seek(target.timeMs)
  })
  return true
}

function pauseMedia() {
  card.value?.pause()
  editor.value?.pauseClips()
  presentation.pause()
}
const stopSpeech = () => { presentation.pause(); editor.value?.pauseClips() }
</script>

<template>
  <StudyLayout ref="layout" v-model:tutor="tutorOpen" :can-ask="canAsk && !step">
    <template #title><h1 class="truncate font-medium" v-bind="i18n.content">{{ lecture.title }}</h1></template>
    <template #toolbar>
      <div class="flex shrink-0 flex-wrap items-center gap-1.5 border-b bg-background px-2 py-1 sm:px-3 [&>a]:pointer-coarse:h-11 [&>button]:pointer-coarse:h-11"
        role="group" :aria-label="i18n.t('canvasOpenLecture')">
        <Button v-if="canPractise && lecture.practice" size="sm" variant="outline" :disabled="busy" @click="practise">
          <ListChecks aria-hidden="true" />{{ i18n.t(checkpoint ? 'lectureResumeCheckpoint' : 'lecturePractise') }}
        </Button>
        <Button size="sm" variant="outline" :disabled="busy" :aria-pressed="lecture.completed" @click="complete">
          <CircleCheck :class="{ 'text-primary': lecture.completed }" aria-hidden="true" />{{ i18n.t(lecture.completed ? 'lectureCompleted' : 'lectureMarkComplete') }}
        </Button>
        <MistakeBoardButton v-if="canUseBoards && canReadPractice && missed" :learning-id="lecture.learningId" :attempt="missed" :lecture-title="lecture.title" />
        <Button v-if="needsReload" size="sm" variant="outline" @click="emit('changed')">{{ i18n.t('lectureReload') }}</Button>
        <Button v-if="narrow && steps.length && !step" size="sm" variant="outline" @click="showBoard ? showBoard = false : openBoard()">
          <BookOpen v-if="showBoard" aria-hidden="true" /><LayoutTemplate v-else aria-hidden="true" />
          {{ i18n.t(showBoard ? 'lectureStepReader' : 'canvasBoard') }}
        </Button>
        <Button v-if="steps.length && !step" size="sm" @click="startPresentation"><Play aria-hidden="true" />{{ i18n.t('lecturePresent') }}</Button>
      </div>
    </template>
    <template #board>
      <LearningCanvasEditor ref="editor" :preview="chat.canvasPreview.value" :canvas-key="`lecture:${lecture.id}`" :connection="connection" :recording="recording" :external-notice="needsReload ? 'lectureChanged' : notice ?? undefined" documents
        :presentation="step && { frame: step.frame, items: step.items, visible }" :reading-presentation="narrow" :reading-step="readingStep"
        :current-step="currentStep" :quiz-id="activeQuiz" :quiz-states="quizStates"
        :slide-sources="lecture.sections" :can-ask-about-slides="canAsk" :slide-ask-busy="chat.busy.value"
        @ask-slide="askSlide" @open-board="openBoard" @quiz="openQuiz" @media-interact="presentation.pause()">
        <template #presentation>
          <LecturePresentationControls v-model:captions="captions" :index="step ? index : readingIndex" :steps="stepFrames" :reading="!step"
            :visited="visited" :playing="playing" :loading="loadingSpeech" :can-ask="canAsk" :zoomable="!narrow"
            @previous="step ? nextStep(index - 1) : readStep(readingIndex - 1)" @next="step ? nextStep(index + 1) : readStep(readingIndex + 1)"
            @jump="step ? nextStep($event) : readStep($event)" @zoom="editor?.zoomPresentation($event)"
            @toggle="playing ? presentation.pause() : resumePresentation()"
            @ask="askStep" @exit="exitPresentation" />
        </template>
        <template #captions>
          <p v-if="captions && caption" class="mx-auto grid h-18 max-w-prose content-center overflow-y-auto px-4 py-2 text-center text-sm leading-relaxed wrap-anywhere sm:h-14 sm:text-base"
            v-bind="i18n.content">{{ caption }}</p>
        </template>
        <template #quiz>
          <LectureQuizPanel v-if="quiz" :key="quiz.itemId" :learning-id="learningId" :lecture-id="lecture.id" :quiz="quiz" :gated="gate === quiz.itemId"
            :can-ask="canAsk" :tutor-busy="chat.busy.value || !chat.contextAvailable.value" @close="activeQuiz = undefined" @advance="advanceQuiz" @discuss="discussQuiz"
            @graded="gradeQuiz(quiz.itemId, $event)" @reload="emit('changed')" />
        </template>
        <template #materials>
          <BoardMaterialsMenu :sections="lecture.sections" :opened="openedKeys" :disabled="!editor?.ready"
            @toggle="toggleSection" @slides="showSlides" />
        </template>
        <template #documents>
          <LectureCard ref="card" :lecture="lecture" :can-ask="canAsk" :asking="chat.busy.value" @ask="askMoment" @play="stopSpeech" />
          <StudyMaterialCards :sections="openedSections" @close-section="toggleSection($event, false)" />
        </template>
        <template #selection>
          <Button v-if="canAsk" variant="secondary" size="sm" @click="askSelection"><MessageCircleQuestion aria-hidden="true" />{{ i18n.t('canvasAskSelection') }}</Button>
        </template>
      </LearningCanvasEditor>
    </template>
    <template #tutor>
      <StudyTutor :chat="chat" :can-ask="canAsk" prompt="learningAskLecture" closable :selection-count="selectionCount"
        :transcribe="transcribe" :save-to-canvas="saveToCanvas" :discard-drawing="discardDrawing" :seek-media="seekMoment" :pause-media="pauseMedia"
        @close="tutorOpen = false" />
    </template>
  </StudyLayout>
</template>
