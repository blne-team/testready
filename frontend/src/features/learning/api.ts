import type { BoardContent, BoardItemsPage, KeptProposal, LearningBoard, LearningBoardSummary, LearningMistake, LearningOverview, LessonViewRead } from '@testready/shared'
import { newId } from '@testready/shared'
import { apiUrl, hostedRequest, putStoredFile, withQuery } from '@/app/http'
import { readWhole } from '@/app/paging'
import type { BoardConnection } from './board/useLearnerBoard'

const learningPath = (id: string) => `/learning/learnings/${encodeURIComponent(id)}`
const boardPath = (learningId: string, id: string) => `${learningPath(learningId)}/boards/${encodeURIComponent(id)}`

/** The draft page the site's own browser draws for an agent, and its files, as the ticket it carries admits. */
export const lessonView = {
  read: (signal: AbortSignal) => hostedRequest<LessonViewRead>('/lesson-view', signal),
  media: (media: string) => apiUrl(`/lesson-view/media/${encodeURIComponent(media)}`),
}

/** A page of a board's items after the item `cursor` names, or its first page. */
const boardItems = (learningId: string, id: string, cursor: string | null, signal: AbortSignal) =>
  hostedRequest<{ content: BoardItemsPage }>(withQuery(`${boardPath(learningId, id)}/items`, { cursor }), signal).then(({ content }) => content)

/**
 * A board read whole from its first page: the pages after it at the same revision, read again from the first page when the
 * board changed between pages.
 */
async function wholeBoard(learningId: string, id: string, first: BoardItemsPage, signal: AbortSignal): Promise<BoardItemsPage> {
  const { first: start, rows: items } = await readWhole((cursor, abort) => boardItems(learningId, id, cursor, abort),
    page => ({ revision: page.revision, rows: page.items }), signal, first)
  return { revision: start.revision, items, nextCursor: null }
}

export const learning = {
  overview: (id: string, signal: AbortSignal) => hostedRequest<{ learning: LearningOverview }>(learningPath(id), signal),
  /** Creates a board of the learner's own with its title, or their board on a lecture; a lecture's board they have answers it. */
  createBoard: (id: string, board: string, place: { title: string } | { lectureId: string }, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(boardPath(id, board), signal, 'PUT', place),
  /**
   * Makes a Mistake board from the learner's open mistakes in the learning, as they are now, titled `title`; its notes name
   * where each mistake is from with the label of its source in `sources`.
   */
  mistakeBoard: (learningId: string, boardId: string, title: string, sources: Record<LearningMistake['source'], string>, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(`${boardPath(learningId, boardId)}/mistakes`, signal, 'PUT', { title, sources }),
  /** The board's details and its items, read whole. */
  board: async (learningId: string, id: string, signal: AbortSignal) => {
    const { details, content } = await hostedRequest<{ details: LearningBoard; content: BoardItemsPage }>(boardPath(learningId, id), signal)
    return { details, content: await wholeBoard(learningId, id, content, signal) }
  },
  saveBoard: (learningId: string, id: string, { title, goal, detailsRevision }: LearningBoardSummary, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(boardPath(learningId, id), signal, 'PATCH', { title, goal, detailsRevision }),
  removeBoard: (learningId: string, id: string, signal: AbortSignal) => hostedRequest<void>(boardPath(learningId, id), signal, 'DELETE'),
}

/**
 * A learner's board in a learning, one of their own (`id`) or theirs on a lecture (`lectureId`, with the board the lecture
 * page named): its items, images and the tutor's proposals, on the board routes. A lecture's board the learner does not
 * have yet is created on their first change, through the board create call naming the lecture, which answers the board
 * they have if another tab made it first; until then the board is empty. Reading it again after another tab saved it
 * finds it the same way.
 */
export function boardConnection(learningId: string, board: { id: string; content: BoardContent } | { lectureId: string; board: { id: string; content: BoardContent } | null }) {
  const empty: BoardContent = { revision: 0, items: [] }
  let id = 'id' in board ? board.id : board.board?.id
  let creating: Promise<string> | undefined
  const itemsPath = (boardId: string) => `${boardPath(learningId, boardId)}/items`
  const proposalPath = (boardId: string, proposal: string) => `${boardPath(learningId, boardId)}/proposals/${encodeURIComponent(proposal)}`
  /** The board's id, creating the lecture's board when the learner has none yet. */
  function boardId(signal: AbortSignal) {
    if (id) return Promise.resolve(id)
    const { lectureId } = board as { lectureId: string }
    creating ??= learning.createBoard(learningId, newId(), { lectureId }, signal)
      .then(created => (id = created.board.id))
      .finally(() => { creating = undefined })
    return creating
  }
  async function load(signal: AbortSignal) {
    const current = await boardId(signal)
    return wholeBoard(learningId, current, await boardItems(learningId, current, null, signal), signal)
  }
  return {
    initial: 'content' in board ? board.content : board.board?.content ?? empty,
    load,
    save: async (revision, { put, remove }, leaving, signal) => hostedRequest<{ revision: number }>(itemsPath(await boardId(signal)), signal, 'PUT', {
      revision,
      // Evidence is the Worker's to write: a save keeps each item's evidence as stored.
      put: put.map(({ evidence: _evidence, ...item }) => item),
      remove,
    }, { keepalive: leaving }),
    keepProposal: async (proposal, revision, signal) => hostedRequest<KeptProposal>(
      proposalPath(await boardId(signal), proposal), signal, 'PUT', { revision }),
    discardProposal: async (proposal, signal) =>
      hostedRequest<void>(proposalPath(await boardId(signal), proposal), signal, 'DELETE'),
    // An image is only ever on a board that exists.
    imageUrl: image => apiUrl(`${boardPath(learningId, id!)}/images/${encodeURIComponent(image)}`),
    uploadImage: async (image, blob, signal) =>
      putStoredFile<void>(`${boardPath(learningId, await boardId(signal))}/images/${encodeURIComponent(image)}`, blob, signal),
  } satisfies BoardConnection
}
