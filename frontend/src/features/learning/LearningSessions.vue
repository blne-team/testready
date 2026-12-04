<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CheckIcon, PlusIcon, TrashIcon } from '@heroicons/vue/24/outline'
import {
  formatMediaTime, learningSessionLimits, learningToolLimits, learningStudyModes, type LearningSessionInput, type LearningSessionPage,
  type LearningSessionSources, type LearningSessionSummary, type LearningSessionTurn, type LearningStudyMode, type LessonMediaMoment, type TutorCanvasAction,
} from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { learningSessions, personalCanvasRoute, type LearningSessionSpace, type LearningSessionSubmission } from './api'
import TutorComposer from '@/tutor/TutorComposer.vue'
import TutorExchange from '@/tutor/TutorExchange.vue'
import TutorPanel from '@/tutor/TutorPanel.vue'
import TutorSubmissionNotice from '@/tutor/TutorSubmissionNotice.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useTutorConversation, type TutorPrompt, type TutorRequest, type TutorSendResult } from '@/tutor/useTutorConversation'
import type { MessageKey } from '@/i18n/messages'
import { useHostedSession } from '@/app/session'
import { useI18nStore } from '@/i18n/store'
import TutorMicrophone from '@/tutor/TutorMicrophone.vue'

const props = defineProps<{
  space: LearningSessionSpace
  canAsk: boolean
  lessonId?: string
  canvasId?: string
  defaultGoal?: string
  dock?: boolean
  prepare?: () => Promise<string[] | null>
  selectionCount?: number
  transcribe?: (audio: Blob, signal: AbortSignal) => Promise<{ text: string }>
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  seekMedia?: (moment: LessonMediaMoment) => boolean
  pauseMedia?: () => void
}>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const session = useHostedSession()
/** Voice questions are optional and offered only when the site has a transcription provider. */
const canTranscribe = computed(() => !!session.account?.aiCapabilities.includes('transcription'))
const route = useRoute()
const router = useRouter()
const panelId = useId()
const panel = ref<InstanceType<typeof TutorPanel>>()
const composer = ref<InstanceType<typeof TutorComposer>>()
const formTitle = ref<HTMLInputElement>()
const list = shallowRef<LearningSessionSummary[]>()
const cursor = ref<string>()
const listVisible = ref(false)
const compact = computed(() => !!props.dock)
const open = computed(() => compact.value ? listVisible.value || !!sessionId.value : !!sessionId.value || !!creating.value)
const sessionId = computed(() => typeof route.query.session === 'string' ? route.query.session : '')
const page = shallowRef<LearningSessionPage>()
const turns = ref<LearningSessionTurn[]>([])
const before = ref<number>()
const selection = ref<LearningSessionSources>({ curatedSources: [], privateSources: [] })
const creating = ref<{ id: string; input: LearningSessionInput }>()
const savedCreation = shallowRef<{ id: string; input: LearningSessionInput }>()
const confirming = ref(false)
const moment = shallowRef<LessonMediaMoment>()
const previews = new Map<number, string>()
type TurnCommand = { id: string; submission: LearningSessionSubmission }
let trigger: HTMLElement | null = null

const modeLabels = { ask: 'learningAsk', concepts: 'learningConcepts', guide: 'learningStudyGuide', selfCheck: 'learningSelfCheck' } satisfies Record<LearningStudyMode, MessageKey>
const {
  draft, attachment, pending, streaming, failed, unavailable, busy, message, run, readDraft, focus, fillDraft, reset, submit, retry, editFailed,
} = useTutorConversation<TurnCommand>({
  composer, panel, maxLength: () => learningToolLimits.queryChars, clearTranscript,
  onDenied(error) {
    list.value = undefined
    emit('denied', error)
  },
  send: requestTurn,
})
const hasSources = computed(() => selection.value.curatedSources.length + selection.value.privateSources.length)
const canSend = computed(() => props.canAsk && page.value?.contextAvailable)

function scopedRoute(id?: string) {
  return { path: route.path, query: { ...route.query, session: id } }
}

function anchorRoute(id: string, entry: LearningSessionSummary) {
  const query = { session: id }
  if (entry?.lessonId && entry.lessonId !== props.lessonId) {
    return { name: 'learning', params: { id: entry.lessonId }, query }
  }
  if (entry?.canvasId && entry.canvasId !== props.canvasId) {
    return { ...personalCanvasRoute(props.space.id, entry.canvasId), query }
  }
  return scopedRoute(id)
}

