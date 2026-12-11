import { Hono } from 'hono'
import { z } from 'zod'
import { QuestionType, canLearn, learningLimits, newId, practiceAnswerLimit, requestBodyLimits, type LearningCanvas, type LearningHome, type QuizResult } from '@testready/shared'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { gradeQuestion, judgeShortAnswer } from '../catalog/grading'
import { learnerMaterialBody } from '../catalog/material-input'
import { learnerModelErrorStatus } from '../ai/learner-model'
import { contentLanguage } from '../platform/site-languages'
import { sessionDigest } from '../platform/identity'
import { studyPassagePage } from '../tutor/passage-page'
import { speechLimit, transcribeTutorQuestion } from '../tutor/speech'
import { BoardImages, boardImageUpload, uploadBoardImage } from './board-images'
import { boardKinds, type BoardKind, type BoardRef } from './board-kinds'
import { LearningBoardRepository } from './boards'
import { CanvasTutorRepository, changeCanvasTutorOutput, removeCanvasTutorItems } from './canvas-tutor'
import { exportLearning, readExportCursor } from './export'
import { playRecording } from './lecture-recording'
import { serveMaterialDocument } from '../catalog/material-documents'
import { LearnerMaterialRepository } from './learner-materials'
import { LearningRepository } from './repository'
import { recentLearningSessions } from './session-repository'
import { idParam as param, notFound, numberParam, optionalTrimmedField, parsed, revisionField, trimmedField } from '../platform/request'

export const learningRoutes = new Hono<App>()
const route = hostedRoute(learningRoutes)
const size = requestBodyLimit(requestBodyLimits.learning)
const canvasSize = requestBodyLimit(requestBodyLimits.canvas)

/**
 * A learner reaches a lecture or board only through its learning: `/learnings/:id/lectures/:lectureId` and
 * `/learnings/:id/boards/:boardId`, so a lecture or board of another learning is not found.
 */
const lecturePath = '/learnings/:id/lectures/:lectureId'
const boardPath = '/learnings/:id/boards/:boardId'
const boardOf = (c: RequestContext, kind: BoardKind): BoardRef =>
  ({ kind, learningId: param(c, 'id'), id: param(c, kind === 'lecture' ? 'lectureId' : 'boardId') })
const lectureOf = (c: RequestContext) => boardOf(c, 'lecture')

const progressBody = z.strictObject({ revision: revisionField, completed: z.boolean() })
const quizBody = z.strictObject({ selected: trimmedField(practiceAnswerLimit) })
const newBoardBody = z.strictObject({ title: trimmedField(learningLimits.title) })
const boardDetailsBody = z.strictObject({
  title: trimmedField(learningLimits.title), goal: optionalTrimmedField(learningLimits.goal), detailsRevision: revisionField,
})

// The MCP tools list learnings here, so agents may read it. Agents never read the account's study chats, so an agent's
// session gets the learnings without the recent chats.
route('GET', '/', 'learning.read', { agent: 'learning:read' }, async c => {
  const agent = c.get('actor').agentAccess !== null
  const [home, recentSessions] = await Promise.all([new LearningRepository(c).home(), agent ? [] : recentLearningSessions(c)])
  return c.json({ ...home, recentSessions } satisfies LearningHome)
})

route('GET', '/export', 'session', async c => {
  const page = await exportLearning(c, readExportCursor(c.req.query('cursor')))
  // An empty page is either an account with nothing to export or a session that ended; the export's SQL does not say which.
  if (!page.records.length) {
    const access = await reauthorize(c, 'session')
    if (access.response) return access.response
  }
  return c.json(page)
})

route('GET', '/learnings/:id', 'learning.read', async c => {
  const learning = await new LearningRepository(c).overview(param(c, 'id'))
  return learning ? c.json({ learning }) : notFound(c)
})

// The lecture with the learner's layer over its canvas, so opening a lecture takes one request.
route('GET', lecturePath, 'learning.read', async c => {
  const board = lectureOf(c)
  const page = await new LearningRepository(c).lecture(board.learningId, board.id)
  return page ? c.json({ lecture: page.lecture, canvas: await new CanvasTutorRepository(c, board).project(page.canvas) }) : notFound(c)
})

route('GET', `${lecturePath}/media/:media`, 'learning.read', async c => {
  const { learningId, id } = lectureOf(c)
  const media = param(c, 'media')
  const revision = numberParam(c.req.query('revision'), 0)
  return await new LearningRepository(c).canPlayMedia(learningId, id, media, revision) ? playRecording(c, id, media) : notFound(c)
})

