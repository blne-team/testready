<script setup lang="ts">
import { computed, ref, toRef, watch } from 'vue'
import { ArrowRight, Check } from '@lucide/vue'
import type { ItemResponse, LearningLecture, LessonPosition } from '@testready/shared'
import { useAttemptStart } from '@/app/content/attempts'
import { useRequestTask } from '@/app/requests/useRequestTask'
import SurfaceHeader from '@/ui/page/SurfaceHeader.vue'
import { learningTrail } from '@/app/content/courses'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { useAssistantPlace } from '@/assistant/place'
import { useLearning } from '../overview/learningContext'
import LessonBoard from '@/lesson/player/LessonBoard.vue'
import { useLessonPlayback } from '@/lesson/player/useLessonPlayback'
import { placeOf, syllabusModules } from '../overview/outline'
import { lectureMedia, lectureNarrationClip, studyApi } from '../studyApi'
import LectureFeedbackDialog from './LectureFeedbackDialog.vue'
import { usePlace } from './usePlace'
import ContentName from '@/ui/text/ContentName.vue'

/**
 * A lecture being studied: its lesson, played from where the learner left it, with their answers graded and their place
 * kept as they go, and then what comes after it: its checkpoint, and the next lecture.
 */
const props = defineProps<{ lecture: LearningLecture; position: LessonPosition | null }>()
const emit = defineEmits<{ changed: [] }>()
const { overview, studied } = useLearning()
const i18n = useI18nStore()
const { boardWide } = useLayoutBreakpoints()
const { learningId, id: lectureId, revision } = props.lecture

const answers = useRequestTask()
async function check(questionId: string, response: ItemResponse) {
  let graded
  await answers.run(async signal => { graded = (await studyApi.answer(learningId, lectureId, revision, questionId, response, signal)).answer }, 'lessonCheckFailed')
  if (!graded) throw new Error('The answer was not checked')
  return graded
}
const playback = useLessonPlayback(toRef(() => props.lecture.lesson), {
  audio: step => props.lecture.narration?.[step.id]?.clips.map(clip => lectureNarrationClip(lectureId, clip)), narration: () => props.lecture.narration, check, start: props.position,
})
const listed = computed(() => overview.value.lectures.find(({ id }) => id === lectureId))
const place = usePlace(props.lecture, props.position, playback, listed.value?.completed ?? false)
watch([() => playback.applied.value > 0, place.completed], ([started, completed]) => studied(lectureId, { started, completed }))

const next = computed(() => {
  const lectures = syllabusModules(overview.value.modules, overview.value.lectures).flatMap(module => module.lectures)
  return lectures[lectures.findIndex(({ id }) => id === lectureId) + 1]
})
const checkpoint = useAttemptStart()
/** The learner's attempts at this lecture's checkpoint, newest first: one under way is gone on with. */
const taken = computed(() => overview.value.attempts.filter(attempt => attempt.lectureId === lectureId))
const running = computed(() => taken.value.find(attempt => attempt.status === 'in_progress'))

const feedbackOpen = ref(false)
function openFeedback() {
  playback.pause()
  feedbackOpen.value = true
}
/** Where the learner is: the page, from 1, and the step on it, from 0. */
const where = computed(() => {
  const at = playback.current.value
  return { revision, page: at ? playback.pages.value.indexOf(at.page) + 1 : 1, step: playback.applied.value && at ? at.number : 0 }
})

useAssistantPlace(() => ({
  place: { kind: 'lecture', learningId, lectureId, step: playback.applied.value },
  label: i18n.t('assistantStep', { n: i18n.n(Math.max(1, playback.applied.value)), title: props.lecture.title }),
}))

const tasks = [checkpoint, answers, place]
const message = computed(() => tasks.map(task => task.message.value).find(Boolean))
/** Another revision was published, or the lecture closed: only reading it again shows what there is now. */
const stale = computed(() => tasks.some(({ failure }) => failure.value?.code === 'lecture_changed' || failure.value?.status === 404))
</script>

<template>
  <div class="flex h-full min-h-0 flex-1 flex-col">
    <SurfaceHeader :trail="learningTrail(placeOf(overview), i18n.t)">
      <ContentName>{{ lecture.title }}</ContentName>
      <template #actions>
        <span v-if="place.completed.value" class="flex items-center gap-1 text-sm text-primary"><Check class="size-4" aria-hidden="true" /><span class="max-sm:sr-only">{{ i18n.t('lectureCompleted') }}</span></span>
        <Button v-if="!overview.owned" variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="i18n.t('lectureFeedback')" aria-haspopup="dialog" @click="openFeedback">
          <domain.lectureFeedback aria-hidden="true" /><span class="max-md:hidden">{{ i18n.t('lectureFeedback') }}</span>
        </Button>
        <Button v-if="running" size="sm" class="pointer-coarse:h-11" as-child>
          <RouterLink :to="{ name: 'attempt', params: { attemptId: running.id } }"><domain.checkpoint aria-hidden="true" />{{ i18n.t('lectureResumeCheckpoint') }}</RouterLink>
        </Button>
        <!-- Before the lesson is over a phone has better use for the room. -->
        <Button v-else-if="lecture.practice" size="sm" class="pointer-coarse:h-11" :class="!place.completed.value && !taken.length && 'max-sm:hidden'" :variant="place.completed.value && !taken.length ? 'default' : 'outline'" :disabled="checkpoint.busy.value"
          @click="checkpoint.start({ kind: 'checkpoint', lectureId })">
          <domain.checkpoint aria-hidden="true" />{{ i18n.t(taken.length ? 'lectureRetakeCheckpoint' : 'lectureTakeCheckpoint') }}
        </Button>
        <Button v-if="next && place.completed.value" size="sm" class="pointer-coarse:h-11" :variant="lecture.practice && !taken.length ? 'outline' : 'default'" as-child>
          <RouterLink :to="{ name: 'lecture', params: { lectureId: next.id } }">{{ i18n.t('lectureNext') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink>
        </Button>
      </template>
    </SurfaceHeader>
    <WorkspaceNotice v-if="message" class="shrink-0 rounded-none border-x-0 border-t-0" :text="i18n.t(message)" tone="error">
      <Button v-if="stale" size="sm" variant="outline" @click="emit('changed')">{{ i18n.t('lectureReload') }}</Button>
    </WorkspaceNotice>
    <LessonBoard :label="i18n.t('board')" :document="lecture.lesson" :playback="playback" :media-url="media => lectureMedia(lectureId, media)" :title="lecture.title" :objectives="lecture.objectives"
      :column="!boardWide" />
    <LectureFeedbackDialog v-if="!overview.owned" v-model:open="feedbackOpen" :learning-id="learningId" :lecture-id="lectureId" :where="where" />
  </div>
</template>
