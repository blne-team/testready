import { computed, ref, shallowRef, watch } from 'vue'
import { learningToolLimits, newId, type CanvasProposal, type LearningSessionPage, type LearningSessionSources, type LearningSessionTurn, type RecordingMoment, type TutorReply } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { HostedRequestError } from '@/app/http'
import { useLearningStore } from './store'
import { useI18nStore } from '@/i18n/store'
import type TutorComposer from '@/tutor/TutorComposer.vue'
import type TutorPanel from '@/tutor/TutorPanel.vue'
import { useTutorConversation, type TutorPrompt, type TutorRequest, type TutorSendResult } from '@/tutor/useTutorConversation'
import type { SlideLocation } from './canvas/slide-decks'
import { learningSessions, type LearningSessionSubmission } from './api'

export interface StudyChatOptions {
  learningId: string
  /** The lecture or board this page's new chats are about. */
  anchor?: { lectureId: string } | { boardId: string }
  defaultGoal?: () => string
  /**
   * For a chat about a board: saves the board and returns its selection to send with a question (possibly empty, so the
   * tutor can still draw) with a picture of drawn items, or `null` when the board could not be saved.
   */
  boardSelection?: (attachImage: boolean) => Promise<{ ids: string[]; image?: string } | null>
  /** Called when the open chat changes, so the page can keep it in its address. */
  onOpen?: (id: string | undefined) => void
}

/** The session API accepts material pages separately; a lecture slide's text goes with the question, after it. */
type DeckFocus = { number: number; text: string }
const slideContextSeparator = '\n\n'

type TurnCommand = { id: string; submission: LearningSessionSubmission }

/**
 * A learner's study chats in one learning, optionally anchored to a lecture or board. The state lives with the page, so the view can sit
 * in a side panel or a sheet that opens and closes. A chat is created only when its first question is sent.
 */
