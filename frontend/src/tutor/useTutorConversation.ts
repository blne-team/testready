import type { TutorStreamUpdate } from '@/app/http'
import { nextTick, ref, shallowRef, type Ref } from 'vue'
import type { CanvasProposal, TutorFollowUp } from '@testready/shared'
import { HostedRequestError, hostedRequest } from '@/app/http'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import type { TutorAttachment } from './tutorImage'
import { useRequestTask } from '@/app/useRequestTask'

/** One tutor request: the follow-up or new question, an optional image, and a sink for streamed reply text. */
export interface TutorRequest {
  signal: AbortSignal
  followUp?: TutorFollowUp
  prompt?: string
  image?: string
  onText: (event: TutorStreamUpdate) => void
}

export interface TutorPrompt {
  text: string
  attachment?: TutorAttachment
}

export type TutorSendResult =
  | 'reply'
  | 'restored'
  | { action: 'restore-draft' | 'retry' | 'edit'; message: MessageKey }

interface Composer {
  focus(): void
  discardImage(): void
}

interface Panel {
  transcript: HTMLElement | undefined
  jumpToLatest(): Promise<void>
  revealReply(): Promise<void>
}

interface TutorConversationOptions<Command> {
  composer: Ref<Composer | undefined>
  panel: Ref<Panel | undefined>
  maxLength: () => number
  clearTranscript: () => void
  /** What else to do when the session loses access; the session store has already handled it. */
  onDenied?: (error: HostedRequestError) => void
  onCanvas?: (canvas: CanvasProposal | undefined) => void
  send: (command: Command, prompt: TutorPrompt, signal: AbortSignal, onText: (event: TutorStreamUpdate) => void) => Promise<TutorSendResult>
}

interface Submission<Command> {
  prompt: TutorPrompt
  prepare: (signal: AbortSignal) => Command | undefined | Promise<Command | undefined>
  error: MessageKey
  consumeDraft?: boolean
  reveal?: boolean
}

export function useTutorConversation<Command>(options: TutorConversationOptions<Command>) {
  const i18n = useI18nStore()
  const draft = ref('')
  const attachment = shallowRef<TutorAttachment>()
  const pending = shallowRef<TutorPrompt>()
  /** Reply text received so far for the pending prompt. */
  const streaming = ref('')
  const runId = ref<string>()
  const steers = ref<string[]>([])
  const steering = ref(false)
  const stopping = ref(false)

  const failed = shallowRef<{ prompt: TutorPrompt; message: MessageKey; retryable: boolean }>()
  const unavailable = ref(false)
  let conversation = new AbortController()
  let retrySubmission: Submission<Command> | undefined

  const denied = (error: HostedRequestError) => {
    loseAccess()
    options.onDenied?.(error)
  }
  const { busy, message, failure, run } = useRequestTask(denied)
  /** Steering and stopping run beside the reply's request; their outcome is a message of its own. */
  const control = useRequestTask(denied)
  const controlError = control.message

  function reset() {
    conversation.abort()
    conversation = new AbortController()
    options.clearTranscript()
    draft.value = ''
    attachment.value = undefined
    options.composer.value?.discardImage()
    pending.value = undefined
    streaming.value = ''
    runId.value = undefined
    steers.value = []
    steering.value = false
    stopping.value = false
    controlError.value = null
    options.onCanvas?.(undefined)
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
    void nextTick(() => options.composer.value?.focus())
  }

  function fillDraft(text: string) {
    draft.value = text.slice(0, options.maxLength())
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

  async function steer(text: string) {
    const id = runId.value
    if (!id || !text || steering.value || stopping.value) return
    const signal = conversation.signal
    steering.value = true
    controlError.value = null
    try {
      await hostedRequest(`/tutor/runs/${id}/steers`, signal, 'POST', { text })
      if (signal.aborted) return
      if (draft.value.trim() === text) draft.value = ''
      if (runId.value === id) {
        steers.value.push(text)
        void options.panel.value?.jumpToLatest()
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
    const signal = conversation.signal
    stopping.value = true
    controlError.value = null
    try {
      await hostedRequest(`/tutor/runs/${id}/stop`, signal, 'POST')
    } catch (error) {
      if (!signal.aborted && runId.value === id) {
        control.fail(error, 'workspaceTutorStopError')
        stopping.value = false
      }
    }
  }

  async function submit(submission: Submission<Command>) {
    if (unavailable.value) return
    if (busy.value) {
      if (submission.consumeDraft) void steer(submission.prompt.text)
      return
    }
    controlError.value = null
    options.onCanvas?.(undefined)
    if (failed.value) options.panel.value?.transcript?.focus({ preventScroll: true })
    failed.value = undefined
    retrySubmission = undefined
    const { prompt, error } = submission
    const owner = conversation.signal
    let command: Command | undefined
    let result: TutorSendResult | undefined
    let scroll: Promise<void> | undefined
    await run(async taskSignal => {
      const signal = AbortSignal.any([taskSignal, owner])
      try {
        command = await submission.prepare(signal)
        if (signal.aborted || command === undefined) return
        if (submission.consumeDraft) {
          draft.value = ''
          if (prompt.attachment) {
            attachment.value = undefined
            options.composer.value?.discardImage()
          }
        }
        pending.value = prompt
        streaming.value = ''
        if (submission.reveal !== false) scroll = options.panel.value?.jumpToLatest()
        result = await options.send(command, prompt, signal, event => {
          if ('runId' in event) runId.value = event.runId
          else if ('canvas' in event) options.onCanvas?.(event.canvas)
          else streaming.value = 'reset' in event ? '' : streaming.value + event.delta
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
    if (owner.aborted) return
    pending.value = undefined
    streaming.value = ''
    runId.value = undefined
    steers.value = []
    stopping.value = false
    if (result !== 'reply') options.onCanvas?.(undefined)
    if (result === 'reply') {
      if (scroll) {
        await scroll
        if (!owner.aborted) void options.panel.value?.revealReply()
      }
    } else if (result && result !== 'restored') {
      if (result.action === 'restore-draft') {
        restoreDraft(prompt)
        message.value = result.message
      } else {
        saveFailure(result.message, result.action === 'retry')
      }
    } else if (message.value && command !== undefined) {
      saveFailure(message.value, failure.value?.code !== 'ai_unavailable')
    }

    function saveFailure(label: MessageKey, retryable: boolean) {
      const original = command
      failed.value = { prompt, message: label, retryable }
      if (retryable && original !== undefined) {
        retrySubmission = { ...submission, consumeDraft: false, prepare: () => original }
      }
    }
  }

  function retry() {
    if (retrySubmission) void submit(retrySubmission)
  }

  return { draft, attachment, pending, streaming, runId, steers, steering, stopping, controlError, stop, failed, unavailable, busy, message, failure, run, readDraft, focus, fillDraft, reset, submit, retry, editFailed }
}