function clearTranscript() {
  page.value = undefined
  turns.value = []
  before.value = undefined
  confirming.value = false
  previews.clear()
}

async function fetchPage(signal: AbortSignal, id: string, earlier?: number, resetSelection = false) {
  const result = await learningSessions.open(props.space, id, signal, earlier)
  if (signal.aborted || sessionId.value !== id) return
  if ((result.session.canvasId && result.session.canvasId !== props.canvasId) ||
    (result.session.lessonId && result.session.lessonId !== props.lessonId && result.contextAvailable)) {
    await router.replace(anchorRoute(id, result.session))
    return
  }
  if ((props.canvasId && result.session.canvasId !== props.canvasId) || (props.lessonId && result.session.lessonId !== props.lessonId)) {
    await router.replace({ name: props.space.kind === 'guided' ? 'learning-space' : 'learning-personal-space',
      params: props.space.kind === 'guided' ? { spaceId: props.space.id } : { personalSpaceId: props.space.id }, query: { session: id } })
    return
  }
  if (resetSelection || !page.value) selection.value = result.selection
  page.value = result
  turns.value = earlier === undefined ? result.turns : [...result.turns, ...turns.value]
  before.value = result.before
}

function read(earlier?: number) {
  const id = sessionId.value
  if (!id) return
  void run(async signal => {
    const log = panel.value?.transcript
    const previousHeight = log?.scrollHeight ?? 0
    await fetchPage(signal, id, earlier)
    if (signal.aborted || sessionId.value !== id) return
    await nextTick()
    if (earlier !== undefined && log) log.scrollTop += log.scrollHeight - previousHeight
    else await panel.value?.jumpToLatest()
  }, undefined, 'personalConversationLoadError')
}

async function fetchList(signal: AbortSignal, after?: string) {
  const result = await learningSessions.list(props.space, signal, props.lessonId ?? props.canvasId, after)
  if (signal.aborted) return
  const previous = after ? list.value ?? [] : []
  list.value = [...previous, ...result.sessions.filter(entry => !previous.some(saved => saved.id === entry.id))]
  cursor.value = result.next
}

function readList(after?: string) {
  void run(signal => fetchList(signal, after), undefined, 'savedLoadError')
}

function refreshNextView() {
  if (busy.value) return
  if (sessionId.value) {
    if (!unavailable.value && page.value?.session.id !== sessionId.value) read()
  } else if (listVisible.value && !creating.value && !list.value) readList()
}

watch(sessionId, (id, previous) => {
  reset()
  if (id || previous) listVisible.value = true
  refreshNextView()
}, { immediate: true })
watch(busy, active => { if (!active && !message.value) refreshNextView() })

function show(button: HTMLElement | null) {
  if (button) trigger = button
  listVisible.value = true
  refreshNextView()
}

function rememberTrigger(event: MouseEvent) {
  trigger = event.currentTarget as HTMLElement
}

function focusQuestion() {
  if (page.value) focus()
  else startNew()
}

async function close(restoreFocus = true) {
  creating.value = undefined
  moment.value = undefined
  if (sessionId.value) await router.replace(scopedRoute())
  listVisible.value = false
  await nextTick()
  if (restoreFocus) trigger?.focus({ preventScroll: true })
}

function startNew(mode: LearningStudyMode = 'ask', media?: LessonMediaMoment) {
  if (busy.value || !props.canAsk) return
  message.value = null
  moment.value = media
  confirming.value = false
  creating.value = { id: crypto.randomUUID(), input: {
    title: mode === 'ask' ? '' : i18n.t(modeLabels[mode]),
    goal: props.defaultGoal ?? '', mode, lessonId: props.lessonId, canvasId: props.canvasId,
  } }
  savedCreation.value = undefined
  listVisible.value = true
  void nextTick(() => formTitle.value?.focus())
}

function create() {
  const entry = creating.value
  if (!entry) return
  const input = { ...entry.input, title: entry.input.title.trim(), goal: entry.input.goal.trim() }
  if (!input.title) return
  const id = savedCreation.value && JSON.stringify(savedCreation.value.input) !== JSON.stringify(input) ? crypto.randomUUID() : (savedCreation.value?.id ?? entry.id)
  savedCreation.value = { id, input }
  void run(async signal => {
    const { session } = await learningSessions.create(props.space, id, input, signal)
    if (signal.aborted) return
    if (list.value) list.value = [session, ...list.value.filter(item => item.id !== id)]
    creating.value = undefined
    await router.push(scopedRoute(id))
  }, undefined, 'learningSessionCreateError')
}

