<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { createReusableTemplate, useMediaQuery } from '@vueuse/core'
import { Flag, SquarePen } from '@lucide/vue'
import { learningToolLimits, practiceTutorTurnLimit, tutorLimits, type SavedPracticeTutorTurn, type TutorConversationReply } from '@testready/shared'
import TutorExchange from './TutorExchange.vue'
import TutorComposer from './TutorComposer.vue'
import TutorPanel from './TutorPanel.vue'
import TutorSubmissionNotice from './TutorSubmissionNotice.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card } from '@/ui/components/card'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { HostedRequestError } from '@/app/http'
import { useHostedSession } from '@/app/session'
import { useTutorConversation, type TutorPrompt, type TutorRequest, type TutorSendResult } from './useTutorConversation'
import { useI18nStore } from '@/i18n/store'
import type { MessageKey } from '@/i18n/messages'

/**
 * A tutor conversation about something on the page. On wide screens it opens as a card in the page's own layout, beside
 * what it explains; on phones and tablets as a bottom sheet. The conversation survives closing and reopening.
 */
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
const session = useHostedSession()
const [DefineConversation, Conversation] = createReusableTemplate()
const wide = useMediaQuery('(min-width: 64rem)')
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
  draft, attachment, pending, streaming, runId, steers, steering, stopping, controlError, stop, failed, unavailable, busy, message, failure, run, readDraft, focus, fillDraft, reset, submit, retry, editFailed,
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
    const image = session.account?.tutorModel?.acceptsImages ? prompt.attachment : undefined
    const reply = await props.request({ signal, followUp, prompt: followUp ? undefined : prompt.text, image: image?.dataUrl, onText })
    if (signal.aborted) return 'restored'
    if (!followUp) clearTranscript()
    turns.value.push({ message: prompt.text, image: image?.preview, reply })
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
  if ((!canCompose.value && !runId.value) || full.value) return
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
  if (wide.value) {
    // The card sits beside the page content; bring all of it, composer included, into view.
    const card: HTMLElement | undefined = panel.value?.$el
    card?.scrollIntoView({ block: 'nearest' })
    card?.querySelector('h2')?.focus({ preventScroll: true })
  }
  if (busy.value) return
  if (prompt !== undefined) {
    if (initial.value?.message === prompt || failed.value?.prompt.text === prompt) return
    const needsReset = initial.value || failed.value || draft.value || attachment.value || unavailable.value
    if (needsReset && !startNew(false)) return
    request('fresh', { text: prompt })
  } else if (!props.composeFirst && !unavailable.value && !failed.value && (props.loadHistory && initial.value || !initial.value && !message.value)) {
    request('restore')
  } else if (props.composeFirst || initial.value) {
    focus()
  }
}

