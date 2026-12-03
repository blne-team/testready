<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowUpIcon, SparklesIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { practiceTutorTurnLimit, tutorLimits, type SavedPracticeTutorTurn, type TutorCanvasAction, type TutorFollowUp, type TutorReply } from '@exameow/shared'
import HostedTutorReply from '@/components/workspace/HostedTutorReply.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { HostedRequestError } from '@/api/hosted'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'

const props = defineProps<{
  id: string
  initialMessage?: string
  saveToCanvas?: (output: string, action: TutorCanvasAction) => Promise<boolean>
  request: (signal: AbortSignal, followUp?: TutorFollowUp) => Promise<TutorReply>
  loadHistory?: (signal: AbortSignal) => Promise<{ turns: SavedPracticeTutorTurn[] }>
  report?: (turnId: string, signal: AbortSignal) => Promise<void>
}>()
const emit = defineEmits<{ denied: [error: HostedRequestError]; closed: [] }>()
const i18n = useI18nStore()
const isOpen = ref(false)
const initial = ref<TutorReply>()
const turns = ref<{ message: string; reply: TutorReply }[]>([])
const full = computed(() => !!props.loadHistory && turns.value.length + 1 >= practiceTutorTurnLimit)
const transcriptTurns = computed(() => initial.value ? [{ message: null, reply: initial.value }, ...turns.value] : [])
const reports = ref(new Set<string>())
const sharing = ref<string>()
const reportError = ref(false)
const reporting = ref(false)
const draft = ref('')
const pendingMessage = ref('')
const inaccessible = ref(false)
const panel = ref<HTMLElement>()
const heading = ref<HTMLElement>()
const transcript = ref<HTMLElement>()
const composer = ref<HTMLTextAreaElement>()
let trigger: HTMLElement | null = null

function loseAccess() {
  initial.value = undefined
  turns.value = []
  draft.value = ''
  sharing.value = undefined
  inaccessible.value = true
}

const { busy, message, run } = useManagerTask(error => {
  loseAccess()
  emit('denied', error)
})

async function restore(signal: AbortSignal) {
  if (!props.loadHistory) return false
  const { turns: saved } = await props.loadHistory(signal)
  if (signal.aborted) return false
  initial.value = saved[0]?.reply
  turns.value = saved.slice(1).flatMap(turn => turn.message === null ? [] : [{ message: turn.message, reply: turn.reply }])
  reports.value = new Set(saved.filter(turn => turn.reported).map(turn => turn.reply.turnId))
  sharing.value = undefined
  return !!initial.value
}

async function reply(mode: 'restore' | 'fresh' | 'reply' = 'reply') {
  if (busy.value || inaccessible.value) return
  const previous = mode === 'reply' ? turns.value.at(-1)?.reply ?? initial.value : undefined
  const followUp = previous?.turnId ? {
    message: draft.value.trim(),
    turnId: previous.turnId,
  } : undefined
  if (followUp && !followUp.message) return

  if (followUp) composer.value?.focus({ preventScroll: true })
  pendingMessage.value = followUp?.message ?? ''
  await run(async signal => {
    try {
      if (mode === 'restore' && await restore(signal)) return
      if (signal.aborted) return
      const answer = await props.request(signal, followUp)
      if (signal.aborted) return
      if (!answer.turnId || !answer.explanation.trim() && !answer.images?.length && !answer.canvas) throw new Error('Incomplete tutor response')
      if (followUp) {
        pendingMessage.value = ''
        turns.value.push({ message: followUp.message, reply: answer })
        draft.value = ''
      } else {
        initial.value = answer
        turns.value = []
        reports.value = new Set()
        draft.value = ''
      }
    } catch (error) {
      if (!signal.aborted && error instanceof HostedRequestError && error.status === 404) {
        loseAccess()
        return
      }
      if (!signal.aborted && error instanceof HostedRequestError && (error.code === 'tutor_context_changed' || error.code === 'learning_sources_changed')) {
        if (props.loadHistory && await restore(signal) && (turns.value.at(-1)?.reply ?? initial.value)?.turnId !== followUp?.turnId) {
          message.value = 'workspaceTutorUpdated'
          return
        }
        initial.value = undefined
        turns.value = []
        draft.value = ''
        message.value = 'workspaceTutorRestart'
        heading.value?.focus({ preventScroll: true })
        return
      }
      throw error
    }
  }, undefined, followUp ? 'workspaceTutorReplyError' : 'workspaceAiExplanationError')
  pendingMessage.value = ''
}

function selectReport(id?: string) {
  sharing.value = id
  reportError.value = false
}

