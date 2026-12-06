import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { canvasSizes, learningLimits, newId, type Question } from '@testready/shared'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { command, publishedPractice, question, signedIn, sql, type TestAccount, grant } from './helpers/fixtures'
import { learningFixture } from './helpers/learning'
import { acceptedShortAnswer } from './helpers/model-provider'


beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

/** Starts an attempt at `set`, from the checkpoint of `lectureId` when given. */
function start(account: TestAccount, set: { slug: string; version: number }, lectureId?: string) {
  const path = `${api}/practice/attempts/${newId()}`
  return { path, id: path.split('/').at(-1)!, response: call(path, { cookie: account.cookie, method: 'PUT', body: { ...set, ...(lectureId && { lectureId }) } }) }
}

/** Answers every question in order with `selections`, moving on after each, and finishes when `finish` is set. */
async function answerAll(account: TestAccount, path: string, questions: Question[], selections: string[], finish = true) {
  let revision = 0
  for (const [position, option] of selections.entries()) {
    revision = (await json(await command(account.cookie, path, revision, { type: 'answer', questionId: questions[position]!.id, option }))).attempt.revision
    if (position < selections.length - 1) revision = (await json(await command(account.cookie, path, revision, { type: 'move', position: position + 1 }))).attempt.revision
  }
  return finish ? (await json(await command(account.cookie, path, revision, { type: 'finish' }))).attempt : null
}