async function backToList() {
  creating.value = undefined
  moment.value = undefined
  message.value = null
  if (sessionId.value) await router.push(scopedRoute())
  listVisible.value = true
  refreshNextView()
}

function remove() {
  const id = sessionId.value
  if (!id) return
  void run(async signal => {
    try {
      await learningSessions.remove(props.space, id, signal)
    } catch (error) {
      if (!(error instanceof HostedRequestError) || error.status !== 404) throw error
    }
    if (signal.aborted) return
    list.value = list.value?.filter(entry => entry.id !== id)
    await backToList()
  }, undefined, 'learningSessionDeleteError')
}

function ask(prompt = readDraft()) {
  const id = sessionId.value
  if (!id || !canSend.value || !prompt.text) return
  const previous = turns.value.at(-1)?.index ?? 0
  void submit({
    prompt, consumeDraft: true, error: 'workspaceTutorReplyError',
    async prepare(signal) {
      const items = await props.prepare?.()
      if (signal.aborted) return
      if (items === null) {
        message.value = 'canvasSaveBeforeAsk'
        return
      }
      return { id, submission: {
        question: prompt.text, locale: i18n.locale, submissionId: crypto.randomUUID(), previous,
        ...selection.value, items, image: prompt.attachment?.dataUrl, media: moment.value,
      } }
    },
  })
}

async function requestTurn({ id, submission }: TurnCommand, prompt: TutorPrompt, signal: AbortSignal, onText: TutorRequest['onText']): Promise<TutorSendResult> {
  try {
    const { turn } = await learningSessions.send(props.space, id, submission, signal, onText)
    if (signal.aborted || sessionId.value !== id) return 'restored'
    if (prompt.attachment) previews.set(turn.index, prompt.attachment.preview)
    if (!turns.value.some(entry => entry.index === turn.index)) turns.value.push(turn)
    moment.value = undefined
    return 'reply'
  } catch (error) {
    if (signal.aborted || sessionId.value !== id) return 'restored'
    if (!(error instanceof HostedRequestError) || error.status !== 409) throw error
    if (error.code === 'learning_sources_changed') moment.value = undefined
    await fetchPage(signal, id, undefined, true)
    return { action: 'edit', message: 'personalConversationChanged' }
  }
}

function insertTranscript(text: string) {
  fillDraft([draft.value.trim(), text].filter(Boolean).join(' '))
}

defineExpose({ show, close, startNew, focusQuestion, open, busy, panelId })
</script>

