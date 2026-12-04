<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { learningToolLimits, practiceTutorTurnLimit, tutorLimits, type SavedPracticeTutorTurn, type TutorConversationReply } from '@testready/shared'
import TutorExchange from './TutorExchange.vue'
import TutorComposer from './TutorComposer.vue'
import TutorPanel from './TutorPanel.vue'
import TutorSubmissionNotice from './TutorSubmissionNotice.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { HostedRequestError } from '@/app/http'
import { useTutorConversation, type TutorPrompt, type TutorRequest, type TutorSendResult } from './useTutorConversation'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'

const props = defineProps<{
  id: string
  composeFirst?: boolean
  suggestions?: MessageKey[]
  request: (input: TutorRequest) => Promise<TutorConversationReply>
  loadHistory?: (signal: AbortSignal) => Promise<{ turns: SavedPracticeTutorTurn[] }>
  report?: (turnId: string, signal: AbortSignal) => Promise<void>
}>()
const emit = defineEmits<{ denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const isOpen = ref(false)
const turns = ref<{ message?: string; image?: string; reply: TutorConversationReply }[]>([])
const initial = computed(() => turns.value[0])
const full = computed(() => !!props.loadHistory && turns.value.length >= practiceTutorTurnLimit)
const reports = ref(new Set<string>())
const sharing = ref<string>()
const reportError = ref(false)
type Mode = 'restore' | 'fresh' | 'follow-up'
const panel = ref<InstanceType<typeof TutorPanel>>()
const composer = ref<InstanceType<typeof TutorComposer>>()
const maxLength = computed(() => initial.value ? tutorLimits.messageChars : learningToolLimits.queryChars)
let trigger: HTMLElement | null = null

function clearTranscript() {
  turns.value = []
  reports.value = new Set()
  sharing.value = undefined
}

const {
  draft, attachment, pending, streaming, failed, unavailable, busy, message, run, readDraft, focus, fillDraft, reset, submit, retry, editFailed,
} = useTutorConversation<Mode>({
  composer, panel, maxLength: () => maxLength.value, clearTranscript,
  onDenied: error => emit('denied', error),
  send: requestTurn,
})
const canCompose = computed(() => !unavailable.value && !failed.value && (props.composeFirst || !!initial.value))

async function restore(signal: AbortSignal) {
  if (!props.loadHistory) return false
  const { turns: saved } = await props.loadHistory(signal)
  if (signal.aborted) return false
  const previews = new Map(turns.value.map(turn => [turn.reply.turnId, turn.image]))
  turns.value = saved.map(turn => ({ message: turn.message ?? undefined, image: previews.get(turn.reply.turnId), reply: turn.reply }))
  reports.value = new Set(saved.filter(turn => turn.reported).map(turn => turn.reply.turnId))
  sharing.value = undefined
  return !!initial.value
}

async function requestTurn(mode: Mode, prompt: TutorPrompt, signal: AbortSignal, onText: TutorRequest['onText']): Promise<TutorSendResult> {
  const previous = mode === 'follow-up' ? turns.value.at(-1) : undefined
  const followUp = previous && { message: prompt.text, turnId: previous.reply.turnId }
  try {
    if (mode === 'restore' && await restore(signal)) return 'restored'
    if (signal.aborted) return 'restored'
    const reply = await props.request({ signal, followUp, prompt: followUp ? undefined : prompt.text, image: prompt.attachment?.dataUrl, onText })
    if (signal.aborted) return 'restored'
    if (!followUp) clearTranscript()
    turns.value.push({ message: prompt.text, image: prompt.attachment?.preview, reply })
    return 'reply'
  } catch (error) {
    if (signal.aborted || !(error instanceof HostedRequestError) || error.code !== 'tutor_context_changed') throw error
    const last = await restore(signal) ? turns.value.at(-1) : undefined
    if (last && last.reply.turnId !== followUp?.turnId) {
      return (last.message ?? '') === prompt.text ? 'restored' : { action: 'retry', message: 'workspaceTutorUpdated' }
    }
    if (!signal.aborted) clearTranscript()
    return { action: 'restore-draft', message: 'workspaceTutorRestart' }
  }
}

function request(mode: Mode, prompt: TutorPrompt = { text: '' }, consumeDraft = false) {
  if (mode === 'follow-up' && (!turns.value.length || full.value)) return
  void submit({
    prompt, prepare: () => mode, consumeDraft, reveal: mode !== 'restore' || !initial.value,
    error: mode === 'follow-up' ? 'workspaceTutorReplyError' : 'workspaceAiExplanationError',
  })
}

function send() {
  if (!canCompose.value || full.value) return
  const prompt = readDraft()
  if (prompt.text) request(initial.value ? 'follow-up' : 'fresh', prompt, true)
}

function startNew(focusComposer = true) {
  if (busy.value || unavailable.value && !props.composeFirst) return false
  reset()
  if (focusComposer) focus()
  return true
}

async function show(button: HTMLElement | null, prompt?: string) {
  trigger = button
  isOpen.value = true
  await nextTick()
  if (busy.value) return
  if (prompt !== undefined) {
    if (initial.value?.message === prompt || failed.value?.prompt.text === prompt) return
    const needsReset = initial.value || failed.value || draft.value || attachment.value || unavailable.value
    if (needsReset && !startNew(false)) return
    request('fresh', { text: prompt })
  } else if (!props.composeFirst && !unavailable.value && !failed.value && (props.loadHistory && initial.value || !initial.value && !message.value)) {
    request('restore')
  }
}

async function close(restoreFocus = true) {
  isOpen.value = false
  await nextTick()
  if (restoreFocus) trigger?.focus({ preventScroll: true })
}

function selectReport(id?: string) {
  sharing.value = id
  reportError.value = false
}

function share(id: string) {
  if (busy.value || !props.report) return
  const report = props.report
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
  })
}

