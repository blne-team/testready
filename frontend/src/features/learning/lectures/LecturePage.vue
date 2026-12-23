<script setup lang="ts">
import { computed, onBeforeUnmount, ref, toRef, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useEventListener, watchDebounced } from '@vueuse/core'
import { Check, Ellipsis } from '@lucide/vue'
import { autosaveDelayMs, lessonQuestionIds, type ItemResponse, type LearningLecture, type LecturePage, type LessonAnswer, type LessonPosition } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { domainIcons as domain } from '@/ui/domainIcons'
import { boardConnection, learning, lectureMedia, lectureNarrationClip } from '../api'
import { useLearningConversation } from '../conversations/useLearningConversation'
import LearningBoard from '../LearningBoard.vue'
import { useLearningAccess, useLearningOverview } from '../learningContext'
import LectureSyllabusStatus from '../LectureSyllabusStatus.vue'
import { useLessonPlayback } from '../lesson/useLessonPlayback'
import { latestCompletedCheckpoints } from '../records/checkpointResults'
import { usePracticeStart } from '@/app/practiceHandoff'
import { lectureRoute, recordsRoute } from '../routes'
import StudyLayout from '../StudyLayout.vue'
import LectureFeedbackDialog from './LectureFeedbackDialog.vue'
import { useLearningStore } from '../store'

/**
 * A lecture taught on its board: the lesson's pages are frames under the learner's own items, built up step by step with
 * narration, waiting at questions, while the learner can pan, zoom and draw at any time. The lesson opens where the
 * learner left it, and their place is saved as they go; reaching its end, every question on the way answered, completes
 * the lecture. The tutor reads the learner’s selection, draws and
 * teaches on their board. On phones the current page is reflowed into one column, and the
 * full board opens on request.
 */
const props = defineProps<{ lecture: LearningLecture; initialBoard: LecturePage['board']; position: LessonPosition | null }>()
const emit = defineEmits<{ changed: [] }>()
const overview = useLearningOverview()
const { canAsk, canPractise, canReadPractice } = useLearningAccess()
const i18n = useI18nStore()
const router = useRouter()
const overviews = useLearningStore()
const learningId = props.lecture.learningId
const lectureId = props.lecture.id

const lesson = toRef(() => props.lecture.lesson)
const answers = useRequestTask()
/** The Worker grades and records each answer to a question stop, in one request. */
async function check(questionId: string, response: ItemResponse) {
  let result: LessonAnswer | undefined
  await answers.run(async signal => {
    result = (await learning.answer(learningId, lectureId, props.lecture.revision, questionId, response, signal)).answer
  }, 'lessonCheckFailed')
  if (!result) throw new Error('The answer was not checked')
  return result
}
const playback = useLessonPlayback(lesson, {
  audio: step => props.lecture.narration?.[step.id]?.clips.map(clip => lectureNarrationClip(lectureId, clip)),
  narration: () => props.lecture.narration, check, start: props.position,
})
const board = useTemplateRef<InstanceType<typeof LearningBoard>>('board')
// The learner's board on the lecture, through the same board routes as their own boards; the first change makes it.
const connection = boardConnection(learningId, { lectureId, board: props.initialBoard })
const tutor = useLearningConversation({
  learningId, place: { lectureId }, link: id => lectureRoute(learningId, lectureId, id), board: () => board.value,
})
const { tutorOpen } = tutor
// The board's layers, made once and again only when what they hold changes, so the lesson's objects are not drawn again
// whenever this page renders.
const mediaUrl = (media: string) => lectureMedia(lectureId, media)
const lessonLayer = computed(() => ({
  document: lesson.value, revision: props.lecture.revision, playback, mediaUrl, title: props.lecture.title, objectives: props.lecture.objectives,
}))
const learnerLayer = computed(() => ({ key: `lecture:${lectureId}`, connection, tutor, canAsk: canAsk.value }))
const citationPlaces = { page: { kind: 'lesson', learningId, lectureId } } as const

/**
 * Feedback on a staff learning's lecture, from the button in the lecture's header, sent with where the learner is: the
 * page (from 1) and the step on it (from 0). The lesson pauses while they write.
 */
const canSendFeedback = computed(() => !overview.value.owned)
const feedbackOpen = ref(false)
function openFeedback() {
  playback.pause()
  feedbackOpen.value = true
}
const feedbackPlace = computed(() => {
  const current = playback.current.value
  return {
    revision: props.lecture.revision,
    page: current ? playback.pages.value.indexOf(current.page) + 1 : 1,
    step: playback.applied.value && current ? current.number : 0,
  }
})

/** Phones show the current page in one column; the board opens on request. */
const { boardWide: wide } = useLayoutBreakpoints()
const boardOpen = ref(false)
const column = computed(() => !wide.value && !boardOpen.value)

const completed = computed(() => !!overview.value.lectures.find(item => item.id === lectureId)?.completed)
const checkpoint = computed(() => overview.value.attempts.find(attempt => attempt.lectureId === lectureId && attempt.status === 'in_progress'))
const latestCheckpoint = computed(() => latestCompletedCheckpoints(overview.value.attempts).get(lectureId))
const canTakeCheckpoint = computed(() => canPractise.value && !!props.lecture.practice)
const checkpointLabel = computed(() => checkpoint.value ? 'lectureResumeCheckpoint' : latestCheckpoint.value ? 'lectureRetakeCheckpoint' : 'lectureTakeCheckpoint')
const checkpointStart = usePracticeStart()
const { busy, message: notice, failure } = checkpointStart
const progress = useRequestTask()
const needsReload = computed(() => [failure.value, progress.failure.value, answers.failure.value].some(cause => cause?.code === 'lecture_changed' || cause?.status === 404))

