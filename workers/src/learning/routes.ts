import { Hono } from 'hono'
import { z } from 'zod'
import {
  boardChangesFields, changesEachItemOnce, learningLimits, mistakeLimits, requestBodyLimits, withinPlotBudget, type BoardItemsPage, type LearningMistake,
} from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { wholeUpload } from '../platform/stored-objects'
import { BoardImages } from './board-images'
import { fileUse } from './stored-file-uses'
import { LearningBoardRepository, type BoardRef } from './boards'
import { discardProposal, keepProposal } from './board-proposals'
import { LearningMistakeRepository } from './mistakes'
import { idCursor, idField, idParam as param, notFound, optionalTrimmedField, parsed, revisionField, trimmedField } from '../platform/request'

export const learningRoutes = new Hono<App>()
const route = hostedRoute(learningRoutes)
const size = requestBodyLimit(requestBodyLimits.learning)
const itemsSize = requestBodyLimit(requestBodyLimits.board, 'board_save_too_large')

/** A learner reaches a board only through its learning, so a board of another learning is not found. */
const boardPath = '/learnings/:id/boards/:boardId'
const boardOf = (c: RequestContext): BoardRef => ({ learningId: param(c, 'id'), id: param(c, 'boardId') })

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

// The learner's open mistakes in the learning, which its Records page shows.
route('GET', '/learnings/:id/mistakes', 'learning.read', async c => {
  const mistakes = await new LearningMistakeRepository(c).list(param(c, 'id'))
  return mistakes ? c.json({ mistakes } satisfies { mistakes: LearningMistake[] }) : notFound(c)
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