// The document a slides player shows: a published material revision's original document, for learners who can read it.
route('GET', '/documents/:material/:revision', 'learning.read', async c => {
  const material = param(c, 'material')
  const document = await new LearningRepository(c).document(material, numberParam(c.req.param('revision'), 0))
  return document ? serveMaterialDocument(c, material, document) : notFound(c)
})

route('PUT', `${lecturePath}/progress`, 'learning.read', size, async c => {
  const { learningId, id } = lectureOf(c)
  const { revision, completed } = await parsed(c, progressBody)
  const learning = new LearningRepository(c)
  if (await learning.progress(learningId, id, revision, completed)) return c.body(null, 204)
  const access = await reauthorize(c, 'learning.read')
  if (access.response) return access.response
  return await learning.lecture(learningId, id) ? c.json({ error: 'lecture_changed' }, 409) : notFound(c)
})

/**
 * Answers a quiz slide in the lecture deck. The Worker grades an objective answer against the key, and a short answer with
 * the learner's assigned model when they may use the Learning tutor; it records the latest answer and returns the
 * reference answer and analysis with the result.
 */
route('PUT', `${lecturePath}/quizzes/:slideId`, 'learning.read', size, async c => {
  const { learningId, id } = lectureOf(c)
  const slideId = param(c, 'slideId')
  const { selected } = await parsed(c, quizBody)
  const learning = new LearningRepository(c)
  const quiz = await learning.quiz(learningId, id, slideId)
  if (!quiz) return notFound(c)
  // A short answer is graded by the model, which needs the Learning tutor grant, also when the answer is recorded.
  const operation = quiz.type === QuestionType.ShortAnswer ? 'ai.learning_explain' : 'learning.read'
  if (!canLearn(c.get('actor'), operation)) return c.json({ error: 'not_allowed' }, 403)
  const graded = await gradeQuestion(quiz, selected, quiz, async input =>
    judgeShortAnswer(c.env, c.get('actor').id, (await contentLanguage(c.env.DB)).name, input))
  if (!graded) return badRequest()
  if (typeof graded === 'string') return c.json({ error: graded }, learnerModelErrorStatus[graded])
  if (!await learning.answerQuiz(learningId, id, slideId, quiz, { selected, ...graded }, operation)) {
    const access = await reauthorize(c, operation)
    return access.response ?? c.json({ error: 'lecture_changed' }, 409)
  }
  return c.json({ result: { selected, ...graded, answer: quiz.answer, analysis: quiz.analysis } satisfies QuizResult })
})


/**
 * The board API every kind of board shares: reading and saving the learner's items, images, the tutor's kept output, and
 * voice questions. A lecture board is the learner's layer over the lecture; a learner board is wholly theirs.
 */
for (const kind of ['lecture', 'board'] as const) {
  const prefix = kind === 'lecture' ? lecturePath : boardPath
  const rules = boardKinds[kind]
  const project = (c: RequestContext, board: BoardRef, canvas: LearningCanvas) => new CanvasTutorRepository(c, board).project(canvas)

  route('GET', `${prefix}/canvas`, rules.operation, async c => {
    const board = boardOf(c, kind)
    const canvas = await rules.read(c, board)
    return canvas ? c.json({ canvas: await project(c, board, canvas) }) : notFound(c)
  })

  route('PUT', `${prefix}/canvas`, rules.operation, canvasSize, async c => {
    const board = boardOf(c, kind)
    const { revision, items } = await parsed(c, rules.canvasBody)
    const canvas = await rules.save(c, board, items, revision)
    if (canvas) return c.json({ canvas: await project(c, board, canvas) })
    const access = await reauthorize(c, rules.operation)
    if (access.response) return access.response
    const current = await rules.read(c, board)
    return current ? c.json({ canvas: await project(c, board, current), error: 'canvas_changed' }, 409) : notFound(c)
  })

  route('PUT', `${prefix}/canvas/images/:image`, rules.operation, boardImageUpload, c => {
    const board = boardOf(c, kind)
    return uploadBoardImage(c, new BoardImages(c, kind, board))
  })
  route('GET', `${prefix}/canvas/images/:image`, rules.operation, c => new BoardImages(c, kind, boardOf(c, kind)).serve(param(c, 'image')))
  route('DELETE', `${prefix}/canvas/tutor`, rules.operation, size, c => removeCanvasTutorItems(c, boardOf(c, kind)))
  route(['PUT', 'PATCH', 'DELETE'], `${prefix}/canvas/tutor/:output/:action`, rules.operation, size, c => changeCanvasTutorOutput(c, boardOf(c, kind)))
  // A voice question is for the tutor, which reaches the board's learning through its collection's audience alone.
  route('POST', `${prefix}/transcribe`, 'ai.learning_explain', speechLimit, c => {
    const board = boardOf(c, kind)
    return transcribeTutorQuestion(c, async () => !!await c.env.DB.prepare(`${rules.scope(true)} SELECT 1 FROM board_scope`)
      .bind(c.get('actor').id, await sessionDigest(c), board.id, board.learningId).first())
  })
}

