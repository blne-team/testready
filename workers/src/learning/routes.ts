import { Hono } from 'hono'
import { z } from 'zod'
import {
  answerBodyBytes, boardChangesFields, lectureFeedbackKinds, lectureFeedbackLimits, changesEachItemOnce, itemResponse, learningLimits, lessonId, materialBatchBodyBytes, materialSectionBatch, mistakeLimits, ownMaterialInput, requestBodyLimits, type LearningCollectionPage, type LearningHome, type LearningPage,
  withinPlotBudget, type BoardItemsPage, type LearnerLessonPages, type LearningMistake, type LectureRead, type LessonAnswer,
} from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { materialFileRoutes } from '../catalog/material-files'
import { Materials } from '../catalog/materials'
import { judgeRefusalStatus, writtenAnswerJudge } from '../catalog/grading'
import { wholeUpload } from '../platform/stored-objects'
import { BoardImages } from './board-images'
import { fileUse } from './stored-file-uses'
import { textUse } from './text-use'
import { LearningBoardRepository, type BoardRef } from './boards'
import { discardProposal, keepProposal } from './board-proposals'
import { LectureFeedbackStore } from './feedback'
import { LearningMistakeRepository } from './mistakes'
import { collectionCursor, learningCursor, LearningRepository } from './repository'
import { idCursor, idField, idParam as param, notFound, optionalTrimmedField, parsed, positionCursor, revisionField, trimmedField } from '../platform/request'

export const learningRoutes = new Hono<App>()
const route = hostedRoute(learningRoutes)
const size = requestBodyLimit(requestBodyLimits.learning)
const itemsSize = requestBodyLimit(requestBodyLimits.board, 'board_save_too_large')

/**
 * A learner reaches a lecture or board only through its learning: `/learnings/:id/lectures/:lectureId` and
 * `/learnings/:id/boards/:boardId`, so a lecture or board of another learning is not found.
 */
const lecturePath = '/learnings/:id/lectures/:lectureId'
const boardPath = '/learnings/:id/boards/:boardId'
const lectureOf = (c: RequestContext) => ({ learningId: param(c, 'id'), id: param(c, 'lectureId') })
const boardOf = (c: RequestContext): BoardRef => ({ learningId: param(c, 'id'), id: param(c, 'boardId') })

/** `PUT …/lectures/:lectureId/progress`: how many steps of the lesson are on the learner's board, at the published revision they read. */
const progressBody = z.strictObject({ revision: revisionField, step: z.number().int().min(0) })
/** `POST …/lectures/:lectureId/answers`: an answer to a question stop of the lesson at the published revision the learner read. */
const answerBody = z.strictObject({ revision: revisionField, questionId: lessonId, response: itemResponse })
/**
 * `POST …/lectures/:lectureId/feedback`: what the learner tells the site about the lecture and where in its lesson they
 * were, with the id the browser gives the draft.
 */
const feedbackBody = z.strictObject({
  id: idField, kind: z.enum(lectureFeedbackKinds), message: trimmedField(lectureFeedbackLimits.messageChars),
  revision: revisionField, page: z.int().min(1), step: z.int().min(0),
})
/** `PUT …/boards/:boardId`: a board of the learner's own with its title, or their board on a lecture of the learning. */
const newBoardBody = z.union([z.strictObject({ title: trimmedField(learningLimits.title) }), z.strictObject({ lectureId: idField })])
/** A Mistake board's title, and the label its notes name each source of a mistake with, in the learner's language. */
const sourceLabel = trimmedField(mistakeLimits.sourceLabelChars)
const mistakeBoardBody = z.strictObject({
  title: trimmedField(learningLimits.title), sources: z.strictObject({ lesson: sourceLabel, checkpoint: sourceLabel }),
})
/** `PUT …/boards/:boardId/items`: a save of changes, once the plot expressions of the items it puts fit one save. */
const itemsBody = withinPlotBudget(body => body.put,
  z.strictObject({ revision: revisionField, ...boardChangesFields }).refine(changesEachItemOnce, { message: 'Each item is changed once' }))
