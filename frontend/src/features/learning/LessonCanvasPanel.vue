<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowUpRightIcon, SparklesIcon } from '@heroicons/vue/24/outline'
import { type LearningLesson, type LessonMediaMoment, type LessonSummary } from '@testready/shared'
import { learning } from './api'
import { HostedRequestError } from '@/app/http'
import LessonText from '@/ui/LessonText.vue'
import LessonMediaPlayer from '@/ui/LessonMediaPlayer.vue'
import LearningSessions from './LearningSessions.vue'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import type { CanvasConnection } from './useLearningCanvas'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import type { MessageKey } from '@/i18n/messages'

const props = defineProps<{ lesson: LearningLesson; siblings: (LessonSummary & { completed: boolean })[]; canAsk: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError]; completed: [completed: boolean]; changed: [] }>()
const i18n = useI18nStore()
const router = useRouter()
const route = useRoute()
const canvasEditor = ref<InstanceType<typeof LearningCanvasEditor>>()
const player = ref<InstanceType<typeof LessonMediaPlayer>>()
const connection: CanvasConnection = {
  load: signal => learning.canvas(props.lesson.id, signal),
  save: (canvas, signal) => learning.saveCanvas(props.lesson.id, canvas, signal),
  changeTutorOutput: (output, action, revision, position, signal) => learning.changeTutorOutput(props.lesson.id, output, action, revision, position, signal),
}
const controller = new AbortController()
onUnmounted(() => controller.abort())

const tutorButton = ref<HTMLButtonElement>()
const tutor = ref<InstanceType<typeof LearningSessions>>()
const toolError = ref<MessageKey>()
const practicePending = ref(false)
const progressPending = ref(false)
let pendingAttempt: string | undefined
const selectedCount = computed(() => canvasEditor.value?.selectedItems().length ?? 0)
const nextLesson = computed(() => props.siblings[props.siblings.findIndex(item => item.id === props.lesson.id) + 1])

async function openPractice() {
  if (!props.lesson.practice || practicePending.value) return
  practicePending.value = true
  toolError.value = undefined
  pendingAttempt ??= crypto.randomUUID()
  try {
    const { attempt } = await learning.startPractice(pendingAttempt, props.lesson.practice, controller.signal)
    if (!controller.signal.aborted) await router.push({ name: 'my-practice', params: { id: attempt.id } })
  } catch (cause) {
    handleLessonError(cause)
  } finally {
    practicePending.value = false
  }
}

async function markRead() {
  if (progressPending.value) return
  progressPending.value = true
  toolError.value = undefined
  try {
    const completed = !props.lesson.completed
    await learning.progress(props.lesson.id, props.lesson.revision, completed, controller.signal)
    if (!controller.signal.aborted) emit('completed', completed)
  } catch (cause) {
    handleLessonError(cause)
  } finally {
    progressPending.value = false
  }
}

function handleLessonError(cause: unknown) {
  if (controller.signal.aborted) return
  if (cause instanceof HostedRequestError) {
    if (cause.status === 401 || cause.status === 403) emit('denied', cause)
    if (cause.code === 'lesson_changed' || cause.status === 404) {
      emit('changed')
      return
    }
  }
  toolError.value = 'savedSaveError'
}

function openTutor(trigger = tutorButton.value ?? null) {
  canvasEditor.value?.finishEditing()
  void tutor.value?.show(trigger)
}

function askMoment(timeMs: number) {
  if (!props.lesson.media) return
  tutor.value?.show(tutorButton.value ?? null)
  tutor.value?.startNew({ id: props.lesson.media.id, revision: props.lesson.revision, timeMs })
}

function seekMoment(target: LessonMediaMoment) {
  const media = player.value
  if (!media || target.id !== props.lesson.media?.id || target.revision !== props.lesson.revision ||
      !Number.isSafeInteger(target.timeMs) || target.timeMs < 0 || target.timeMs > props.lesson.media.durationMs) return false
  void (async () => {
    await tutor.value?.close(false)
    canvasEditor.value?.focusReading()
    media.seek(target.timeMs)
  })()
  return true
}

watch([player, () => route.query], ([media, query]) => {
  if (typeof query.media !== 'string' || typeof query.revision !== 'string' || typeof query.at !== 'string') return
  if (!props.lesson.media || (media && !seekMoment({ id: query.media, revision: Number(query.revision), timeMs: Number(query.at) }))) {
    toolError.value = 'lessonChanged'
  }
}, { flush: 'post', immediate: true })

const pauseMedia = () => player.value?.pause()
const stopSpeech = () => window.speechSynthesis?.cancel()
const transcribe = (audio: Blob, signal: AbortSignal) => learning.transcribe(props.lesson.id, i18n.locale, audio, signal)

async function prepareTutor() {
  const editor = canvasEditor.value
  editor?.finishEditing()
  return editor && await editor.flush() ? editor.selectedItems().map(item => item.id) : null
}
</script>