defineExpose({ show, close, isOpen, busy })
</script>

<template>
  <TutorPanel :id="id" ref="panel" :open="isOpen" @close="close()">
    <template v-if="composeFirst && (initial || failed || unavailable)" #actions>
      <button class="btn-text tutor-new" type="button" :disabled="busy" @click="startNew()">{{ i18n.t('workspaceTutorNewChat') }}</button>
    </template>
    <TutorExchange v-for="turn in turns" :key="turn.reply.turnId" :question="turn.message" :image="turn.image" :reply="turn.reply">
      <template v-if="report">
        <p v-if="reports.has(turn.reply.turnId)" class="tutor-meta" role="status">{{ i18n.t('workspaceTutorReported') }}</p>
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
    </TutorExchange>
    <TutorSubmissionNotice :pending="pending" :streaming="streaming" :failed="failed" :busy="busy" :can-retry="!full"
      :can-edit="!!failed?.prompt.text && (!!initial || !!composeFirst)" @retry="retry" @edit="editFailed" />
    <WorkspaceNotice v-if="unavailable" :text="i18n.t('workspaceTutorUnavailable')" tone="error" />
    <WorkspaceNotice v-else-if="message && !pending && !failed" :text="i18n.t(message)" tone="error">
      <button v-if="!initial && !composeFirst" class="btn-text" type="button" :disabled="busy"
        @click="request('fresh')">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
    <p v-else-if="composeFirst && !initial && !pending && !failed && !unavailable" class="tutor-meta">
      {{ i18n.t('workspaceTutorEmpty') }}
    </p>
    <template #footer>
      <div v-if="full" class="tutor-limit">
        <p class="tutor-meta">{{ i18n.t('workspaceTutorFull') }}</p>
        <button type="button" class="btn-outlined" :disabled="busy" @click="request('fresh')">{{ i18n.t('workspaceTutorNew') }}</button>
      </div>
      <TutorComposer v-else ref="composer" v-model="draft" v-model:image="attachment"
        :label="i18n.t(initial ? 'learnPlaceholderAsk' : 'learningAskQuestion')" :max-length="maxLength"
        :busy="busy" :disabled="!canCompose" @send="send">
        <template v-if="$slots.context" #context><slot name="context" /></template>
        <template v-if="suggestions?.length && turns.length === 1" #tools>
          <button v-for="suggestion in suggestions" :key="suggestion" type="button"
            class="tutor-suggestion" :disabled="busy || !!failed" @click="fillDraft(i18n.t(suggestion))">{{ i18n.t(suggestion) }}</button>
        </template>
      </TutorComposer>
    </template>
  </TutorPanel>
</template>

<style scoped>
.tutor-limit { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding: .75rem var(--tutor-gutter); border-top: 1px solid rgb(var(--md-outline-variant)); }
.tutor-new { white-space: normal; text-align: end; }
.tutor-suggestion {
  min-height: 2.75rem;
  padding-inline: .7rem;
  border-radius: .65rem;
  background: rgb(var(--md-surface-container));
  font-size: .825rem;
  color: rgb(var(--md-on-surface));
}
.tutor-suggestion:not(:disabled):hover { background: rgb(var(--md-primary-container)); }
.tutor-suggestion:disabled { opacity: .55; }
</style>
