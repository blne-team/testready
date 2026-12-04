import { computed, ref, shallowRef } from 'vue'
import { learningToolLimits, newId, type HostedErrorCode, type LearningSessionPage, type LearningSessionSources, type LearningSessionSummary, type LearningSessionTurn, type LessonMediaMoment } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'
import type TutorComposer from '@/tutor/TutorComposer.vue'
import type TutorPanel from '@/tutor/TutorPanel.vue'
import { useTutorConversation, type TutorPrompt, type TutorRequest, type TutorSendResult } from '@/tutor/useTutorConversation'
import { learningSessions, type LearningSessionSpace, type LearningSessionSubmission } from './api'

export interface StudyChatOptions {
  space: LearningSessionSpace
  /** The lesson or board new chats are about; the chat list then shows only that anchor's chats. */
  anchor?: { lessonId: string } | { canvasId: string }
  defaultGoal?: () => string
  /**
   * For a chat about a board: saves the board and returns its selection to send with a question (possibly empty, so the
   * tutor can still draw) with a picture of drawn items, or `null` when the board could not be saved.
   */
  boardSelection?: () => Promise<{ ids: string[]; image?: string } | null>
  /** Called when the open chat changes, so the page can keep it in its address. */
  onOpen?: (id: string | undefined) => void
  onDenied: (error: HostedRequestError) => void
}

/** `snapshot` marks an image the board attached by itself, rather than a photo the learner chose. */
type TurnCommand = { id: string; submission: LearningSessionSubmission; snapshot: boolean }

/**
 * How a provider's refusal of a question's image reaches the client. A model that reads only text refuses any image, so a
 * board snapshot that was only extra context is dropped and the question sent again once.
 */
const imageRefusals: readonly HostedErrorCode[] = ['ai_completion_failed', 'tutor_image_rejected', 'invalid_tutor_image']

/**
 * A learner's study chats in one space or about one lesson or board. The state lives with the page, so the view can sit
 * in a side panel or a sheet that opens and closes. A chat is created only when its first question is sent.
 */