<template>
  <LearningCanvasEditor ref="canvasEditor" :canvas-key="`lesson:${lesson.id}`" :connection="connection" :external-notice="toolError" @denied="emit('denied', $event)">
    <template #actions>
      <button ref="tutorButton" type="button" class="btn-tonal board-ask" :aria-controls="tutor?.panelId" :aria-expanded="!!tutor?.open" @click="tutor?.open ? tutor.close() : openTutor()">
        <SparklesIcon class="size-4" aria-hidden="true" />{{ i18n.t('workspaceTutorTitle') }}
      </button>
    </template>
    <template #reading>
    <div class="world-reading" :dir="localeDirection(i18n.locale)">
      <article class="world-card lesson-reading">
        <header :lang="lesson.locale" dir="auto">
          <p>{{ lesson.collectionTitle }}</p>
          <h1>{{ lesson.title }}</h1>
        </header>
        <LessonMediaPlayer v-if="lesson.media" ref="player" :media="lesson.media" :title="lesson.title" :locale="lesson.locale" :can-ask="canAsk && !tutor?.busy"
          :can-practise="!!lesson.practice" :practising="practicePending" :src="learning.media(lesson.id, lesson.media.id, lesson.revision)"
          @ask="askMoment" @play="stopSpeech" @practise="openPractice" />
        <div :lang="lesson.locale" dir="auto"><LessonText :objectives="lesson.objectives" :body="lesson.body" /></div>
        <div v-if="lesson.links.length" class="resource-links">
          <h2>{{ i18n.t('lessonLinks') }}</h2>
          <ul class="space-y-2">
            <li v-for="link in lesson.links" :key="link.url + link.title">
              <a :href="link.url" target="_blank" rel="noopener noreferrer">{{ link.title }}</a>
            </li>
          </ul>
        </div>
        <div class="lesson-actions">
          <button v-if="lesson.practice" type="button" class="btn-filled" :disabled="practicePending" @click="openPractice">
            {{ i18n.t('lessonPractise') }}<ArrowUpRightIcon class="size-4" aria-hidden="true" />
          </button>
          <button type="button" class="btn-outlined" :disabled="progressPending" :aria-pressed="lesson.completed" @click="markRead">
            {{ i18n.t(lesson.completed ? 'lessonCompleted' : 'lessonMarkComplete') }}
          </button>
          <RouterLink v-if="nextLesson" :to="{ name: 'learning-lesson', params: { id: nextLesson.id } }" class="btn-text">{{ i18n.t('lessonNext') }}</RouterLink>
        </div>
      </article>
      <section v-if="lesson.materials.length" class="world-card world-sources">
        <h2>{{ i18n.t('learningSources') }}</h2>
        <div v-for="source in lesson.materials" :key="source.materialId + ':' + source.id" class="world-source">
          <details :lang="source.locale" dir="auto">
            <summary>{{ source.title }}<small v-if="source.edition || source.locator">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</small></summary>
            <p>{{ source.text }}</p>
            <a v-if="source.sourceUrl" :href="source.sourceUrl" target="_blank" rel="noopener noreferrer">{{ i18n.t('lessonOriginalSource') }}</a>
          </details>
        </div>
      </section>
    </div>
    </template>
    <template #selection>
      <button v-if="canAsk" type="button" class="btn-text" @click="openTutor($event.currentTarget as HTMLButtonElement); tutor?.focusQuestion()">{{ i18n.t('canvasAskSelection') }}</button>
    </template>
    <template #overlay>
      <LearningSessions ref="tutor" dock :space="{ kind: 'guided', id: lesson.spaceId }" :lesson-id="lesson.id"
        :can-ask="canAsk" :prepare="prepareTutor" :selection-count="selectedCount" :transcribe="transcribe"
        :pause-media="pauseMedia" :seek-media="seekMoment"
        :save-to-canvas="async (output, action) => !!await canvasEditor?.keepTutorOutput(output, action)"
        @denied="emit('denied', $event)" />
    </template>
  </LearningCanvasEditor>
</template>

<style scoped>
.world-reading { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; align-items: start; container-type: inline-size; }
.world-card { background: rgb(var(--md-surface-container-lowest)); border: 1px solid rgb(var(--md-outline-variant)); border-radius: 1rem; overflow-wrap: anywhere; }
.lesson-reading { padding: clamp(1rem, 3vw, 1.75rem); }
.lesson-reading header p { color: rgb(var(--md-on-surface-variant)); font-size: .875rem; }
.lesson-reading h1 { font-size: clamp(1.7rem, 3.4vw, 2.75rem); font-weight: 730; line-height: 1.09; letter-spacing: -.035em; margin-top: .3rem; }
.lesson-reading :deep(.lesson-body) { font-size: 1rem; }
.lesson-actions { display: flex; flex-wrap: wrap; gap: .5rem; padding-block-start: 1rem; margin-block-start: 1rem; border-top: 1px solid rgb(var(--md-outline-variant)); }
.lesson-actions .btn-filled { display: inline-flex; align-items: center; gap: .35rem; }
.resource-links { margin-block-start: 1rem; }
.resource-links h2, .world-sources h2 { font-weight: 700; margin-block-end: .5rem; }
.resource-links a, .world-source a { color: rgb(var(--md-primary)); text-decoration: underline; }
.world-sources { padding: .95rem 1rem; min-width: 0; }
.world-source { border-top: 1px solid rgb(var(--md-outline-variant)); padding-block: .65rem; }
.world-source summary { font-weight: 650; cursor: pointer; }
.world-source small { display: block; font-size: .75rem; color: rgb(var(--md-on-surface-variant)); }
.world-source p { white-space: pre-wrap; margin-block: .5rem; }
.board-ask { display: inline-flex; align-items: center; gap: .35rem; }
@media (min-width: 820px) {
  .world-reading:has(.world-sources) { grid-template-columns: minmax(0, 2fr) minmax(13rem, 1fr); }
}
@media (max-width: 600px) {
  .board-ask { margin-inline-start: auto; min-height: 2rem; padding-inline: .5rem; font-size: .8rem; }
}
</style>