export function useStudyChat(options: StudyChatOptions) {
  const store = useLearningStore()
  const i18n = useI18nStore()
  const hostedSession = useHostedSession()
  const canvasPreview = shallowRef<CanvasProposal>()
  const canvasOutput = ref<string>()
  const composer = shallowRef<InstanceType<typeof TutorComposer>>()
  const panel = shallowRef<InstanceType<typeof TutorPanel>>()
  const openId = ref<string>()
  const page = shallowRef<LearningSessionPage>()
  const turns = ref<LearningSessionTurn[]>([])
  const before = ref<number>()
  const moment = shallowRef<RecordingMoment>()
  const slide = shallowRef<SlideLocation>()
  const deckSlide = shallowRef<DeckFocus>()
  const maxLength = computed(() => learningToolLimits.queryChars -
    (deckSlide.value ? learningToolLimits.slideContextChars + slideContextSeparator.length : 0))
  const previews = new Map<number, string>()
  /** The id a new chat gets with its first question; kept across retries of that question. */
  let creating: string | undefined
  let requestedChat: string | undefined

  const conversation = useTutorConversation<TurnCommand>({
    composer, panel, maxLength: () => maxLength.value, clearTranscript,
    send: requestTurn,
    onCanvas(proposal) {
      canvasOutput.value = undefined
      canvasPreview.value = proposal
    },
  })
  const { busy, message, run, submit, reset, focus, readDraft } = conversation
  const contextAvailable = computed(() => page.value?.contextAvailable ?? true)

  function clearTranscript() {
    page.value = undefined
    turns.value = []
    before.value = undefined
    previews.clear()
    showDrawing(undefined)
  }

  function adopt(result: LearningSessionPage) {
    page.value = result
    turns.value = result.turns
    before.value = result.before
    showDrawing(result.turns.at(-1)?.reply)
  }

  /**
   * Previews the latest reply's drawing on the board until the learner keeps or undoes it, as during the run, so it is
   * still drawn after the chat is reopened. A kept or undone drawing is recorded without shapes.
   */
  function showDrawing(reply: TutorReply | null | undefined) {
    const drawing = reply?.canvasOutputId && reply.canvas && reply.canvas.shapes.length + reply.canvas.updates.length > 0
    canvasOutput.value = drawing ? reply.canvasOutputId : undefined
    canvasPreview.value = drawing ? reply.canvas : undefined
  }

  async function fetchPage(signal: AbortSignal, id: string, earlier?: number) {
    const result = await learningSessions.open(options.learningId, id, signal, earlier)
    if (signal.aborted || openId.value !== id) return
    if (earlier === undefined) adopt(result)
    else {
      page.value = result
      turns.value = [...result.turns, ...turns.value]
      before.value = result.before
    }
  }

  watch(busy, running => {
    if (running || !requestedChat) return
    const id = requestedChat
    requestedChat = undefined
    open(id)
  })

  function open(id: string) {
    if (openId.value === id && page.value) return
    if (busy.value) {
      requestedChat = id
      return
    }
    reset()
    moment.value = undefined
    slide.value = undefined
    deckSlide.value = undefined
    openId.value = id
    options.onOpen?.(id)
    void run(async signal => {
      await fetchPage(signal, id)
      if (!signal.aborted) await panel.value?.jumpToLatest()
    }, 'learningChatLoadError')
  }

  function readEarlier() {
    const id = openId.value
    if (!id || before.value === undefined) return
    const earlier = before.value
    void run(async signal => {
      const log = panel.value?.transcript
      const height = log?.scrollHeight ?? 0
      await fetchPage(signal, id, earlier)
      if (!signal.aborted && log) requestAnimationFrame(() => { log.scrollTop += log.scrollHeight - height })
    }, 'learningChatLoadError')
  }

  /** Starts a new chat; the first question creates it. A playback moment or slide travels with that question. */
  function startNew(focusAt?: RecordingMoment | SlideLocation | DeckFocus) {
    requestedChat = undefined
    if (busy.value) return
    reset()
    openId.value = undefined
    creating = undefined
    moment.value = focusAt && 'timeMs' in focusAt ? focusAt : undefined
    slide.value = focusAt && 'page' in focusAt ? focusAt : undefined
    deckSlide.value = focusAt && 'text' in focusAt ? focusAt : undefined
    options.onOpen?.(undefined)
    focus()
  }

  function remove(id: string, done: () => void) {
    void run(async signal => {
      await learningSessions.remove(options.learningId, id, signal)
      if (signal.aborted) return
      done()
      store.updateChat(options.learningId, id)
      if (openId.value === id) {
        reset()
        openId.value = undefined
        creating = undefined
        moment.value = undefined
        slide.value = undefined
        deckSlide.value = undefined
        options.onOpen?.(undefined)
      }
    }, 'learningSessionDeleteError')
  }

  /**
   * The tutor draws on every material the chat can use, including the learner’s uploads. A new chat’s
   * first question sends none, and the Worker uses them all.
   */
  function allSources(): Partial<LearningSessionSources> {
    const sources = page.value?.sources
    if (!sources) return {}
    return {
      citedSections: sources.filter(source => !source.ownMaterial).map(source => source.key),
      ownMaterials: sources.filter(source => source.ownMaterial).map(source => source.key),
    }
  }

  function ask(provided?: TutorPrompt) {
    const prompt = provided ?? readDraft()
    if (!prompt.text || !contextAvailable.value) return
    void submit({
      prompt, consumeDraft: !provided, error: 'workspaceTutorReplyError',
      async prepare(signal) {
        const acceptsImages = !!hostedSession.account?.tutorModel?.acceptsImages
        const selection = await options.boardSelection?.(acceptsImages && !prompt.attachment)
        if (signal.aborted) return
        if (selection === null) {
          message.value = 'canvasSaveBeforeAsk'
          return
        }
        const id = openId.value ?? (creating ??= newId())
        const session = openId.value ? undefined : { goal: options.defaultGoal?.() ?? '', ...options.anchor }
        const context = deckSlide.value
        const label = context && i18n.t('canvasSlideNumber', { n: context.number })
        const excerpt = label && `${label}\n${context.text}`.slice(0, learningToolLimits.slideContextChars)
        return { id, submission: {
          question: excerpt ? `${prompt.text}${slideContextSeparator}${excerpt}` : prompt.text, locale: i18n.locale, submissionId: newId(), previous: turns.value.at(-1)?.index ?? 0,
          ...allSources(), session, items: selection?.ids, image: acceptsImages ? prompt.attachment?.dataUrl ?? selection?.image : undefined, media: moment.value, slide: slide.value,
        } }
      },
    })
  }

  async function requestTurn(command: TurnCommand, prompt: TutorPrompt, signal: AbortSignal, onText: TutorRequest['onText']): Promise<TutorSendResult> {
    const { id, submission } = command
    const opened = () => openId.value === id || (submission.session !== undefined && creating === id)
    try {
      const { turn, page: created } = await learningSessions.send(options.learningId, id, submission, signal, onText)
      if (signal.aborted || !opened()) return 'restored'
      if (prompt.attachment && submission.image === prompt.attachment.dataUrl) previews.set(turn.index, prompt.attachment.preview)
      if (created) {
        // The first question created the chat.
        creating = undefined
        openId.value = id
        adopt(created)
        store.updateChat(options.learningId, id, created.session)
        options.onOpen?.(id)
      } else if (!turns.value.some(entry => entry.index === turn.index)) turns.value.push(turn)
      moment.value = undefined
      slide.value = undefined
      deckSlide.value = undefined
      showDrawing(turn.reply)
      return 'reply'
    } catch (error) {
      if (signal.aborted || !opened()) return 'restored'
      if (!(error instanceof HostedRequestError) || error.status !== 409 || error.code === 'session_limit') throw error
      const sourcesChanged = error.code === 'learning_sources_changed'
      if (sourcesChanged) {
        moment.value = undefined
        slide.value = undefined
        deckSlide.value = undefined
      }
      if (openId.value) await fetchPage(signal, id)
      return { action: 'edit', message: sourcesChanged ? 'learningSourcesChanged' : 'learningChatChanged' }
    }
  }

  function dismissCanvas(output: string, discarded = false) {
    if (discarded) {
      const turn = turns.value.find(turn => turn.reply?.canvasOutputId === output)
      if (turn?.reply?.canvas) turn.reply.canvas = { note: turn.reply.canvas.note, shapes: [], updates: [] }
    }
    if (canvasOutput.value === output) {
      canvasOutput.value = undefined
      canvasPreview.value = undefined
    }
  }

  return {
    ...conversation, composer, panel, openId, page, turns, before, moment, slide, deckSlide, maxLength, previews, contextAvailable, canvasPreview, dismissCanvas,
    open, readEarlier, startNew, remove, ask,
  }
}

export type StudyChat = ReturnType<typeof useStudyChat>
