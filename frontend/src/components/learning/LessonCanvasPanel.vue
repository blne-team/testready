<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, useId } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowUpRightIcon, SparklesIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { learningToolLimits, type CanvasItem, type LearningLesson, type LessonMaterial, type Locale, type LessonSummary, type TutorFollowUp } from '@exameow/shared'
import { learning } from '@/api/learning'
import { hosted, HostedRequestError } from '@/api/hosted'
import LessonText from './LessonText.vue'
import HostedTutorChat from '@/components/workspace/HostedTutorChat.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useI18nStore } from '@/stores/i18n'
import type { CanvasConnection } from '@/composables/useLearningCanvas'
import LearningCanvasEditor from './LearningCanvasEditor.vue'
import type { MessageKey } from '@/config/copy'

const props = defineProps<{ lesson: LearningLesson; siblings: (LessonSummary & { completed: boolean })[]; canAsk: boolean }>()
const emit = defineEmits<{ denied: [error: HostedRequestError]; completed: [completed: boolean]; changed: [] }>()
const i18n = useI18nStore()
const router = useRouter()
const canvasEditor = ref<InstanceType<typeof LearningCanvasEditor>>()
const connection: CanvasConnection = {
  load: signal => learning.canvas(props.lesson.id, signal),
  save: (canvas, signal) => learning.saveCanvas(props.lesson.id, canvas, signal),
  changeTutorOutput: (output, action, revision, position, signal) => learning.changeTutorOutput(props.lesson.id, output, action, revision, position, signal),
}
const controller = new AbortController()
onUnmounted(() => controller.abort())

const tutorOpen = ref(false)
const questionInput = ref<HTMLTextAreaElement>()
const tutorButton = ref<HTMLButtonElement>()
const sending = ref(false)
const sourceKey = (source: LessonMaterial) => source.materialId + ':' + source.id
const selection = ref(props.lesson.materials.map(sourceKey))
const question = ref('')
const tutorId = useId()
const tutor = ref<InstanceType<typeof HostedTutorChat>>()
const tutorError = ref<MessageKey>()
const toolError = ref<MessageKey>()
const practicePending = ref(false)
const progressPending = ref(false)
let pendingAttempt: string | undefined
const turn = shallowRef<{
  query: string; locale: Locale; sources: string[]; objects: CanvasItem[];
  key: number
}>()
const canStudy = computed(() => props.canAsk && canvasEditor.value?.ready)
const selectedCount = computed(() => canvasEditor.value?.selectedItems().length ?? 0)
const nextLesson = computed(() => props.siblings[props.siblings.findIndex(item => item.id === props.lesson.id) + 1])