const boardDetailsBody = z.strictObject({
  title: trimmedField(learningLimits.title), goal: optionalTrimmedField(learningLimits.goal), detailsRevision: revisionField,
})

// The first page of the learnings the account can open and of the collections it may start one in, then the next pages
// of each; the MCP tools list learnings here too.
route('GET', '/', 'learning.read', { agent: 'learning:read' }, async c => c.json(await new LearningRepository(c).home() satisfies LearningHome))
route('GET', '/learnings', 'learning.read', { agent: 'learning:read' }, async c =>
  c.json(await new LearningRepository(c).learningPage(learningCursor(c.req.query('cursor'))) satisfies LearningPage))
route('GET', '/collections', 'learning.read', async c =>
  c.json(await new LearningRepository(c).collectionPage(collectionCursor(c.req.query('cursor'))) satisfies LearningCollectionPage))

route('GET', '/learnings/:id', 'learning.read', async c => {
  const learning = await new LearningRepository(c).overview(param(c, 'id'))
  return learning ? c.json({ learning }) : notFound(c)
})

// The learner's open mistakes in the learning, which its Records page shows.
route('GET', '/learnings/:id/mistakes', 'learning.read', async c => {
  const mistakes = await new LearningMistakeRepository(c).list(param(c, 'id'))
  return mistakes ? c.json({ mistakes } satisfies { mistakes: LearningMistake[] }) : notFound(c)
})

// The lecture with the first page of its lesson's pages and the learner's board on it once they have one.
route('GET', lecturePath, 'learning.read', async c => {
  const { learningId, id } = lectureOf(c)
  const [lecture, board] = await Promise.all([
    new LearningRepository(c).lecture(learningId, id), new LearningBoardRepository(c).lectureBoard(learningId, id),
  ])
  return lecture ? c.json({ ...lecture, board } satisfies LectureRead) : notFound(c)
})

// The page of the lesson's pages of the published revision after the page position `cursor` names, naming the revision.
route('GET', `${lecturePath}/lesson`, 'learning.read', async c => {
  const { learningId, id } = lectureOf(c)
  const pages = await new LearningRepository(c).lessonPages(learningId, id, positionCursor(c.req.query('cursor')) ?? badRequest())
  return pages ? c.json(pages satisfies LearnerLessonPages) : notFound(c)
})

route('PUT', `${lecturePath}/progress`, 'learning.read', size, async c => {
  const { learningId, id } = lectureOf(c)
  const { revision, step } = await parsed(c, progressBody)
  const saved = await new LearningRepository(c).savePosition(learningId, id, revision, step)
  if (saved === 'saved') return c.body(null, 204)
  if (saved === 'invalid') return badRequest()
  const access = await reauthorize(c, 'learning.read')
  if (access.response) return access.response
  return saved === 'changed' ? fail(c, 'lecture_changed', 409) : notFound(c)
})

/**
 * Grades an answer to a question stop and records it, as the one request a question stop makes; answers what the lesson
 * says to it. A written answer is judged by the learner's model.
 */
route('POST', `${lecturePath}/answers`, 'learning.read', requestBodyLimit(answerBodyBytes), async c => {
  const { learningId, id } = lectureOf(c)
  const { revision, questionId, response } = await parsed(c, answerBody)
  const answer = await new LearningRepository(c).answer(learningId, id, revision, questionId, response,
    writtenAnswerJudge(c.env, c.get('actor').id))
  if (answer !== null && typeof answer === 'object') return c.json({ answer } satisfies { answer: LessonAnswer })
  if (answer === 'invalid') return badRequest()
  const access = await reauthorize(c, 'learning.read')
  if (access.response) return access.response
  if (answer === 'changed') return fail(c, 'lecture_changed', 409)
  if (answer === 'limit') return fail(c, 'answer_limit', 409)
  return answer === null ? notFound(c) : fail(c, answer, judgeRefusalStatus[answer])
})