function share(id: string) {
  if (busy.value || !props.report) return
  const report = props.report
  reporting.value = true
  void run(async signal => {
    try {
      await report(id, signal)
      if (signal.aborted) return
      reports.value.add(id)
      selectReport()
    } catch (error) {
      if (error instanceof HostedRequestError && (error.status === 401 || error.status === 403)) throw error
      if (!signal.aborted) reportError.value = true
    }
  }).finally(() => { reporting.value = false })
}

async function show(button: HTMLElement | null) {
  trigger = button
  isOpen.value = true
  if (props.loadHistory || !initial.value && !message.value) void reply('restore')
  await nextTick()
  heading.value?.focus({ preventScroll: true })
  panel.value?.scrollIntoView({ block: 'nearest' })
}

async function close() {
  isOpen.value = false
  emit('closed')
  await nextTick()
  trigger?.focus()
}

function onEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing) return
  event.preventDefault()
  void reply()
}

function retryInitial() {
  heading.value?.focus({ preventScroll: true })
  void reply(message.value === 'workspaceTutorRestart' ? 'fresh' : 'restore')
}

watch([pendingMessage, () => turns.value.length], ([pending, count], [, previousCount]) => {
  const scroll = transcript.value
  if (!scroll) return
  if (pending || message.value) {
    scroll.scrollTop = scroll.scrollHeight
  } else if (count > previousCount) {
    const latest = scroll.querySelector<HTMLElement>('.tutor-turn:last-of-type .tutor-reply')
    if (latest) scroll.scrollTop = latest.offsetTop - 16
  }
}, { flush: 'post' })

defineExpose({ show, isOpen, busy })
</script>

<template>
  <aside :hidden="!isOpen" :id="id" ref="panel" :aria-labelledby="`${id}-title`" class="hosted-tutor-panel" @keydown.esc.stop="close">
    <header class="tutor-header">
      <SparklesIcon class="size-5 shrink-0 text-[rgb(var(--md-primary))]" aria-hidden="true" />
      <h2 :id="`${id}-title`" ref="heading" tabindex="-1" class="text-title-md font-semibold">{{ i18n.t('workspaceTutorTitle') }}</h2>
      <button type="button" class="tutor-close" :aria-label="i18n.t('workspaceTutorClose')" @click="close">
        <XMarkIcon class="size-5" aria-hidden="true" />
      </button>
    </header>

    <div ref="transcript" class="tutor-transcript" role="log" tabindex="0" :aria-label="i18n.t('workspaceTutorConversation')">
      <p v-if="initialMessage" class="tutor-question"><span class="sr-only">{{ i18n.t('workspaceTutorYou') }} </span>{{ initialMessage }}</p>
      <div v-for="turn in transcriptTurns" :key="turn.reply.turnId" class="tutor-turn">
        <p v-if="turn.message !== null" class="tutor-question"><span class="sr-only">{{ i18n.t('workspaceTutorYou') }} </span>{{ turn.message }}</p>
        <HostedTutorReply :reply="turn.reply" :save-to-canvas="saveToCanvas" class="tutor-reply" />
        <p v-if="turn.reply.omittedInlineImages" class="tutor-thinking">{{ i18n.t('workspaceTutorImageOmitted') }}</p>
        <template v-if="report && turn.reply.turnId">
          <p v-if="reports.has(turn.reply.turnId)" class="tutor-thinking" role="status">{{ i18n.t('workspaceTutorReported') }}</p>
          <div v-else-if="sharing === turn.reply.turnId" class="space-y-2 text-body-sm">
            <p>{{ i18n.t('workspaceTutorReportConsent') }}</p>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn-tonal" :disabled="busy" @click="share(turn.reply.turnId)">{{ i18n.t('workspaceTutorReportShare') }}</button>
              <button type="button" class="btn-text" :disabled="busy" @click="selectReport()">{{ i18n.t('practiceCancel') }}</button>
            </div>
            <WorkspaceNotice v-if="reportError" :text="i18n.t('workspaceTutorReportError')" tone="error" />
          </div>
          <button v-else type="button" class="btn-text justify-self-start text-body-sm" :disabled="busy" @click="selectReport(turn.reply.turnId)">{{ i18n.t('workspaceTutorReport') }}</button>
        </template>
      </div>
      <p v-if="pendingMessage" class="tutor-question"><span class="sr-only">{{ i18n.t('workspaceTutorYou') }} </span>{{ pendingMessage }}</p>
      <p v-if="busy && !reporting" class="tutor-thinking">{{ i18n.t('searchAiThinking') }}</p>
      <WorkspaceNotice v-if="inaccessible" :text="i18n.t('workspaceTutorUnavailable')" tone="error" />
      <div v-else-if="message" class="space-y-2">
        <WorkspaceNotice :text="i18n.t(message)" tone="error" />
        <button v-if="!initial" class="btn-outlined" type="button" @click="retryInitial">{{ i18n.t('savedRetry') }}</button>
      </div>
    </div>

    <div v-if="full" class="tutor-composer flex flex-wrap items-center justify-between gap-2">
      <p class="tutor-thinking">{{ i18n.t('workspaceTutorFull') }}</p>
      <button type="button" class="btn-outlined" :disabled="busy" @click="reply('fresh')">{{ i18n.t('workspaceTutorNew') }}</button>
    </div>
    <form v-else class="tutor-composer" @submit.prevent="reply()">
      <div class="tutor-input">
        <textarea
          ref="composer" v-model="draft" rows="2" :maxlength="tutorLimits.messageChars"
          :placeholder="i18n.t('learnPlaceholderAsk')" :aria-label="i18n.t('learnPlaceholderAsk')"
          :disabled="!initial" :readonly="busy" @keydown.enter="onEnter"
        />
        <button class="btn-filled tutor-send" type="submit" :disabled="!initial || busy || !draft.trim()" :aria-label="i18n.t('learnSend')">
          <ArrowUpIcon class="size-5" aria-hidden="true" />
        </button>
      </div>
    </form>
  </aside>
