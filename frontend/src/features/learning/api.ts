import type {
  LearningCollectionPage, LearningPage, LectureFeedbackInput,
  LearningBoard, LearningBoardSummary, BoardContent, BoardItemsPage, KeptProposal, LearnerLessonPages, LearningHome, ItemResponse, LecturePage,
  LectureRead, LearningMistake, LearningOverview, LessonAnswer, LessonPosition, LessonViewRead, MaterialSave, OwnMaterial,
} from '@testready/shared'
import { newId } from '@testready/shared'
import { apiUrl, hostedRequest, putStoredFile, withQuery } from '@/app/http'
import { readWhole } from '@/app/paging'
import { readLesson } from './lesson/lessonPages'
import { sectionWriter } from '@/app/materials'
import type { BoardConnection } from './board/useLearnerBoard'

const learningPath = (id: string) => `/learning/learnings/${encodeURIComponent(id)}`
const lecturePath = (learningId: string, id: string) => `${learningPath(learningId)}/lectures/${encodeURIComponent(id)}`
const boardPath = (learningId: string, id: string) => `${learningPath(learningId)}/boards/${encodeURIComponent(id)}`
const materialPath = (id: string, materialId: string) => `${learningPath(id)}/materials/${encodeURIComponent(materialId)}`

/** One access-checked URL serves a lecture's draft files (images, animations) to its authors and its published files to learners. */
export const lectureMedia = (lecture: string, media: string) =>
  apiUrl(`/learning/authoring/lectures/${encodeURIComponent(lecture)}/media/${encodeURIComponent(media)}`)

/** The draft page the site's own browser draws for an agent, and its files, as the ticket it carries admits. */
export const lessonView = {
  read: (signal: AbortSignal) => hostedRequest<LessonViewRead>('/lesson-view', signal),
  media: (media: string) => apiUrl(`/lesson-view/media/${encodeURIComponent(media)}`),
}

export const lectureNarrationPath = (lecture: string) => `/learning/authoring/lectures/${encodeURIComponent(lecture)}/narration`
export const lectureNarrationClip = (lecture: string, clip: string) =>
  apiUrl(`${lectureNarrationPath(lecture)}/${encodeURIComponent(clip)}`)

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
  /** The first page of the learnings the account can open and of the collections it may start one in. */
  home: (signal: AbortSignal) => hostedRequest<LearningHome>('/learning', signal),
  /** The page of learnings after the page whose `nextCursor` is `cursor`, or the first (null). */
  learnings: (cursor: string | null, signal: AbortSignal) => hostedRequest<LearningPage>(withQuery('/learning/learnings', { cursor }), signal),
  /**
   * The page of collections the account may start a learning in after the page whose `nextCursor` is `cursor`, or the
   * first (null).
   */
  collections: (cursor: string | null, signal: AbortSignal) => hostedRequest<LearningCollectionPage>(withQuery('/learning/collections', { cursor }), signal),
  overview: (id: string, signal: AbortSignal) => hostedRequest<{ learning: LearningOverview }>(learningPath(id), signal),
  /**
   * The lecture with its lesson and the learner's board on it read whole: the lesson's pages a page of them at a time,
   * read again from the lecture when another revision is published meanwhile (`readLesson`).
   */
  lecture: async (learningId: string, id: string, signal: AbortSignal): Promise<LecturePage> => {
    const { read: { lecture, board, step }, parts, pages, narration } = await readLesson(
      abort => hostedRequest<LectureRead>(lecturePath(learningId, id), abort),
      (cursor, abort) => hostedRequest<LearnerLessonPages>(withQuery(`${lecturePath(learningId, id)}/lesson`, { cursor }), abort), signal)
    const answers = Object.assign({}, ...parts.map(part => part.answers)) as LessonPosition['answers']
    return {
      lecture: { ...lecture, lesson: { ...lecture.lesson, pages }, narration },
      board: board && { id: board.id, content: await wholeBoard(learningId, board.id, board.content, signal) },
      position: step === null && !Object.keys(answers).length ? null : { step: step ?? 0, answers },
    }
  },
  /**
   * Saves how far the learner is in the lecture's lesson at the published revision they read; reaching its end completes
   * it. `leaving` sends it as the page goes away.
   */
  saveProgress: (learningId: string, id: string, revision: number, step: number, leaving: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`${lecturePath(learningId, id)}/progress`, signal, 'PUT', { revision, step }, { keepalive: leaving }),
  /** Has the Worker grade and record an answer to a question stop of the lesson at the published revision the learner read. */
  answer: (learningId: string, id: string, revision: number, questionId: string, response: ItemResponse, signal: AbortSignal) =>
    hostedRequest<{ answer: LessonAnswer }>(`${lecturePath(learningId, id)}/answers`, signal, 'POST', { revision, questionId, response }),
  /**
   * Sends the learner's feedback on the lecture under `feedbackId`, the draft's id, so a retry keeps it once; the site's
   * owner reads it without who sent it.
   */
  feedback: (learningId: string, id: string, feedbackId: string, input: LectureFeedbackInput, signal: AbortSignal) =>
    hostedRequest<void>(`${lecturePath(learningId, id)}/feedback`, signal, 'POST', { id: feedbackId, ...input }),
  /** Creates a board of the learner's own with its title, or their board on a lecture; a lecture's board they have answers it. */
  createBoard: (id: string, board: string, place: { title: string } | { lectureId: string }, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(boardPath(id, board), signal, 'PUT', place),
  /** The learner's open mistakes in the learning, in syllabus order. */
  mistakes: (learningId: string, signal: AbortSignal) => hostedRequest<{ mistakes: LearningMistake[] }>(`${learningPath(learningId)}/mistakes`, signal),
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
  /** Where the originals of the learner's own materials in a learning are uploaded (`importOriginal`). */
  materialFiles: (id: string) => `${learningPath(id)}/material-files`,
  /**
   * Begins adding one of the learner's own materials with its title and original (the key it was stored under, or none):
   * the writer of its sections, whose `finish` adds it and answers it as the learning lists it.
   */
  beginMaterial: async (id: string, materialId: string, details: { title: string; file: string | null }, signal: AbortSignal) =>
    sectionWriter<{ material: OwnMaterial }>(materialPath(id, materialId),
      await hostedRequest<MaterialSave>(materialPath(id, materialId), signal, 'PUT', details), signal),
  removeMaterial: (id: string, materialId: string, signal: AbortSignal) => hostedRequest<void>(materialPath(id, materialId), signal, 'DELETE'),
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