<template>
  <div :class="dock ? 'contents' : 'hosted-tutor-layout'">
  <section v-if="!dock" class="learning-session-list" :aria-label="i18n.t('learningSessions')">
    <button v-if="!listVisible" class="btn-text" type="button" @click="show($event.currentTarget as HTMLElement)">
      {{ i18n.t('learningShowSessions') }}
    </button>
    <template v-else>
      <p v-if="!list && busy" class="tutor-meta" role="status">{{ i18n.t('learningLoading') }}</p>
      <p v-else-if="list?.length === 0" class="tutor-meta">{{ i18n.t('learningSessionsEmpty') }}</p>
      <ul v-else-if="list?.length" class="session-links">
        <li v-for="entry in list" :key="entry.id">
          <RouterLink :to="scopedRoute(entry.id)" :aria-current="entry.id === sessionId ? 'true' : undefined" dir="auto"
            @click="rememberTrigger">
            {{ entry.title }}
          </RouterLink>
        </li>
      </ul>
      <WorkspaceNotice v-if="!list && !open && message" :text="i18n.t(message)" tone="error">
        <button class="btn-text" type="button" @click="readList()">{{ i18n.t('savedRetry') }}</button>
      </WorkspaceNotice>
      <button v-if="cursor" class="btn-text" type="button" :disabled="busy" @click="readList(cursor)">{{ i18n.t('learningMoreSessions') }}</button>
    </template>
  </section>
  <TutorPanel :id="panelId" ref="panel" :open="open" :dock="dock"
    :title="creating ? i18n.t('learningNewSession') : page?.session.title ?? i18n.t('learningSessions')" @close="close()">
    <template v-if="sessionId || creating" #actions>
      <button class="btn-text text-sm shrink-0" type="button" :disabled="busy" @click="backToList">{{ i18n.t('learningSessions') }}</button>
      <button v-if="page && !creating" class="tutor-icon" type="button" :disabled="busy"
        :aria-expanded="confirming" :aria-label="i18n.t('learningDeleteSession')" @click="confirming = !confirming">
        <TrashIcon class="size-4" aria-hidden="true" />
      </button>
    </template>

    <form v-if="creating" class="session-form" @submit.prevent="create">
      <label :for="panelId + '-name'">{{ i18n.t('learningSessionName') }}</label>
      <input :id="panelId + '-name'" ref="formTitle" v-model="creating.input.title" type="text" class="input-outlined" dir="auto"
        :maxlength="learningSessionLimits.title" :disabled="busy" required />
      <label :for="panelId + '-goal'">{{ i18n.t('personalStudyGoal') }}</label>
      <textarea :id="panelId + '-goal'" v-model="creating.input.goal" class="input-outlined" rows="2" dir="auto"
        :maxlength="learningSessionLimits.goal" :disabled="busy" />
      <label :for="panelId + '-mode'">{{ i18n.t('learningStudy') }}</label>
      <select :id="panelId + '-mode'" v-model="creating.input.mode" class="input-outlined" :disabled="busy">
        <option v-for="mode in learningStudyModes" :key="mode" :value="mode">{{ i18n.t(modeLabels[mode]) }}</option>
      </select>
      <p v-if="moment" class="tutor-meta">{{ i18n.t('lessonMomentAt', { time: formatMediaTime(moment.timeMs) }) }}</p>
      <div class="flex flex-wrap gap-2">
        <button class="btn-filled" type="submit" :disabled="busy">{{ i18n.t('learningStartSession') }}</button>
        <button class="btn-text" type="button" :disabled="busy" @click="backToList">{{ i18n.t('practiceCancel') }}</button>
      </div>
    </form>
    <template v-else-if="!sessionId">
      <div v-if="canAsk">
        <button class="btn-filled" type="button" :disabled="busy" @click="startNew()">
          <PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('learningNewSession') }}
        </button>
      </div>
      <p v-if="!list && busy" class="tutor-meta" role="status">{{ i18n.t('learningLoading') }}</p>
      <p v-else-if="list?.length === 0" class="tutor-meta">{{ i18n.t('learningSessionsEmpty') }}</p>
      <ul v-else-if="list?.length" class="session-links">
        <li v-for="entry in list" :key="entry.id">
          <RouterLink :to="scopedRoute(entry.id)" dir="auto">{{ entry.title }}</RouterLink>
        </li>
      </ul>
      <button v-if="cursor" class="btn-text self-start" type="button" :disabled="busy" @click="readList(cursor)">
        {{ i18n.t('learningMoreSessions') }}
      </button>
    </template>
    <template v-else-if="page">
      <p v-if="page.session.goal" class="session-goal" dir="auto">{{ page.session.goal }}</p>
      <button v-if="before" class="btn-text self-start" type="button" :disabled="busy" @click="read(before)">{{ i18n.t('personalEarlierTurns') }}</button>
      <TutorExchange v-for="turn in turns" :key="turn.index" :question="turn.question" :image="previews.get(turn.index)" :reply="turn.reply"
        :speak="open && !!transcribe" :save-to-canvas="canAsk ? saveToCanvas : undefined" :seek-media="seekMedia" :pause-media="pauseMedia" />
      <p v-if="!turns.length && !pending && !failed" class="tutor-meta">{{ i18n.t('personalConversationEmpty') }}</p>
      <TutorSubmissionNotice :pending="pending" :streaming="streaming" :failed="failed" :busy="busy" :can-retry="canSend" can-edit
        @retry="retry" @edit="editFailed" />
      <p v-if="!page.contextAvailable" class="tutor-meta">{{ i18n.t('workspaceTutorUnavailable') }}</p>
      <p v-else-if="!canAsk" class="tutor-meta">{{ i18n.t('learningStudyDenied') }}</p>
    </template>
    <p v-else-if="busy" class="tutor-meta" role="status">{{ i18n.t('personalConversationLoading') }}</p>
    <WorkspaceNotice v-if="unavailable" :text="i18n.t('workspaceTutorUnavailable')" tone="error" />
    <WorkspaceNotice v-else-if="message && !pending && !failed" :text="i18n.t(message)" tone="error">
      <button v-if="!creating && !page" class="btn-text" type="button" @click="sessionId ? read() : readList()">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>

    <template v-if="page && !creating" #footer>
      <div v-if="confirming" class="session-actions">
        <span>{{ i18n.t('learningSessionDeleteConfirm') }}</span>
        <button class="btn-text" type="button" :disabled="busy" @click="remove">{{ i18n.t('learningDeleteSession') }}</button>
        <button class="btn-text" type="button" :disabled="busy" @click="confirming = false">{{ i18n.t('practiceCancel') }}</button>
      </div>
      <TutorComposer v-if="canAsk && page.contextAvailable" ref="composer" v-model="draft" v-model:image="attachment"
        :label="i18n.t(turns.length ? 'learnPlaceholderAsk' : 'learningAskQuestion')" :max-length="learningToolLimits.queryChars"
        :busy="busy" :disabled="!canSend || !!failed" @send="ask()">
        <template #context>
          <details v-if="page.sources.length" class="session-sources">
            <summary>{{ i18n.t('learningSourcesSelected', { n: hasSources }) }}</summary>
            <div>
              <label v-for="source in page.sources.filter(entry => !entry.private)" :key="source.key">
                <input v-model="selection.curatedSources" type="checkbox" :value="source.key" :disabled="busy || !!failed" />
                <span dir="auto">{{ [source.title, source.locator].filter(Boolean).join(' · ') }}</span>
              </label>
              <label v-for="source in page.sources.filter(entry => entry.private)" :key="source.key">
                <input v-model="selection.privateSources" type="checkbox" :value="source.key" :disabled="busy || !!failed" />
                <span dir="auto">{{ source.title }}</span>
              </label>
            </div>
          </details>
          <span v-if="selectionCount" class="tutor-meta">{{ i18n.t('canvasItemsSelected', { n: selectionCount }) }}</span>
          <span v-if="moment" class="tutor-meta">{{ i18n.t('lessonMomentAt', { time: formatMediaTime(moment.timeMs) }) }}</span>
        </template>
        <template #tools>
          <TutorMicrophone v-if="transcribe && canTranscribe && open" :request="transcribe" :disabled="!canSend || busy || !!failed"
            @start="pauseMedia?.()" @text="insertTranscript" @denied="emit('denied', $event)" />
          <button v-if="!turns.length && page.session.mode !== 'ask'" class="btn-text" type="button" :disabled="!canSend || busy || !!failed"
            @click="ask({ text: i18n.t(modeLabels[page.session.mode]) })">
            <CheckIcon class="size-4" aria-hidden="true" />{{ i18n.t(modeLabels[page.session.mode]) }}
          </button>
        </template>
      </TutorComposer>
    </template>
  </TutorPanel>
  </div>