describe('lecture checkpoints', () => {
  async function checkpointFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    await grant(fixture.reader.id, 'practice.view', 'practice.submit', 'learning.boards')
    await grant(fixture.peer.id, 'practice.view', 'practice.submit', 'learning.boards')
    return { ...fixture, set: { slug: fixture.practice.resource, version: 1 } }
  }

  it('start an attempt from a lecture that links back to it and appears in the learning\'s records', async () => {
    const { staff, reader, set, lectureId, learningId, learningPath, author, lectureInput, moduleId, practice } = await checkpointFixture()
    const started = start(reader, set, lectureId)
    const { attempt } = await json(await started.response)
    expect(attempt.lecture).toEqual({ id: lectureId, learningId, title: 'Study and practise' })
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: reader.cookie }))).attempts
    expect(history).toEqual([expect.objectContaining({ id: started.id, lecture: { id: lectureId, learningId, title: 'Study and practise' } })])
    const plain = start(reader, set)
    expect((await json(await plain.response)).attempt.lecture).toBeNull()

    // The origin must be a published lecture the learner can read whose checkpoint uses that set.
    const other = await publishedPractice(staff.cookie, [question()], { title: 'Other collection' })
    const draftLecture = newId()
    await json(await author(`/lectures/${draftLecture}`, 'PUT', { ...lectureInput, moduleId }))
    for (const [body, lecture] of [[{ slug: other.resource, version: 1 }, lectureId], [set, draftLecture], [set, newId()]] as const) {
      expect(await json(await start(reader, body, lecture).response, 404)).toEqual({ error: 'attempt_not_found' })
    }

    // A checkpoint attempt asks only the lecture's checkpoint questions; an attempt from the catalog asks the whole set.
    expect(attempt.questionCount).toBe(1)
    expect(attempt.currentQuestion.question.id).toBe(practice.questions[0]!.id)
    expect((await json(await call(plain.path, { cookie: reader.cookie }))).attempt.questionCount).toBe(practice.questions.length)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.attempts)
      .toEqual([{ id: started.id, lectureId, status: 'in_progress', answered: 0, correct: 0, questionCount: 1, updatedAt: expect.any(Number), mistakeBoardId: null }])
    // The lecture link and the records follow the lecture: withdrawn, it is no longer offered.
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 2 }), 200)
    expect((await json(await call(started.path, { cookie: reader.cookie }))).attempt.lecture).toBeNull()
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.attempts).toHaveLength(1)
    expect(await env.DB.prepare('SELECT lecture_id FROM practice_attempts WHERE id = ?').bind(started.id).first('lecture_id')).toBe(lectureId)
  })

  it('list the learner\'s most recent checkpoint attempts in the learning\'s overview, up to the limit', async () => {
    const { reader, set, lectureId, learningPath } = await checkpointFixture()
    const started = start(reader, set, lectureId)
    await json(await started.response)
    // Earlier finished attempts at the same checkpoint, more than the overview lists.
    await sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3)
      INSERT INTO practice_attempts (user_id, id, collection_id, release_id, mode, status, position, revision, updated_at, checkpoint, lecture_id)
      SELECT a.user_id, a.id || '-' || n.i, a.collection_id, a.release_id, a.mode, 'completed', 0, 0, a.updated_at - n.i, 1, a.lecture_id
      FROM practice_attempts a, n WHERE a.user_id = ?1 AND a.id = ?2`, reader.id, started.id, learningLimits.checkpointAttempts)
    const { attempts } = (await json(await call(learningPath, { cookie: reader.cookie }))).learning
    expect(attempts).toHaveLength(learningLimits.checkpointAttempts)
    expect(attempts[0]).toMatchObject({ id: started.id, status: 'in_progress', answered: 0, correct: 0, questionCount: 1 })
    expect(attempts.at(-1)).toMatchObject({ id: `${started.id}-${learningLimits.checkpointAttempts - 1}`, status: 'completed' })
  })

  it('ask only the lecture\'s checkpoint questions, pinned when the attempt starts', async () => {
    const { reader, set, lectureId, practice, author, lectureDetails } = await checkpointFixture()
    const [first, second, , , last] = practice.questions
    await expectStatus(author(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 2, practice: { ...set, questionIds: [last!.id, first!.id] } }), 200)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 3 }), 200)
    const started = start(reader, set, lectureId)
    const { attempt } = await json(await started.response)
    // Asked in set order, whatever order the checkpoint lists them in.
    expect(attempt).toMatchObject({ position: 0, questionCount: 2, currentQuestion: { position: 0, question: { id: first!.id } } })
    // A replayed start pins nothing more.
    expect((await json(await call(started.path, { cookie: reader.cookie, method: 'PUT', body: { ...set, lectureId } }))).attempt.questionCount).toBe(2)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM attempt_questions WHERE attempt_id = ?').bind(started.id).first('count')).toBe(2)

    // The checkpoint changes after the start; the attempt keeps the questions it began with.
    await expectStatus(author(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 3, practice: { ...set, questionIds: [second!.id] } }), 200)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 4 }), 200)
    // A question outside the attempt is refused, and so is moving past its last question.
    expect((await command(reader.cookie, started.path, 0, { type: 'answer', questionId: second!.id, option: 'A' })).status).toBe(422)
    let revision = (await json(await command(reader.cookie, started.path, 0, { type: 'answer', questionId: first!.id, option: 'A' }))).attempt.revision
    revision = (await json(await command(reader.cookie, started.path, revision, { type: 'move', position: 1 }))).attempt.revision
    const atLast = (await json(await call(started.path, { cookie: reader.cookie }))).attempt
    expect(atLast.currentQuestion).toMatchObject({ position: 1, question: { id: last!.id } })
    expect((await command(reader.cookie, started.path, revision, { type: 'finish' })).status).toBe(422)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 4 }), 200)
    await expectStatus(author(`/lectures/${lectureId}`, 'DELETE'), 204)
    expect((await json(await call(started.path, { cookie: reader.cookie }))).attempt).toMatchObject({ checkpoint: true, lecture: null })
    expect((await command(reader.cookie, started.path, revision, { type: 'finish' })).status).toBe(422)
    revision = (await json(await command(reader.cookie, started.path, revision, { type: 'answer', questionId: last!.id, option: 'Not sure' }))).attempt.revision
    expect((await command(reader.cookie, started.path, revision, { type: 'move', position: 2 })).status).toBe(422)
    const finished = (await json(await command(reader.cookie, started.path, revision, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', answered: 2, correct: 1, missedPositions: [1], questionCount: 2 })
    const reviewed = (await json(await call(started.path, { cookie: reader.cookie }))).attempt
    expect(reviewed.reviewQuestions.map((entry: { position: number; question: { id: string } }) => [entry.position, entry.question.id]))
      .toEqual([[0, first!.id], [1, last!.id]])
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: reader.cookie }))).attempts
    expect(history.find((entry: { id: string }) => entry.id === started.id)).toMatchObject({ answered: 2, correct: 1, questionCount: 2 })
    const exported = (await json(await call(`${api}/practice/export`, { cookie: reader.cookie }))).attempts
    expect(exported.find((entry: { id: string }) => entry.id === started.id)).toMatchObject({ questionCount: 2 })
  })

  it('keep the release the lecture was published with when its practice set gets a newer one', async () => {
    const { staff, reader, set, practice, lecturePath } = await checkpointFixture()
    const [first, ...rest] = practice.questions
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}`, 'PUT',
      { collectionId: practice.collection, title: 'Practice set', revision: 0, questions: [{ ...first!, stem: 'Revised question' }, ...rest] }), 200)
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}/publish`, 'POST', { revision: 1 }), 200)
    // The lecture still offers its checkpoint at the release it was written against, and an attempt from it starts there.
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.practice).toEqual({ ...set, title: 'Practice set' })
    const { attempt } = await json(await start(reader, set, (await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.id).response)
    expect(attempt).toMatchObject({ set: { version: 1 }, currentQuestion: { question: { stem: first!.stem } } })
  })

  it('show a question\'s Markdown analysis on a Mistake board as the plain text it reads as', async () => {
    const { plainText } = await import('../src/learning/plain-text')
    expect(plainText('P = I² × R, so doubling the current makes the power **four times** larger.\n\n- Halve *it*\n- Use `V = I × R`\n\n1. First'))
      .toBe('P = I² × R, so doubling the current makes the power four times larger.\n- Halve it\n- Use V = I × R\n1. First')
  })

  it('turn the misses of a completed checkpoint attempt into a Mistake board to work through', async () => {
    const { reader, peer, set, lectureId, learningId, learningPath, practice, author, lectureDetails } = await checkpointFixture()
    // A checkpoint of the set's first and last questions, asked in set order.
    const [single, , , , short] = practice.questions
    const checkpoint = [single!, short!]
    await expectStatus(author(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 2,
      practice: { ...set, questionIds: [short!.id, single!.id] } }), 200)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 3 }), 200)
    const { path, id: attemptId, response } = start(reader, set, lectureId)
    await json(await response)
    const boardId = newId()
    const mistakes = (account: TestAccount, attempt = attemptId, board = boardId) =>
      call(`${learningPath}/boards/${board}/mistakes/${attempt}`, { cookie: account.cookie, method: 'PUT', body: { title: 'My mistakes' } })

    await answerAll(reader, path, checkpoint, ['B', 'Not sure'], false)
    expect((await mistakes(reader)).status).toBe(404)
    const finished = (await json(await command(reader.cookie, path, 3, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', missedPositions: [0, 1] })
    expect(finished.questionCount).toBe(2)
    // Finishing the checkpoint completes its lecture, whatever the score.
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.lectures)
      .toEqual([expect.objectContaining({ id: lectureId, completed: true })])

    const created = (await json(await mistakes(reader))).board
    expect(created).toEqual({ id: boardId, title: 'My mistakes', goal: '', detailsRevision: 0 })
    expect((await json(await mistakes(reader))).board).toEqual(created)
    // An attempt has one Mistake board: asking again under another board id opens the same board, and the overview says so.
    expect((await json(await mistakes(reader, attemptId, newId()))).board).toEqual(created)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.attempts)
      .toEqual([expect.objectContaining({ id: attemptId, mistakeBoardId: boardId })])
    const { details, canvas } = await json(await call(`${learningPath}/boards/${boardId}`, { cookie: reader.cookie }))
    expect(details).toMatchObject({ learningId, learningTitle: 'Foundations' })
    // Answers name each option with its text, and the analysis reads as plain text.
    const option = (letter: string) => `${letter}. ${single!.options[letter.charCodeAt(0) - 65]}`
    expect(canvas.items.map((item: { kind: string; color: string; text: string }) => [item.kind, item.color, item.text])).toEqual([
      ['text', 'ink', 'My mistakes'],
      ['rectangle', 'ink', [single!.stem, ...single!.options.map((text, index) => `${String.fromCharCode(65 + index)}. ${text}`)].join('\n')],
      ['note', 'amber', option('B')],
      ['note', 'mint', [option(single!.answer), single!.analysis].filter(Boolean).join('\n\n')],
      ['rectangle', 'ink', short!.stem],
      ['note', 'amber', 'Not sure'],
      ['note', 'mint', [short!.answer, short!.analysis].filter(Boolean).join('\n\n')],
    ])
    expect(canvas.items[1]).toMatchObject(canvasSizes.card)
    // Each miss is one row, below the one before.
    expect(new Set(canvas.items.slice(1, 4).map((item: { y: number }) => item.y)).size).toBe(1)
    expect(canvas.items[4].y).toBeGreaterThan(canvas.items[1].y)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.boards.map((board: { id: string }) => board.id)).toEqual([boardId])

    // Only the learner's own completed attempt from this learning makes one, and only when it has misses.
    expect((await mistakes(peer, attemptId, newId())).status).toBe(404)
    expect((await call(`${api}/learning/learnings/${newId()}/boards/${newId()}/mistakes/${attemptId}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'x' } })).status).toBe(404)
    const perfect = start(reader, set, lectureId)
    await json(await perfect.response)
    await answerAll(reader, perfect.path, checkpoint, ['A', acceptedShortAnswer])
    expect((await mistakes(reader, perfect.id, newId())).status).toBe(404)
    const noLecture = start(reader, set)
    await json(await noLecture.response)
    await answerAll(reader, noLecture.path, practice.questions, ['B', 'CA', 'B', 'ＯＨＭ。', 'Not sure'])
    expect((await mistakes(reader, noLecture.id, newId())).status).toBe(404)
    expect((await call(`${learningPath}/boards/${newId()}/mistakes/${attemptId}`, { cookie: (await signedIn('no-boards', { permissions: ['learning.view'] })).cookie, method: 'PUT', body: { title: 'x' } })).status).toBe(403)
  })
})