export function useStudyChat(options: StudyChatOptions) {
  const i18n = useI18nStore()
  const composer = shallowRef<InstanceType<typeof TutorComposer>>()
  const panel = shallowRef<InstanceType<typeof TutorPanel>>()
  const chats = shallowRef<LearningSessionSummary[]>()
  const cursor = ref<string>()
  const openId = ref<string>()
  const page = shallowRef<LearningSessionPage>()
  const turns = ref<LearningSessionTurn[]>([])
  const before = ref<number>()
  const moment = shallowRef<LessonMediaMoment>()
  const previews = new Map<number, string>()
  const anchorId = options.anchor && ('lessonId' in options.anchor ? options.anchor.lessonId : options.anchor.canvasId)
  /** The id a new chat gets with its first question; kept across retries of that question. */
  let creating: string | undefined

  const conversation = useTutorConversation<TurnCommand>({
    composer, panel, maxLength: () => learningToolLimits.queryChars, clearTranscript,
    onDenied(error) {
      chats.value = undefined
      options.onDenied(error)
    },
    send: requestTurn,
  })
  const { busy, message, run, submit, reset, focus, readDraft } = conversation
  const contextAvailable = computed(() => page.value?.contextAvailable ?? true)
  const current = computed(() => chats.value?.find(chat => chat.id === openId.value) ?? page.value?.session)

  function clearTranscript() {
    page.value = undefined
    turns.value = []
    before.value = undefined
    previews.clear()
  }

  function adopt(result: LearningSessionPage) {
    page.value = result
    turns.value = result.turns
    before.value = result.before
  }

  async function fetchPage(signal: AbortSignal, id: string, earlier?: number) {
    const result = await learningSessions.open(options.space, id, signal, earlier)
    if (signal.aborted || openId.value !== id) return
    if (earlier === undefined) adopt(result)
    else {
      page.value = result
      turns.value = [...result.turns, ...turns.value]
      before.value = result.before
    }
  }

  /** Loads the first page of chats; with `resume`, opens the newest titled one unless a chat is already open. */
  function loadChats(resume = false) {
    if (chats.value) {
      const latest = chats.value.find(chat => chat.title)
      if (resume && !openId.value && !page.value && latest) open(latest.id)
      return
    }
    void run(async signal => {
      const result = await learningSessions.list(options.space, signal, anchorId)
      if (signal.aborted) return
      chats.value = result.sessions
      cursor.value = result.next
      // A chat whose first question never got a reply has no title and nothing to resume.
      const latest = result.sessions.find(chat => chat.title)
      if (resume && latest && !openId.value && !conversation.draft.value) open(latest.id)
    }, undefined, 'savedLoadError')
  }

  function loadMoreChats() {
    const after = cursor.value
    if (!after) return
    void run(async signal => {
      const result = await learningSessions.list(options.space, signal, anchorId, after)
      if (signal.aborted) return
      const known = new Set(chats.value?.map(chat => chat.id))
      chats.value = [...chats.value ?? [], ...result.sessions.filter(chat => !known.has(chat.id))]
      cursor.value = result.next
    }, undefined, 'savedLoadError')
  }

  function open(id: string) {
    if (openId.value === id && page.value) return
    reset()
    moment.value = undefined
    openId.value = id
    options.onOpen?.(id)
    void run(async signal => {
      await fetchPage(signal, id)
      if (!signal.aborted) await panel.value?.jumpToLatest()
    }, undefined, 'personalConversationLoadError')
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
    }, undefined, 'personalConversationLoadError')
  }

  /** Starts a new chat; the first question creates it. A playback moment travels with that question. */
  function startNew(media?: LessonMediaMoment) {
    if (busy.value) return
    reset()
    openId.value = undefined
    creating = undefined
    moment.value = media
    options.onOpen?.(undefined)
    focus()
  }

  function remove(id: string) {
    void run(async signal => {
      try {
        await learningSessions.remove(options.space, id, signal)
      } catch (error) {
        if (!(error instanceof HostedRequestError) || error.status !== 404) throw error
      }
      if (signal.aborted) return
      chats.value = chats.value?.filter(chat => chat.id !== id)
      if (openId.value === id) startNew()
    }, undefined, 'learningSessionDeleteError')
  }

  /**
   * The tutor draws on every material the chat can use: the lesson's or course's, and the notebook's own. A new chat's
   * first question sends none, and the Worker uses them all.
   */
  function allSources(): Partial<LearningSessionSources> {
    const sources = page.value?.sources
    if (!sources) return {}
    return {
      curatedSources: sources.filter(source => !source.private).map(source => source.key),
      privateSources: sources.filter(source => source.private).map(source => source.key),
    }
  }

  function ask(prompt = readDraft()) {
    if (!prompt.text || !contextAvailable.value) return
    void submit({
      prompt, consumeDraft: true, error: 'workspaceTutorReplyError',
      async prepare(signal) {
        const selection = await options.boardSelection?.()
        if (signal.aborted) return
        if (selection === null) {
          message.value = 'canvasSaveBeforeAsk'
          return
        }
        const id = openId.value ?? (creating ??= newId())
        const session = openId.value ? undefined : { goal: options.defaultGoal?.() ?? '', ...options.anchor }
        return { id, snapshot: !prompt.attachment && !!selection?.image, submission: {
          question: prompt.text, locale: i18n.locale, submissionId: newId(), previous: turns.value.at(-1)?.index ?? 0,
          ...allSources(), session, items: selection?.ids, image: prompt.attachment?.dataUrl ?? selection?.image, media: moment.value,
        } }
      },
    })
  }

  /** Sends a question; when the provider refuses the board's own snapshot, sends it once more without the picture. */
  async function send({ id, submission, snapshot }: TurnCommand, signal: AbortSignal, onText: TutorRequest['onText']) {
    try {
      return await learningSessions.send(options.space, id, submission, signal, onText)
    } catch (error) {
      if (!snapshot || signal.aborted || !(error instanceof HostedRequestError) || !error.code || !imageRefusals.includes(error.code)) throw error
      return await learningSessions.send(options.space, id, { ...submission, image: undefined }, signal, onText)
    }
  }

  async function requestTurn(command: TurnCommand, prompt: TutorPrompt, signal: AbortSignal, onText: TutorRequest['onText']): Promise<TutorSendResult> {
    const { id, submission } = command
    const opened = () => openId.value === id || (submission.session !== undefined && creating === id)
    try {
      const { turn, page: created } = await send(command, signal, onText)
      if (signal.aborted || !opened()) return 'restored'
      if (prompt.attachment) previews.set(turn.index, prompt.attachment.preview)
      if (created) {
        // The first question created the chat.
        creating = undefined
        openId.value = id
        adopt(created)
        chats.value = [created.session, ...(chats.value ?? []).filter(chat => chat.id !== id)]
        options.onOpen?.(id)
      } else if (!turns.value.some(entry => entry.index === turn.index)) turns.value.push(turn)
      moment.value = undefined
      return 'reply'
    } catch (error) {
      if (signal.aborted || !opened()) return 'restored'
      if (!(error instanceof HostedRequestError) || error.status !== 409 || error.code === 'session_limit') throw error
      if (error.code === 'learning_sources_changed') moment.value = undefined
      if (openId.value) await fetchPage(signal, id)
      return { action: 'edit', message: 'personalConversationChanged' }
    }
  }

  return {
    ...conversation, composer, panel, chats, cursor, openId, current, page, turns, before, moment, previews, contextAvailable,
    loadChats, loadMoreChats, open, readEarlier, startNew, remove, ask,
  }
}

export type StudyChat = ReturnType<typeof useStudyChat>