</template>

<style>
.hosted-tutor-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.25rem;
}

@media (min-width: 1024px) {
  .hosted-tutor-layout:has(> .hosted-tutor-panel:not([hidden])) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
    align-items: start;
    gap: 1.5rem;
  }
}
</style>

<style scoped>
.hosted-tutor-panel {
  --tutor-top-gap: calc(4.5rem + env(safe-area-inset-top));
  --tutor-bottom-gap: calc(5rem + env(safe-area-inset-bottom));
  --tutor-gutter: clamp(.875rem, 2vw, 1.5rem);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-width: 0;
  height: clamp(20rem, calc(100dvh - var(--tutor-top-gap) - var(--tutor-bottom-gap)), 54rem);
  scroll-margin-block: var(--tutor-top-gap) var(--tutor-bottom-gap);
  overflow: hidden;
  border: 1px solid rgb(var(--md-outline-variant));
  border-radius: 1rem;
  background: rgb(var(--md-surface-container-lowest));
}

.hosted-tutor-panel[hidden] {
  display: none;
}

.tutor-header {
  display: flex;
  align-items: center;
  gap: .625rem;
  min-height: 3.75rem;
  padding: .25rem .625rem .25rem var(--tutor-gutter);
  border-bottom: 1px solid rgb(var(--md-outline-variant) / .6);
  background: rgb(var(--md-surface-container-low));
}

.tutor-close {
  display: grid;
  flex: none;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  margin-inline-start: auto;
  border-radius: 50%;
  color: rgb(var(--md-on-surface-variant));
}

.tutor-close:hover {
  background: rgb(var(--md-surface-container-high));
}

.tutor-transcript {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: var(--tutor-gutter);
  overflow-y: auto;
  overscroll-behavior-y: contain;
  scrollbar-color: rgb(var(--md-outline-variant)) transparent;
}

.tutor-turn {
  display: grid;
  gap: 1rem;
}

.tutor-reply {
  min-width: 0;
  max-inline-size: 72ch;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.tutor-question {
  align-self: end;
  justify-self: end;
  max-inline-size: min(90%, 52ch);
  padding: .65rem .85rem;
  border-radius: .85rem;
  border-end-end-radius: .25rem;
  background: rgb(var(--md-primary-container));
  color: rgb(var(--md-on-primary-container));
  font-size: .9375rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tutor-thinking {
  color: rgb(var(--md-on-surface-variant));
  font-size: .875rem;
}

.tutor-composer {
  padding: .75rem var(--tutor-gutter);
  border-top: 1px solid rgb(var(--md-outline-variant) / .6);
}

.tutor-input {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: .5rem;
  padding: .375rem;
  border: 1px solid rgb(var(--md-outline-variant));
  border-radius: .875rem;
  background: rgb(var(--md-surface-container-low));
}

.tutor-composer textarea {
  min-width: 0;
  resize: none;
  padding: .375rem .5rem;
  border-radius: .5rem;
  background: transparent;
  color: rgb(var(--md-on-surface));
  font-size: 1rem;
  line-height: 1.35;
}

.tutor-composer textarea::placeholder {
  color: rgb(var(--md-on-surface-variant));
}

.tutor-send {
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
}

.hosted-tutor-panel :focus-visible {
  outline: 2px solid rgb(var(--md-primary));
  outline-offset: -2px;
}

@media (min-width: 768px) {
  .hosted-tutor-panel {
    --tutor-bottom-gap: 1.5rem;
  }
}

@media (min-width: 1024px) and (min-height: 36rem) {
  .hosted-tutor-panel {
    position: sticky;
    top: var(--tutor-top-gap);
  }
}

@media (max-width: 419px) {
  .hosted-tutor-panel {
    --tutor-bottom-gap: calc(8.75rem + env(safe-area-inset-bottom));
  }
}
</style>
