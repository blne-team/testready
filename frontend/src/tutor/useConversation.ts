import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRafFn } from '@vueuse/core'
import {
  newId, tutorConversationLimits, tutorLimits, type BoardProposal, type DocumentPageRef, type TutorConversationPage,
  type TutorBoardState, type TutorConversationSummary, type TutorConversationTurn, type TutorKind, type TutorQuestion, type TutorTurnResult,
} from '@testready/shared'
import { HostedRequestError, type TutorStreamUpdate } from '@/app/http'
import { usePagedList } from '@/app/paging'
import { useHostedSession } from '@/app/session'
import { useRequestTask, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { tutorConversations, type ConversationPlace } from './conversations'
import type { TutorAttachment } from './tutorImage'

/** A question as the learner composed it: its text and an attached image. */
export interface TutorPrompt {
  text: string
  attachment?: TutorAttachment
}

/** What a question adds besides its text: a learning conversation's board state and document page. */
interface QuestionDetails {
  board?: TutorBoardState
  documentPage?: DocumentPageRef
  /** An image to send instead of the learner's attachment, such as a picture of what they drew. */
  image?: string
}

/** The composer and the transcript of the view that shows the conversation. */
interface Composer {
  focus(): void
  discardImage(): void
}
interface Transcript {
  transcript: HTMLElement | undefined
  jumpToLatest(): Promise<void>
  revealReply(): Promise<void>
  prepend(height: number): void
}

export interface ConversationOptions {
  kind: TutorKind
  /** The place the conversations are about: listing names it, and a conversation's first question carries it. */
  place: () => ConversationPlace
  /** What a question adds (see `QuestionDetails`), read as it is sent. Null stops the question, with the message the caller set. */
  details?: (prompt: TutorPrompt, signal: AbortSignal) => Promise<QuestionDetails | null>
  /** Called when the open conversation changes, so a page can keep it in its address. */
  onOpen?: (id: string | undefined) => void
  /** Called with each recorded turn, such as a Search turn's related questions. */
  onResult?: (result: TutorTurnResult) => void
  /** Called when the transcript is cleared, for a new or another conversation. */
  onClear?: () => void
  /** Called with the drawing the tutor proposes while it answers, and without one when there is none to show. */
  onProposal?: (proposal: BoardProposal | undefined) => void
  /** What else to do when the session loses access; the session store has already handled it. */
  onDenied?: (error: HostedRequestError) => void
}

type TurnCommand = { id: string; question: TutorQuestion }
/** How a question ended: a reply, nothing to show (aborted or stopped), or a failure the learner can retry or edit. */
type SendResult = 'reply' | 'restored' | { action: 'retry' | 'edit'; message: RequestMessage }
interface Submission {
  prompt: TutorPrompt
  prepare: (signal: AbortSignal) => TurnCommand | undefined | Promise<TurnCommand | undefined>
  error: TextKey
  consumeDraft?: boolean
  reveal?: boolean
}

/** Conflicts after which the conversation is read again and the learner can edit or resend their question. */
const conflicts: Partial<Record<string, TextKey>> = {
  conversation_changed: 'tutorConversationChanged',
  tutor_context_changed: 'tutorContextChanged',
}

/**
 * A learner's tutor conversations about one place, of any kind (Search, Practice, a learning): the conversation open in
 * the view with its transcript, read a page at a time; the place's earlier conversations, listed when first asked for and
 * kept current as conversations are created and deleted here; the draft, the streamed reply, steering and stopping the
 * run, and retries. A conversation is created by its first question. The state lives with the page, so the view can sit
 * in a panel or a sheet that opens and closes.
 */
export function useConversation(options: ConversationOptions) {
  const i18n = useI18nStore()
  const hostedSession = useHostedSession()
  const composer = shallowRef<Composer>()
  const view = shallowRef<Transcript>()

  const openId = ref<string>()
  const summary = shallowRef<TutorConversationSummary>()
  const turns = ref<TutorConversationTurn[]>([])
  const before = ref<number>()
  const reachable = ref(true)
  /** Previews of the images the learner attached here, by turn index. */
  const previews = new Map<number, string>()
  /** The id a new conversation gets with its first question; kept across retries of that question. */
  let creating: string | undefined
  let requested: string | undefined
  const listTask = useRequestTask()
  /** The place's conversations, listed when first asked for, a page at a time. */
  const conversationList = usePagedList('conversations',
    (from, signal) => tutorConversations.list(options.kind, options.place(), from ?? undefined, signal), { task: listTask, error: 'tutorConversationLoadError' })
  const { rows: conversations, cursor: moreConversations } = conversationList

  const draft = ref('')
  const attachment = shallowRef<TutorAttachment>()
  const pending = shallowRef<TutorPrompt>()
  /**
   * Reply text received so far for the pending prompt, shown at most once per animation frame: a network chunk carries
   * many deltas, and the reply renders once for all of them.
   */
  const streaming = ref('')
  let received = ''
  const shownFrame = useRafFn(() => { streaming.value = received }, { immediate: false, once: true })
  function receive(text: string) {
    received = text
    shownFrame.resume()
  }
  function clearStreaming() {
    shownFrame.pause()
    received = ''
    streaming.value = ''
  }
  const runId = ref<string>()
  const steers = ref<string[]>([])
  const steering = ref(false)
  const stopping = ref(false)
  const failed = shallowRef<{ prompt: TutorPrompt; message: RequestMessage; retryable: boolean }>()
  const unavailable = ref(false)
  let owner = new AbortController()
  let retrySubmission: Submission | undefined

  const denied = (error: HostedRequestError) => {
    loseAccess()
    options.onDenied?.(error)
  }
  const { busy, message, failure, run, cancel } = useRequestTask(denied)
  /** Steering and stopping run beside the reply's request; their outcome is a message of its own. */
  const control = useRequestTask(denied)
  const controlError = control.message

  const lastIndex = computed(() => turns.value.at(-1)?.index ?? 0)
  const full = computed(() => lastIndex.value >= tutorConversationLimits.turns)
  /** Whether the learner can ask in the open conversation, or start one. */
  const available = computed(() => reachable.value && !full.value)

  function clearTranscript() {
    summary.value = undefined
    turns.value = []
    before.value = undefined
    reachable.value = true
    previews.clear()
    options.onClear?.()
  }

  /** Abandons the reply in progress and clears the transcript, the draft and every message. */
  function reset() {
    owner.abort()
    owner = new AbortController()
    clearTranscript()
    draft.value = ''
    attachment.value = undefined
    composer.value?.discardImage()
    pending.value = undefined
    clearStreaming()
    runId.value = undefined
    steers.value = []
    steering.value = false
    stopping.value = false
    controlError.value = null
    options.onProposal?.(undefined)
    failed.value = undefined
    retrySubmission = undefined
    unavailable.value = false
    message.value = null
  }

  function loseAccess() {
    reset()
    unavailable.value = true
  }

  function readDraft(text = draft.value, image = attachment.value): TutorPrompt {
    return { text: text.trim() || (image ? i18n.t('workspaceTutorDescribeImage') : ''), attachment: image }
  }

  function focus() {
    void nextTick(() => composer.value?.focus())
  }

  function fillDraft(text: string) {
    draft.value = text.slice(0, tutorLimits.questionChars)
    focus()
  }

  function restoreDraft(prompt: TutorPrompt) {
    draft.value = prompt.text
    attachment.value = prompt.attachment
  }

  function editFailed() {
    if (!failed.value || busy.value) return
    restoreDraft(failed.value.prompt)
    failed.value = undefined
    retrySubmission = undefined
    message.value = null
    focus()
  }

  function adopt(page: TutorConversationPage) {
    summary.value = page.conversation
    turns.value = page.turns
    before.value = page.before
    reachable.value = page.available || (page.turns.at(-1)?.index ?? 0) >= tutorConversationLimits.turns
  }

  async function fetchPage(signal: AbortSignal, id: string, earlier?: number) {
    const page = await tutorConversations.open(id, signal, earlier)
    if (signal.aborted || openId.value !== id) return
    if (earlier === undefined) adopt(page)
    else {
      turns.value = [...page.turns, ...turns.value]
      before.value = page.before
    }
  }

  watch(busy, running => {
    if (running || !requested) return
    const id = requested
    requested = undefined
    open(id)
  })

  /** Opens conversation `id`, after the reply in progress when there is one. */
  function open(id: string) {
    if (openId.value === id && summary.value) return
    if (busy.value) {
      requested = id
      return
    }
    reset()
    openId.value = id
    options.onOpen?.(id)
    void run(async signal => {
      await fetchPage(signal, id)
      if (!signal.aborted) await view.value?.jumpToLatest()
    }, 'tutorConversationLoadError')
  }

  /** Opens the place's latest conversation; false when it has none. */
  async function openLatest(signal: AbortSignal) {
    const page = await tutorConversations.list(options.kind, options.place(), undefined, signal)
    if (signal.aborted) return false
    conversationList.show(page)
    const id = page.conversations[0]?.id
    if (!id) return false
    openId.value = id
    options.onOpen?.(id)
    await fetchPage(signal, id)
    return !signal.aborted
  }

  function readEarlier() {
    const id = openId.value
    if (!id || before.value === undefined) return
    const earlier = before.value
    void run(async signal => {
      const panel = view.value
      const log = panel?.transcript
      const height = log?.scrollHeight ?? 0
      await fetchPage(signal, id, earlier)
      if (!signal.aborted && log && panel) requestAnimationFrame(() => {
        if (log.isConnected && openId.value === id) panel.prepend(log.scrollHeight - height)
      })
    }, 'tutorConversationLoadError')
  }

  /** Lists the place's conversations, or the next page of them with `more`. */
  function listConversations(more = false) {
    if (!listTask.busy.value) void (more ? conversationList.more() : conversationList.load())
  }

  /** Keeps a listed place's conversations current: `created` first, or without it conversation `id` removed. */
  function listed(id: string, created?: TutorConversationSummary) {
    if (!conversations.value) return
    conversations.value = [...created ? [created] : [], ...conversations.value.filter(item => item.id !== id)]
  }

  function close() {
    reset()
    openId.value = undefined
    creating = undefined
    options.onOpen?.(undefined)
  }

  /** Leaving a question also abandons its outstanding reads, reply and history. */
  function changePlace() {
    requested = undefined
    cancel()
    listTask.cancel()
    listTask.message.value = null
    conversations.value = undefined
    moreConversations.value = null
    close()
  }

  /** Clears the view for a new conversation, which its first question creates; false while a reply is in progress. */
  function startNew() {
    requested = undefined
    if (busy.value) return false
    close()
    return true
  }

  function remove(id: string, done: () => void) {
    void run(async signal => {
      await tutorConversations.remove(id, signal)
      if (signal.aborted) return
      done()
      listed(id)
      if (openId.value === id) close()
    }, 'tutorConversationDeleteError')
  }

  /** Shares turn `id` with the site owner. */
  async function report(id: string, signal: AbortSignal) {
    await tutorConversations.report(id, signal)
    const turn = turns.value.find(entry => entry.id === id)
    if (turn && !signal.aborted) turn.reported = true
  }

  /** Adds the learner's message to the run in progress. */
  async function steer(text: string) {
    const id = runId.value
    if (!id || !text || steering.value || stopping.value) return
    const signal = owner.signal
    steering.value = true
    controlError.value = null
    try {
      await tutorConversations.steer(id, text, signal)
      if (signal.aborted) return
      if (draft.value.trim() === text) draft.value = ''
      if (runId.value === id) {
        steers.value.push(text)
        void view.value?.jumpToLatest()
      }
    } catch (error) {
      if (!signal.aborted && runId.value === id) control.fail(error, 'workspaceTutorSteerError')
    } finally {
      if (!signal.aborted) steering.value = false
    }
  }

  async function stop() {
    const id = runId.value
    if (!id || stopping.value) return
    const signal = owner.signal
    stopping.value = true
    controlError.value = null
    try {
      await tutorConversations.stop(id, signal)
    } catch (error) {
      if (!signal.aborted && runId.value === id) {
        control.fail(error, 'workspaceTutorStopError')
        stopping.value = false
      }
    }
  }

  async function send({ id, question }: TurnCommand, prompt: TutorPrompt, signal: AbortSignal, onText: (event: TutorStreamUpdate) => void): Promise<SendResult> {
    const current = () => openId.value === id || (question.place !== undefined && creating === id)
    try {
      const result = await tutorConversations.ask(id, question, signal, onText)
      if (signal.aborted || !current()) return 'restored'
      const { turn, conversation: created } = result
      if (prompt.attachment && question.image === prompt.attachment.dataUrl) previews.set(turn.index, prompt.attachment.preview)
      if (created) {
        creating = undefined
        openId.value = id
        summary.value = created
        turns.value = [turn]
        before.value = undefined
        listed(id, created)
        options.onOpen?.(id)
      } else if (!turns.value.some(entry => entry.index === turn.index)) turns.value.push(turn)
      options.onResult?.(result)
      return 'reply'
    } catch (error) {
      if (signal.aborted || !current()) return 'restored'
      const conflict = error instanceof HostedRequestError && error.status === 409 && error.code ? conflicts[error.code] : undefined
      if (!conflict) throw error
      if (openId.value) await fetchPage(signal, id)
      else creating = undefined
      return { action: prompt.text ? 'edit' : 'retry', message: conflict }
    }
  }

  /** Sends one question and shows its streamed reply; while a run is in progress, the draft steers it instead. */
  async function submit(submission: Submission) {
    if (unavailable.value) return
    if (busy.value) {
      if (submission.consumeDraft) void steer(submission.prompt.text)
      return
    }
    controlError.value = null
    options.onProposal?.(undefined)
    if (failed.value) view.value?.transcript?.focus({ preventScroll: true })
    failed.value = undefined
    retrySubmission = undefined
    const { prompt, error } = submission
    const signalOwner = owner.signal
    let command: TurnCommand | undefined
    let result: SendResult | undefined
    let scroll: Promise<void> | undefined
    await run(async taskSignal => {
      const signal = AbortSignal.any([taskSignal, signalOwner])
      try {
        command = await submission.prepare(signal)
        if (signal.aborted || command === undefined) return
        if (submission.consumeDraft) {
          draft.value = ''
          if (prompt.attachment) {
            attachment.value = undefined
            composer.value?.discardImage()
          }
        }
        pending.value = prompt
        clearStreaming()
        if (submission.reveal !== false) scroll = view.value?.jumpToLatest()
        result = await send(command, prompt, signal, event => {
          if (signal.aborted) return
          if ('runId' in event) runId.value = event.runId
          else if ('proposal' in event) options.onProposal?.(event.proposal)
          else receive('reset' in event ? '' : received + event.delta)
        })
      } catch (cause) {
        if (signal.aborted) return
        if (cause instanceof HostedRequestError && cause.code === 'tutor_stopped') {
          result = 'restored'
          if (!draft.value.trim()) restoreDraft(prompt)
          controlError.value = 'workspaceTutorStopped'
        } else if (cause instanceof HostedRequestError && cause.status === 404) loseAccess()
        else throw cause
      }
    }, error)
    if (signalOwner.aborted) return
    pending.value = undefined
    clearStreaming()
    runId.value = undefined
    steers.value = []
    stopping.value = false
    if (result !== 'reply') options.onProposal?.(undefined)
    if (result === 'reply') {
      if (scroll) {
        await scroll
        if (!signalOwner.aborted) void view.value?.revealReply()
      }
    } else if (result && result !== 'restored') saveFailure(result.message, result.action === 'retry')
    else if (message.value && command !== undefined) saveFailure(message.value, failure.value?.code !== 'ai_unavailable')

    function saveFailure(label: RequestMessage, retryable: boolean) {
      const original = command
      failed.value = { prompt, message: label, retryable }
      if (retryable && original !== undefined) retrySubmission = { ...submission, consumeDraft: false, prepare: () => original }
    }
  }

  function retry() {
    if (retrySubmission) void submit(retrySubmission)
  }

  /**
   * Asks `provided` (the draft, which it consumes, unless given) in the open conversation, or in a new one. An empty prompt
   * asks the kind's own first request on the learner's behalf. With `restore`, the place's latest conversation is opened
   * instead when it has one.
   */
  function ask(provided?: TutorPrompt, { restore = false } = {}) {
    const prompt = provided ?? readDraft()
    void submit({
      prompt, consumeDraft: !provided, reveal: !restore,
      error: openId.value ? 'workspaceTutorReplyError' : 'workspaceAiExplanationError',
      async prepare(signal) {
        if (restore && await openLatest(signal)) {
          await view.value?.jumpToLatest()
          return
        }
        if (signal.aborted) return
        const first = !openId.value
        const details = options.details ? await options.details(prompt, signal) : {}
        if (signal.aborted || !details) return
        const acceptsImages = !!hostedSession.account?.tutorModel?.acceptsImages
        const { image = acceptsImages ? prompt.attachment?.dataUrl : undefined, ...turnDetails } = details
        const id = openId.value ?? (creating ??= newId())
        return { id, question: {
          kind: options.kind, ...(first && { place: options.place() }),
          previous: lastIndex.value, submissionId: newId(), question: prompt.text || undefined, locale: i18n.locale,
          image: acceptsImages ? image : undefined, ...turnDetails,
        } as TutorQuestion }
      },
    })
  }

  /**
   * For a kind whose conversation starts with its own first request (Practice): reopens the place's latest conversation,
   * or asks that request in a new one, unless something is already shown.
   */
  function resume() {
    if (busy.value || unavailable.value || failed.value || turns.value.length || message.value) return
    ask({ text: '' }, { restore: true })
  }

  /** A spoken question for the place, as text the learner edits before asking. */
  const transcribe = (audio: Blob, signal: AbortSignal) => tutorConversations.transcribe(options.kind, options.place(), i18n.locale, audio, signal)

  /** Asks `text` as the first question of a new conversation, unless the open one already began with it. */
  function askNew(text: string) {
    if (busy.value || turns.value[0]?.question === text || failed.value?.prompt.text === text) return
    const shown = turns.value.length || failed.value || draft.value || attachment.value || unavailable.value
    if (shown && !startNew()) return
    ask({ text })
  }

  return {
    composer, view, openId, summary, turns, before, available, full, previews, conversations, moreConversations, listTask,
    draft, attachment, pending, streaming, runId, steers, steering, stopping, controlError, failed, unavailable,
    busy, message, failure, run,
    readDraft, focus, fillDraft, editFailed, retry, open, readEarlier, listConversations, changePlace, startNew, remove, report,
    steer, stop, ask, resume, askNew, transcribe,
  }
}

export type Conversation = ReturnType<typeof useConversation>