// Feedback on a lecture of a staff learning, which the site's owner reads without who sent it.
route('POST', `${lecturePath}/feedback`, 'learning.read', size, async c => {
  const { learningId, id } = lectureOf(c)
  const { id: feedbackId, ...feedback } = await parsed(c, feedbackBody)
  const sent = await new LectureFeedbackStore(c).send(learningId, id, feedbackId, feedback)
  if (sent === 'sent') return c.body(null, 204)
  if (sent === 'invalid') return badRequest()
  const access = await reauthorize(c, 'learning.read')
  if (access.response) return access.response
  if (sent === 'changed') return fail(c, 'lecture_changed', 409)
  return sent === 'limit' ? fail(c, 'feedback_limit', 429) : notFound(c)
})

/**
 * The board API, the same for every board the learner has: reading and saving their items, images and the tutor's
 * proposals. Routes admit `learning.read`; whether the learner may use the board is the board's own rule (`boardAccess`),
 * checked in SQL.
 */
// A page of the board's items, after the item `cursor` names (`nextCursor` of the page before).
route('GET', `${boardPath}/items`, 'learning.read', async c => {
  const content = await new LearningBoardRepository(c).items(boardOf(c), idCursor(c.req.query('cursor')))
  return content ? c.json({ content } satisfies { content: BoardItemsPage }) : notFound(c)
})

/**
 * Saves the learner's changes over the revision they read, answering the board's new revision. A board saved since
 * answers `board_changed`, so the learner's change can be made again on the board as it is now; a change that would take
 * the learner past their text quota, `text_storage_limit`.
 */
route('PUT', `${boardPath}/items`, 'learning.read', itemsSize, async c => {
  const { revision, put, remove } = await parsed(c, itemsBody)
  const saved = await new LearningBoardRepository(c).saveItems(boardOf(c), revision, { put, remove })
  if (!saved) return (await reauthorize(c, 'learning.read')).response ?? notFound(c)
  if (saved === 'changed') return fail(c, 'board_changed', 409)
  return 'text' in saved ? fail(c, 'text_storage_limit', 409, saved.text) : c.json(saved)
})

route('PUT', `${boardPath}/images/:image`, 'learning.read', wholeUpload, c => new BoardImages(c, boardOf(c), fileUse).upload(param(c, 'image')))
route('GET', `${boardPath}/images/:image`, 'learning.read', c => new BoardImages(c, boardOf(c), fileUse).serve(param(c, 'image')))
route('PUT', `${boardPath}/proposals/:proposal`, 'learning.read', size, c => keepProposal(c, boardOf(c)))
route('DELETE', `${boardPath}/proposals/:proposal`, 'learning.read', c => discardProposal(c, boardOf(c)))

/**
 * The board just created, the same board on a replay, or why none was made: `empty` when there was nothing to make it
 * from. The learner's board on a lecture that they already have is that board, whatever id the request named: the board's
 * unique lecture decides between concurrent creates.
 */
async function createdBoard(c: RequestContext, learningId: string, id: string, created: boolean, lectureId: string | null, empty = false) {
  const boards = new LearningBoardRepository(c)
  const boardId = created || !lectureId ? id : await boards.lectureBoardId(learningId, lectureId) ?? id
  const board = await boards.boardDetails({ learningId, id: boardId })
  if (board) {
    const { learningId: _learning, learningTitle: _title, lectureId: _lecture, mistakes: _mistakes, ...summary } = board
    return c.json({ board: summary })
  }
  if (lectureId) return (await reauthorize(c, 'learning.read')).response ?? notFound(c)
  const access = await reauthorize(c, 'learning.boards')
  if (access.response) return access.response
  if (empty) return await boards.boardsAllowed(learningId) ? fail(c, 'no_mistakes', 409) : notFound(c)
  const full = await boards.atLimit(learningId)
  return full ? fail(c, 'board_limit', 409, full) : notFound(c)
}

route('PUT', boardPath, 'learning.read', size, async c => {
  const place = await parsed(c, newBoardBody)
  const { learningId, id } = boardOf(c)
  const created = await new LearningBoardRepository(c).create(learningId, id, place)
  return createdBoard(c, learningId, id, created, 'lectureId' in place ? place.lectureId : null)
})