/** Whether a step finishes the lesson: its last step on the board, every question stop answered. */
const finishes = (step: number) => step === playback.total.value && lessonQuestionIds(lesson.value).every(id => playback.solved.value.includes(id))
let savedStep = props.position?.step ?? 0

function markCompleted() {
  if (!completed.value) overviews.patch(learningId, current => ({
    lectures: current.lectures.map(item => item.id === lectureId ? { ...item, completed: true } : item),
  }))
}

/**
 * Saves where the learner is, when it changed since the last save, one request at a time (a save that ends with the
 * learner moved on saves again). `leaving` sends it as the page goes away, without waiting for its answer here.
 */
function savePosition(leaving = false) {
  const step = playback.applied.value
  if (step === savedStep) return
  const done = finishes(step)
  if (leaving) {
    savedStep = step
    void learning.saveProgress(learningId, lectureId, props.lecture.revision, step, true, new AbortController().signal)
      .then(() => { if (done) markCompleted() }, () => {})
    return
  }
  if (progress.busy.value) return
  void progress.run(async signal => {
    await learning.saveProgress(learningId, lectureId, props.lecture.revision, step, false, signal)
    if (signal.aborted) return
    savedStep = step
    if (done) markCompleted()
  }, 'savedSaveError').then(() => { if (!progress.message.value) savePosition() })
}
watchDebounced(playback.applied, () => savePosition(), { debounce: autosaveDelayMs })
// Leaving the page or the tab saves at once.
useEventListener(window, 'pagehide', () => savePosition(true))
useEventListener(document, 'visibilitychange', () => { if (document.visibilityState === 'hidden') savePosition(true) })
onBeforeUnmount(() => savePosition(true))
watch(tutorOpen, open => { if (open) playback.settle() })


/** Resumes the lecture's checkpoint in progress, or starts one. */
function practise() {
  const practice = props.lecture.practice
  if (!practice) return
  if (checkpoint.value) void router.push({ name: 'my-practice', params: { id: checkpoint.value.id } })
  else void checkpointStart.start({ ...practice, lectureId })
}

const shownNotice = computed(() => notice.value ?? answers.message.value ?? progress.message.value)
</script>

<template>
  <StudyLayout :tutor="tutor" :can-ask="canAsk">
    <template #title>
      <h1 class="truncate font-medium" v-bind="i18n.content">{{ lecture.title }}</h1>
      <RouterLink v-if="latestCheckpoint && canReadPractice" :to="recordsRoute(learningId)"
        class="block w-fit text-primary underline-offset-2 hover:underline"><LectureSyllabusStatus :checkpoint="latestCheckpoint" /></RouterLink>
      <span v-else-if="completed" class="flex items-center gap-1 text-xs text-muted-foreground">
        <Check class="size-3 text-primary" aria-hidden="true" />{{ i18n.t('lectureCompleted') }}
      </span>
    </template>
    <template #actions>
      <Button v-if="!wide && !board?.reading && !tutorOpen" variant="outline" size="sm" class="pointer-coarse:h-11" :aria-pressed="boardOpen" @click="boardOpen = !boardOpen">
        <domain.lecture v-if="boardOpen" aria-hidden="true" /><domain.board v-else aria-hidden="true" />
        {{ i18n.t(boardOpen ? 'lessonShowPage' : 'lessonOpenBoard') }}
      </Button>
      <Button v-if="canTakeCheckpoint" size="sm" class="hidden sm:inline-flex" :disabled="busy" @click="practise">
        <domain.checkpoint aria-hidden="true" />{{ i18n.t(checkpointLabel) }}
      </Button>
      <Button v-if="canSendFeedback" variant="outline" size="sm" class="pointer-coarse:h-11 max-sm:px-2.5" :aria-label="i18n.t('lectureFeedback')"
        aria-haspopup="dialog" :aria-expanded="feedbackOpen" @click="openFeedback">
        <domain.lectureFeedback aria-hidden="true" /><span class="max-sm:hidden">{{ i18n.t('lectureFeedback') }}</span>
      </Button>
      <DropdownMenu v-if="canTakeCheckpoint || latestCheckpoint">
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-10" :aria-label="i18n.t('lectureActions')"><Ellipsis aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem v-if="canTakeCheckpoint" :disabled="busy" @select="practise"><domain.checkpoint aria-hidden="true" />{{ i18n.t(checkpointLabel) }}</DropdownMenuItem>
          <DropdownMenuItem v-if="latestCheckpoint" as-child>
            <RouterLink :to="recordsRoute(learningId)"><domain.checkpointResults aria-hidden="true" />{{ i18n.t('learningRecords') }}</RouterLink>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </template>
    <template v-if="shownNotice" #toolbar>
      <WorkspaceNotice class="shrink-0 border-b" :text="i18n.t(shownNotice)" tone="error">
        <Button v-if="needsReload" size="sm" variant="outline" @click="emit('changed')">{{ i18n.t('lectureReload') }}</Button>
      </WorkspaceNotice>
    </template>
    <template #board>
      <LearningBoard ref="board" @show-board="boardOpen = $event" :label="i18n.t('board')" :column="column" :lesson="lessonLayer" :learner="learnerLayer"
        :citation-places="citationPlaces" />
    </template>
  </StudyLayout>
  <LectureFeedbackDialog v-if="canSendFeedback" v-model:open="feedbackOpen" :learning-id="learningId" :lecture-id="lectureId" :where="feedbackPlace" />
</template>
