import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import type { BoardProposal, DocumentPageRef, TutorBoardState } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { useConversation } from '@/tutor/useConversation'

/** The lecture or board conversations are about; without one, they are about the whole learning. */
type ConversationPlace = { lectureId: string } | { boardId: string }

export interface LearningConversationOptions {
  learningId: string
  place?: ConversationPlace
  /** The page's address with the open conversation, or with none. */
  link: (conversationId?: string) => RouteLocationRaw
  /** The board of the lecture or board the conversation is about, whose state goes with each question. */
  board?: () => {
    finishEditing(): void
    tutorBoard(attachImage: boolean): Promise<{ board: TutorBoardState; image?: string } | null>
    keepProposal(id: string): Promise<boolean | 'changed'>
    discardProposal(id: string): Promise<boolean>
  } | null
}

/**
 * A learner's tutor conversations about one place in a learning: a lecture, a board, or the learning as a whole. The open
 * conversation lives in the page's address (`chats/:chatId`): opening one puts it there, an address with one opens it
 * in the tutor. Opening and closing board history leaves the active conversation alone. A question about a lecture or a board carries the board as it is
 * when it is sent (`tutorBoard`: on a lecture the lesson's objects where the browser laid them out, and the selection,
 * with a picture of selected drawings), and a document page the learner asked about. The tutor's drawing is previewed on
 * the board, the learner's own or theirs on the lecture, until the learner keeps or discards it.
 */
export function useLearningConversation(options: LearningConversationOptions) {
  const route = useRoute()
  const router = useRouter()
  const session = useHostedSession()
  const tutorOpen = ref(typeof route.params.chatId === 'string')
  const newPage = ref(false)
  const inspecting = ref<number>()
  const stepFocus = ref<{ turn: number; step: number; total: number }>()
  const streamed = shallowRef<BoardProposal>()
  /** A document page the next question is about, which the learner asked about from its viewer. */
  const documentPage = shallowRef<DocumentPageRef>()

  const conversation = useConversation({
    kind: 'learning', place: () => ({ learningId: options.learningId, ...options.place }),
    onOpen: id => { if (options.board || !id || tutorOpen.value) void router.replace(options.link(id)) },
    onProposal(proposal) { streamed.value = proposal },
    onClear: clearContext,
    onResult: clearContext,
    async details(prompt, signal) {
      const board = options.board?.()
      const acceptsImages = !!session.account?.tutorModel?.acceptsImages && !prompt.attachment
      const state = board ? await board.tutorBoard(acceptsImages && !stepFocus.value) : undefined
      if (signal.aborted) return null
      if (state === null) {
        conversation.message.value = 'boardSaveBeforeAsk'
        return null
      }
      const focus = stepFocus.value
      if (state && focus) {
        state.board.selection = []
        state.board.taughtTurn = focus.turn
        state.board.taughtStep = focus.step
      }
      return { board: state?.board, image: state?.image, documentPage: documentPage.value }
    },
  })

  function clearContext() {
    streamed.value = undefined
    inspecting.value = undefined
    documentPage.value = undefined
    newPage.value = false
    stepFocus.value = undefined
  }

  watch(() => route.params.chatId, (id, previous) => {
    if (typeof id !== 'string') {
      if (previous && conversation.openId.value && conversation.startNew()) tutorOpen.value = false
      return
    }
    if (id !== conversation.openId.value) {
      tutorOpen.value = true
      conversation.open(id)
    }
  }, { immediate: true })
  watch(tutorOpen, open => {
    if (options.board) return
    const shown = open ? conversation.openId.value : undefined
    if (route.params.chatId !== shown) void router.replace(options.link(shown))
  })

  // Inspect one turn on the editable board. Closing the transcript alone returns to the learner's work.
  const inspected = computed(() => tutorOpen.value || inspecting.value === undefined ? undefined
    : conversation.turns.value.find(turn => turn.index === inspecting.value)?.reply)

  /** The newly mounted transcript resumes the inspected turn unless a new question has taken focus. */
  function resumeTurn() {
    const index = inspecting.value
    inspecting.value = undefined
    return conversation.pending.value ? undefined : index
  }

  function inspect(turn: number) {
    inspecting.value = turn
    tutorOpen.value = false
  }

  function dismissProposal(id: string, kept = false) {
    const turn = conversation.turns.value.find(entry => entry.reply?.proposalId === id)
    const reply = turn?.reply
    if (!reply?.proposal) return
    if (kept) reply.drawing = reply.proposal
    else if (stepFocus.value?.turn === turn?.index) stepFocus.value = undefined
    delete reply.proposal
  }

  /** Pin the historical step at the moment the learner asks, even if playback moves on. */
  function askAboutStep(turn: number, step: number, total: number) {
    documentPage.value = undefined
    stepFocus.value = { turn, step, total }
    conversation.focus()
  }

  function askAboutSelection() {
    stepFocus.value = undefined
    options.board?.()?.finishEditing()
    documentPage.value = undefined
    tutorOpen.value = false
    conversation.focus()
  }

  function askAboutPage(page: DocumentPageRef) {
    stepFocus.value = undefined
    documentPage.value = page
    tutorOpen.value = false
    conversation.focus()
  }

  /** Keeps a tutor proposal on the board. */
  async function saveToBoard(proposal: string) {
    const result = await options.board?.()?.keepProposal(proposal)
    if (result) dismissProposal(proposal, result === true)
    return result === true
  }

  async function discardDrawing(proposal: string) {
    const discarded = !!await options.board?.()?.discardProposal(proposal)
    if (discarded) dismissProposal(proposal)
    return discarded
  }

  return { conversation, tutorOpen, newPage, stepFocus, askAboutStep, inspect, inspected, resumeTurn, streamed, documentPage, askAboutSelection, askAboutPage, saveToBoard, discardDrawing }
}

export type LearningConversation = ReturnType<typeof useLearningConversation>