/**
 * A Mistake board: the learner's open mistakes in the learning as they are now, laid out to work through. `no_mistakes`
 * when they have none, `text_storage_limit` when the board would take them past their text quota.
 */
route('PUT', `${boardPath}/mistakes`, 'learning.boards', size, async c => {
  const { title, sources } = await parsed(c, mistakeBoardBody)
  const { learningId, id } = boardOf(c)
  const created = await new LearningBoardRepository(c).createMistakeBoard(learningId, id, title, sources)
  if (created === 'page_limit') return fail(c, 'mistake_board_too_large', 413)
  if (typeof created === 'object') return fail(c, 'text_storage_limit', 409, created.text)
  return createdBoard(c, learningId, id, created === true, null, created === 'none')
})

route('GET', boardPath, 'learning.read', async c => {
  const ref = boardOf(c)
  const board = await new LearningBoardRepository(c).board(ref.learningId, ref.id)
  return board ? c.json(board) : notFound(c)
})

// Only a board of the learner's own has a title and goal to change; a lecture's board takes the lecture's.
route('PATCH', boardPath, 'learning.boards', size, async c => {
  const { learningId, id } = boardOf(c)
  const { title, goal, detailsRevision } = await parsed(c, boardDetailsBody)
  const boards = new LearningBoardRepository(c)
  const details = await boards.saveDetails(learningId, id, detailsRevision, title, goal)
  if (details) return c.json({ board: details })
  const board = await boards.boardDetails({ learningId, id })
  return board && board.lectureId === null ? fail(c, 'details_changed', 409) : notFound(c)
})

// A lecture's board goes with the lecture or the account, not on its own.
route('DELETE', boardPath, 'learning.boards', async c => {
  const { learningId, id } = boardOf(c)
  return await new LearningBoardRepository(c).remove(learningId, id) ? c.body(null, 204) : notFound(c)
})

/** The originals of the learner's own materials in a learning, stored before the material that names them is added. */
materialFileRoutes(route, '/learnings/:id/material-files', 'learning.boards', learningId => ({ learningId, files: fileUse }))

/**
 * Begins adding one of the learner's own materials to the learning with its title and original (`MaterialSave`); its
 * sections follow in batches, and the last adds it. A material added already never changes (`material_save_changed`).
 */
route('PUT', '/learnings/:id/materials/:materialId', 'learning.boards', { agent: 'learning:author' }, async c => {
  const learningId = param(c, 'id')
  const materialId = param(c, 'materialId')
  const { title, file } = await parsed(c, ownMaterialInput)
  const materials = new Materials(c)
  const save = await materials.beginOwn(learningId, materialId, title, file)
  if (save) return c.json(save)
  return await materials.ownSummary(learningId, materialId) ? fail(c, 'material_save_changed', 409) : notFound(c)
})

/**
 * A batch of an own material being added (`MaterialSectionBatch`): the sections written, and with the last the material
 * as listed. A batch whose text would take the learner past their text quota is `text_storage_limit`.
 */
route('PUT', '/learnings/:id/materials/:materialId/sections', 'learning.boards', { agent: 'learning:author' }, requestBodyLimit(materialBatchBodyBytes, 'material_batch_too_large'), async c => {
  const result = await new Materials(c).writeOwnSections(param(c, 'id'), param(c, 'materialId'), await parsed(c, materialSectionBatch), textUse)
  if (!result) return notFound(c)
  if (result === 'changed') return fail(c, 'material_save_changed', 409)
  if (result === 'duplicate') return badRequest()
  if ('text' in result) return fail(c, 'text_storage_limit', 409, result.text)
  return c.json(result)
})

route('DELETE', '/learnings/:id/materials/:materialId', 'learning.boards', async c => {
  return await new Materials(c).removeOwn(param(c, 'id'), param(c, 'materialId')) ? c.body(null, 204) : notFound(c)
})