async function close(restoreFocus = true) {
  isOpen.value = false
  await nextTick()
  if (restoreFocus && wide.value) trigger?.focus({ preventScroll: true })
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
  <DefineConversation>
    <TutorPanel :id="id" ref="panel" closable @close="close()">
      <template v-if="session.account?.tutorModel && composeFirst && (initial || failed || unavailable)" #actions>
        <Button variant="ghost" size="sm" :disabled="busy" @click="startNew()"><SquarePen aria-hidden="true" />{{ i18n.t('workspaceTutorNewChat') }}</Button>
      </template>
      <TutorExchange v-for="turn in turns" :key="turn.reply.turnId" :question="turn.message" :image="turn.image" :reply="turn.reply">
        <template v-if="report">
          <p v-if="reports.has(turn.reply.turnId)" class="text-xs text-muted-foreground" role="status">{{ i18n.t('workspaceTutorReported') }}</p>
          <div v-else-if="sharing === turn.reply.turnId" class="grid gap-2 rounded-lg border p-3 text-sm">
            <p>{{ i18n.t('workspaceTutorReportConsent') }}</p>
            <div class="flex flex-wrap gap-2">
              <Button size="sm" :disabled="busy" @click="share(turn.reply.turnId)">{{ i18n.t('workspaceTutorReportShare') }}</Button>
              <Button variant="ghost" size="sm" :disabled="busy" @click="selectReport()">{{ i18n.t('practiceCancel') }}</Button>
            </div>
            <WorkspaceNotice v-if="reportError" :text="i18n.t('workspaceTutorReportError')" tone="error" />
          </div>
          <Button v-else variant="ghost" size="xs" class="justify-self-start text-muted-foreground" :disabled="busy" @click="selectReport(turn.reply.turnId)">
            <Flag aria-hidden="true" />{{ i18n.t('workspaceTutorReport') }}
          </Button>
        </template>
      </TutorExchange>
      <TutorSubmissionNotice :pending="pending" :streaming="streaming" :steers="steers" :failed="failed" :busy="busy" :can-retry="!full"
        :can-edit="!!failed?.prompt.text && (!!initial || !!composeFirst)" @retry="retry" @edit="editFailed" />
      <p v-if="controlError" role="status" class="text-sm text-muted-foreground">{{ i18n.t(controlError) }}</p>
      <WorkspaceNotice v-if="unavailable" :text="i18n.t('workspaceTutorUnavailable')" tone="error" />
      <WorkspaceNotice v-else-if="message && !pending && !failed" :text="i18n.t(message)" tone="error">
        <Button v-if="failure?.code !== 'ai_unavailable' && !initial && !composeFirst" variant="outline" size="sm" :disabled="busy" @click="request('fresh')">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <p v-else-if="composeFirst && !initial && !pending && !failed && !unavailable" class="text-sm text-muted-foreground">
        {{ i18n.t('workspaceTutorEmpty') }}
      </p>
      <template #footer>
        <div v-if="full" class="flex flex-wrap items-center gap-2 border-t p-3">
          <p class="text-sm text-muted-foreground">{{ i18n.t('workspaceTutorFull') }}</p>
          <Button variant="outline" size="sm" :disabled="busy" @click="request('fresh')">{{ i18n.t('workspaceTutorNew') }}</Button>
        </div>
        <TutorComposer v-else ref="composer" v-model="draft" v-model:image="attachment"
          :label="i18n.t(initial ? 'learnPlaceholderAsk' : 'learningAskQuestion')" :max-length="maxLength"
          :busy="busy" :running="!!runId" :steering="steering" :stopping="stopping" :disabled="!canCompose && !runId" @send="send" @stop="stop">
          <template v-if="$slots.context" #context><slot name="context" /></template>
          <template v-if="suggestions?.length && turns.length === 1" #tools>
            <Button v-for="suggestion in suggestions" :key="suggestion" variant="secondary" size="sm" class="h-auto min-h-8 whitespace-normal"
              :disabled="busy || !!failed" @click="fillDraft(i18n.t(suggestion))">{{ i18n.t(suggestion) }}</Button>
          </template>
        </TutorComposer>
      </template>
    </TutorPanel>
  </DefineConversation>
  <Card v-if="wide && isOpen" data-tutor-card class="sticky top-[calc(var(--site-header-height)+1rem)] h-[min(48rem,calc(100dvh-var(--site-header-height)-2rem))] gap-0 overflow-hidden py-0">
    <Conversation />
  </Card>
  <Sheet v-else-if="!wide" :open="isOpen" @update:open="open => { if (!open) close() }">
    <SheetContent side="bottom" class="h-[90dvh] gap-0 overflow-hidden rounded-t-xl p-0 [&>button]:hidden">
      <SheetHeader class="sr-only">
        <SheetTitle>{{ i18n.t('workspaceTutorTitle') }}</SheetTitle>
        <SheetDescription>{{ i18n.t('workspaceTutorConversation') }}</SheetDescription>
      </SheetHeader>
      <Conversation />
    </SheetContent>
  </Sheet>
</template>

<style>
/* A page puts its content and the tutor in `.hosted-tutor-layout`; while the tutor card is open they sit side by side. */
@media (min-width: 64rem) {
  .hosted-tutor-layout:has(> [data-tutor-card]) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
    align-items: start;
    gap: 1.5rem;
  }
}
</style>