/**
 * The board just created, the same board on a replay, or why none was made. A Mistake board for an attempt that already
 * has one (`attemptId`) is that board, whatever id the request named.
 */
async function createdBoard(c: RequestContext, learningId: string, id: string,
  create: (boards: LearningBoardRepository) => Promise<unknown>, attemptId: string | null = null) {
  const boards = new LearningBoardRepository(c)
  const created = await create(boards)
  if (created) return c.json({ board: created })
  const existing = attemptId === null ? null : await boards.mistakeBoardOf(learningId, attemptId)
  const board = await boards.board(learningId, existing ?? id)
  if (board) {
    const { learningId: _learning, learningTitle: _title, ...summary } = board.details
    return c.json({ board: summary })
  }
  return await boards.atLimit(learningId) ? c.json({ error: 'board_limit' }, 409) : notFound(c)
}

route('PUT', boardPath, 'learning.boards', size, async c => {
  const { title } = await parsed(c, newBoardBody)
  const { learningId, id } = boardOf(c, 'board')
  return createdBoard(c, learningId, id, boards => boards.create(learningId, id, title))
})

// A Mistake board: the misses of one of the learner's checkpoint attempts in the learning, laid out to work through.
route('PUT', `${boardPath}/mistakes/:attemptId`, 'learning.boards', size, async c => {
  const { title } = await parsed(c, newBoardBody)
  const { learningId, id } = boardOf(c, 'board')
  const attemptId = param(c, 'attemptId')
  return createdBoard(c, learningId, id, boards => boards.createMistakeBoard(learningId, id, attemptId, title), attemptId)
})

route('GET', boardPath, 'learning.boards', async c => {
  const ref = boardOf(c, 'board')
  const board = await new LearningBoardRepository(c).board(ref.learningId, ref.id)
  return board ? c.json({ details: board.details, canvas: await new CanvasTutorRepository(c, ref).project(board.canvas) }) : notFound(c)
})

route('PATCH', boardPath, 'learning.boards', size, async c => {
  const { learningId, id } = boardOf(c, 'board')
  const { title, goal, detailsRevision } = await parsed(c, boardDetailsBody)
  const boards = new LearningBoardRepository(c)
  const details = await boards.saveDetails(learningId, id, detailsRevision, title, goal)
  if (details) return c.json({ board: details })
  return await boards.board(learningId, id) ? c.json({ error: 'details_changed' }, 409) : notFound(c)
})

route('DELETE', boardPath, 'learning.boards', async c => {
  const { learningId, id } = boardOf(c, 'board')
  return await new LearningBoardRepository(c).remove(learningId, id) ? c.body(null, 204) : notFound(c)
})

route('PUT', '/learnings/:id/materials/:materialId', 'learning.boards', requestBodyLimit(requestBodyLimits.learnerMaterial), async c => {
  const materialId = param(c, 'materialId')
  const { title, sections } = await parsed(c, learnerMaterialBody)
  const materials = new LearnerMaterialRepository(c, param(c, 'id'))
  // A replay of the same id returns the material already added.
  await materials.add(materialId, { title, sections: sections.map(section => ({ id: newId(), ...section })) })
  const material = await materials.summary(materialId)
  if (material) return c.json({ material })
  return await materials.atLimit() ? c.json({ error: 'material_limit' }, 409) : notFound(c)
})

route('GET', '/learnings/:id/materials/:materialId', 'learning.boards', async c => {
  const material = await new LearnerMaterialRepository(c, param(c, 'id')).read(param(c, 'materialId'))
  return material ? c.json({ material }) : notFound(c)
})

route('DELETE', '/learnings/:id/materials/:materialId', 'learning.boards', async c => {
  return await new LearnerMaterialRepository(c, param(c, 'id')).remove(param(c, 'materialId')) ? c.body(null, 204) : notFound(c)
})

route('GET', '/learnings/:id/materials/:materialId/passages/:position', 'ai.learning_explain', async c => {
  const position = numberParam(c.req.param('position'), 0)
  const passage = await new LearnerMaterialRepository(c, param(c, 'id')).citedPassage(param(c, 'materialId'), position)
  return passage ? c.html(studyPassagePage(passage)) : notFound(c)
})