</template>

<style scoped>
.session-form { display: grid; gap: .45rem; }
.session-form label { font-size: .875rem; font-weight: 650; }
.session-form :is(input, textarea, select) { margin-block-end: .4rem; width: 100%; }
.session-links { border-block-start: 1px solid rgb(var(--md-outline-variant)); margin-block: .4rem; }
.session-links a { display: block; padding: .7rem .5rem; border-block-end: 1px solid rgb(var(--md-outline-variant)); overflow-wrap: anywhere; }
.session-links a:hover, .session-links a[aria-current] { background: rgb(var(--md-surface-container)); color: rgb(var(--md-primary)); }
.session-goal { color: rgb(var(--md-on-surface-variant)); font-size: .875rem; overflow-wrap: anywhere; }
.session-actions { display: flex; flex-wrap: wrap; align-items: center; padding-inline: var(--tutor-gutter); font-size: .8rem; }
.session-actions button, .session-sources summary { min-height: 2rem; }
.session-sources summary { display: list-item; align-content: center; cursor: pointer; }
.session-sources div { display: grid; overflow: auto; max-height: min(9rem, 25dvh); padding-block: .25rem; }
.session-sources label { display: flex; gap: .5rem; padding-block: .3rem; align-items: start; overflow-wrap: anywhere; }
.session-sources input { flex: none; margin-block-start: .15rem; }
</style>