async function openPractice() {
  if (!props.lesson.practice || practicePending.value) return
  practicePending.value = true
  toolError.value = undefined
  pendingAttempt ??= crypto.randomUUID()
  try {
    const { attempt } = await hosted.start(pendingAttempt, props.lesson.practice, controller.signal)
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

async function openTutor() {
  if (!props.canAsk) return
  canvasEditor.value?.finishEditing()
  tutorOpen.value = true
  await nextTick()
  if (turn.value) void tutor.value?.show(tutorButton.value ?? null)
  else questionInput.value?.focus({ preventScroll: true })
}

function closeTutor() {
  tutorOpen.value = false
  tutorButton.value?.focus({ preventScroll: true })
}

async function study() {
  tutorError.value = undefined
  if (!canStudy.value || !question.value.trim() || sending.value) return
  const query = question.value.trim()
  sending.value = true
  try {
    if (!await canvasEditor.value?.flush()) {
      tutorError.value = 'canvasSaveBeforeAsk'
      return
    }
    if (controller.signal.aborted || !tutorOpen.value) return
    const objects = canvasEditor.value?.selectedItems() ?? []
    turn.value = { query, locale: i18n.locale, sources: [...selection.value], objects, key: (turn.value?.key ?? 0) + 1 }
    question.value = ''
    await nextTick()
    void tutor.value?.show(tutorButton.value ?? null)
  } finally {
    sending.value = false
  }
}

function requestTutor(signal: AbortSignal, followUp?: TutorFollowUp) {
  const active = turn.value!
  return learning.explain(props.lesson.id, active.query, active.locale, signal, followUp, active.sources,
    { itemIds: active.objects.map(item => item.id) })
}

</script>

<template>
  <LearningCanvasEditor ref="canvasEditor" :canvas-key="`lesson:${lesson.id}`" :connection="connection" :external-notice="toolError" @denied="emit('denied', $event)">
    <template #actions>
      <button v-if="canAsk" ref="tutorButton" type="button" class="btn-tonal board-ask" :aria-expanded="tutorOpen" @click="tutorOpen ? closeTutor() : openTutor()">
        <SparklesIcon class="size-4" aria-hidden="true" />{{ i18n.t('workspaceTutorTitle') }}
      </button>
    </template>
    <template #reading>
    <div class="world-reading" :dir="i18n.locale === 'ar' ? 'rtl' : 'ltr'">
      <article class="world-card lesson-reading">
        <header :lang="lesson.locale" dir="auto">
          <p>{{ lesson.collectionTitle }}</p>
          <h1>{{ lesson.title }}</h1>
        </header>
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
          <RouterLink v-if="nextLesson" :to="{ name: 'learning', params: { id: nextLesson.id } }" class="btn-text">{{ i18n.t('lessonNext') }}</RouterLink>
        </div>
      </article>
      <section v-if="lesson.materials.length" class="world-card world-sources">
        <h2>{{ i18n.t('learningSources') }}</h2>
        <div v-for="source in lesson.materials" :key="sourceKey(source)" class="world-source">
          <details :lang="source.locale" dir="auto">
            <summary>{{ source.title }}<small v-if="source.edition || source.locator">{{ [source.edition, source.locator].filter(Boolean).join(' · ') }}</small></summary>
            <p>{{ source.text }}</p>
            <a v-if="source.sourceUrl" :href="source.sourceUrl" target="_blank" rel="noopener noreferrer">{{ i18n.t('lessonOriginalSource') }}</a>
          </details>
          <label v-if="canAsk" class="source-selection">
            <input v-model="selection" type="checkbox" :value="sourceKey(source)" :aria-label="i18n.t('learningUseSource', { title: source.title, locator: source.locator })" />
            {{ i18n.t('canvasUseSource') }}
          </label>
        </div>
      </section>
    </div>
    </template>
    <template #selection>
      <button v-if="canAsk" type="button" class="btn-text" @click="openTutor">{{ i18n.t('canvasAskSelection') }}</button>
    </template>
    <template #overlay>
      <div v-if="canAsk" v-show="tutorOpen" class="floating-tutor" @keydown.esc="closeTutor">
        <template v-if="turn">
          <div class="tutor-context">
            <small>{{ i18n.t('learningSourcesSelected', { n: turn.sources.length }) }} · {{ i18n.t('canvasItemsSelected', { n: turn.objects.length }) }}</small>
            <button type="button" class="btn-text" @click="turn = undefined; openTutor()">{{ i18n.t('canvasNewQuestion') }}</button>
          </div>
          <HostedTutorChat :id="tutorId" :key="turn.key" ref="tutor" :request="requestTutor" :initial-message="turn.query"
            :save-to-canvas="async (output, action) => !!await canvasEditor?.keepTutorOutput(output, action)" @closed="closeTutor" @denied="emit('denied', $event)" />
        </template>
        <section v-else class="tutor-entry" :aria-labelledby="`${tutorId}-entry`">
          <header>
            <h2 :id="`${tutorId}-entry`">{{ i18n.t('workspaceTutorTitle') }}</h2>
            <button type="button" class="board-tool" :aria-label="i18n.t('workspaceTutorClose')" @click="closeTutor"><XMarkIcon class="size-5" aria-hidden="true" /></button>
          </header>
          <p>{{ i18n.t('learningSourcesSelected', { n: selection.length }) }} · {{ i18n.t('canvasItemsSelected', { n: selectedCount }) }}</p>
          <form class="tutor-entry-form" @submit.prevent="study">
            <label :for="`${tutorId}-question`">{{ i18n.t('learningAskQuestion') }}</label>
            <textarea :id="`${tutorId}-question`" ref="questionInput" v-model="question" class="input-outlined" rows="3" :maxlength="learningToolLimits.queryChars"
              @keydown.enter.exact="event => { if (!event.isComposing) { event.preventDefault(); void study() } }" />
            <div><button type="submit" class="btn-filled" :disabled="sending || !canStudy || !question.trim()">{{ i18n.t('learningAsk') }}</button></div>
          </form>
        </section>
        <WorkspaceNotice v-if="tutorError" :text="i18n.t(tutorError)" tone="error" />
      </div>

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
.source-selection { display: flex; align-items: baseline; gap: .4rem; margin-top: .45rem; color: rgb(var(--md-on-surface-variant)); font-size: .8rem; }
.floating-tutor { position: absolute; inset-block-start: .7rem; inset-inline-end: .7rem; width: min(24rem, calc(100% - 1.4rem)); max-height: calc(100% - 4rem); overflow: auto; border-radius: .85rem; border: 1px solid rgb(var(--md-outline-variant)); box-shadow: 0 .55rem 1.7rem #1528492e; background: rgb(var(--md-surface-container-lowest)); }
.floating-tutor :deep(.hosted-tutor-panel) { position: static; height: min(500px, 65vh); border: 0; border-radius: 0; }
.tutor-entry { padding: .85rem; }
.tutor-entry header, .tutor-context { display: flex; align-items: center; justify-content: space-between; gap: .6rem; }
.tutor-entry h2 { font-weight: 700; }
.tutor-entry p, .tutor-context small { color: rgb(var(--md-on-surface-variant)); font-size: .75rem; }
.tutor-context { padding: .3rem .7rem; }
.tutor-context .btn-text { padding-inline: .45rem; }
.tutor-entry-form { display: grid; gap: .45rem; margin-top: .65rem; font-size: .875rem; }
.tutor-entry-form textarea { min-width: 0; }
 .board-ask { display: inline-flex; align-items: center; gap: .35rem; }
  .board-tool { display: grid; place-items: center; width: 2.15rem; height: 2.15rem; border-radius: .45rem; }
  .board-tool:hover { background: rgb(var(--md-primary-container)); }
  .object-tools .btn-text { padding-inline: .5rem; }
@media (min-width: 820px) {
  .world-reading:has(.world-sources) { grid-template-columns: minmax(0, 2fr) minmax(13rem, 1fr); }
}
@media (max-width: 600px) {
  .board-ask { margin-inline-start: auto; min-height: 2rem; padding-inline: .5rem; font-size: .8rem; }
  .floating-tutor :deep(.hosted-tutor-panel) { height: min(420px, 49dvh); }
}
</style>
