import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { learningLimits, newId } from '@testready/shared'
import { api, call, expectStatus, json, manage } from './helpers/api'
import {
  attemptStart, command, grant, publishedPractice, question, reviewOf, sql, type TestAccount, choose, written, practiceSetSave } from './helpers/fixtures'
import { learningFixture, prepareNarration } from './helpers/learning'
import { explainPractice } from './helpers/tutor'
import { exportedAttempts } from './helpers/export'


beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

/** Starts an attempt at `set`, from the checkpoint of `lectureId` when given. */
const start = (account: TestAccount, set: { slug: string; version: number }, lectureId?: string) =>
  attemptStart(account.cookie, { ...set, ...(lectureId && { lectureId }) })

describe('lecture checkpoints', () => {
  async function checkpointFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    await grant(fixture.reader.id, 'practice.view', 'practice.submit', 'practice.answers', 'learning.boards')
    await grant(fixture.peer.id, 'practice.view', 'practice.submit', 'learning.boards')
    return { ...fixture, set: { slug: fixture.practice.slug, version: 1 } }
  }

  it('start an attempt from a lecture that links back to it and appears in the learning\'s records', async () => {
    const { staff, reader, set, lectureId, learningId, learningPath, author, lectureInput, moduleId, practice } = await checkpointFixture()
    const started = start(reader, set, lectureId)
    const { attempt } = await json(await started.response)
    expect(attempt.lecture).toEqual({ id: lectureId, learningId, title: 'Study and practise' })
    const restarted = (body: object) => call(started.path, { cookie: reader.cookie, method: 'PUT', body })
    expect((await json(await restarted({ ...set, lectureId, mode: 'sequential' }))).attempt.id).toBe(started.id)
    expect(await json(await restarted(set), 409)).toEqual({ error: 'attempt_conflict' })
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: reader.cookie }))).attempts
    expect(history).toEqual([expect.objectContaining({ id: started.id, lecture: { id: lectureId, learningId, title: 'Study and practise' } })])
    const plain = start(reader, set)
    expect((await json(await plain.response)).attempt.lecture).toBeNull()

    // The origin must be a published lecture the learner can read whose checkpoint uses that set.
    const other = await publishedPractice(staff.cookie, [question()], { title: 'Other collection' })
    const draftLecture = newId()
    await json(await author(`/lectures/${draftLecture}`, 'PUT', { ...lectureInput, moduleId }))
    for (const [body, lecture] of [[{ slug: other.slug, version: 1 }, lectureId], [set, draftLecture], [set, newId()]] as const) {
      expect(await json(await start(reader, body, lecture).response, 404)).toEqual({ error: 'attempt_not_found' })
    }

    // A checkpoint attempt asks only the lecture's checkpoint questions; an attempt from the catalog asks the whole set.
    expect(attempt.questionCount).toBe(1)
    expect(attempt.currentQuestion.question.id).toBe(practice.questions[0]!.id)
    expect((await json(await call(plain.path, { cookie: reader.cookie }))).attempt.questionCount).toBe(practice.questions.length)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.attempts)
      .toEqual([{ id: started.id, lectureId, status: 'in_progress', answered: 0, correct: 0, questionCount: 1, updatedAt: expect.any(Number) }])
    // The lecture link and the records follow the lecture: withdrawn, it is no longer offered.
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect((await json(await call(started.path, { cookie: reader.cookie }))).attempt.lecture).toBeNull()
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.attempts).toHaveLength(1)
    expect(await env.DB.prepare('SELECT lecture_id FROM attempts WHERE id = ?').bind(started.id).first('lecture_id')).toBe(lectureId)
  })

  it('list the learner\'s most recent checkpoint attempts in the learning\'s overview, up to the limit', async () => {
    const { reader, set, lectureId, learningPath } = await checkpointFixture()
    const started = start(reader, set, lectureId)
    await json(await started.response)
    // Earlier finished attempts at the same checkpoint, more than the overview lists.
    await sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3)
      INSERT INTO attempts (user_id, id, collection_id, release_id, mode, status, position, revision, updated_at, checkpoint, lecture_id)
      SELECT a.user_id, a.id || '-' || n.i, a.collection_id, a.release_id, a.mode, 'completed', 0, 0, a.updated_at - n.i, 1, a.lecture_id
      FROM attempts a, n WHERE a.user_id = ?1 AND a.id = ?2`, reader.id, started.id, learningLimits.checkpointAttempts)
    const { attempts } = (await json(await call(learningPath, { cookie: reader.cookie }))).learning
    expect(attempts).toHaveLength(learningLimits.checkpointAttempts)
    expect(attempts[0]).toMatchObject({ id: started.id, status: 'in_progress', answered: 0, correct: 0, questionCount: 1 })
    expect(attempts.at(-1)).toMatchObject({ id: `${started.id}-${learningLimits.checkpointAttempts - 1}`, status: 'completed' })
  })

  it('ask only the lecture\'s checkpoint questions, pinned when the attempt starts', async () => {
    const { reader, set, lectureId, practice, author, lectureDetails } = await checkpointFixture()
    const [first, second, , , last] = practice.questions
    await expectStatus(author(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 1, practice: { ...set, questionIds: [last!.id, first!.id] } }), 200)
    await prepareNarration(author, lectureId)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    const started = start(reader, set, lectureId)
    const { attempt } = await json(await started.response)
    // Asked in set order, whatever order the checkpoint lists them in.
    expect(attempt).toMatchObject({ position: 0, questionCount: 2, currentQuestion: { position: 0, question: { id: first!.id } } })
    // A replayed start pins nothing more.
    expect((await json(await call(started.path, { cookie: reader.cookie, method: 'PUT', body: { ...set, lectureId } }))).attempt.questionCount).toBe(2)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM attempt_items WHERE attempt_id = ?').bind(started.id).first('count')).toBe(2)

    // The checkpoint changes after the start; the attempt keeps the questions it began with.
    await expectStatus(author(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 2, practice: { ...set, questionIds: [second!.id] } }), 200)
    await prepareNarration(author, lectureId)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 3 }), 200)
    // A question outside the attempt is refused, and so is moving past its last question.
    expect((await command(reader.cookie, started.path, 0, { type: 'answer', questionId: second!.id, response: choose('A') })).status).toBe(422)
    let revision = (await json(await command(reader.cookie, started.path, 0, { type: 'answer', questionId: first!.id, response: choose('A') }))).attempt.revision
    revision = (await json(await command(reader.cookie, started.path, revision, { type: 'move', position: 1 }))).attempt.revision
    const atLast = (await json(await call(started.path, { cookie: reader.cookie }))).attempt
    expect(atLast.currentQuestion).toMatchObject({ position: 1, question: { id: last!.id } })
    expect((await command(reader.cookie, started.path, revision, { type: 'finish' })).status).toBe(422)
    await expectStatus(author(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 3 }), 200)
    await expectStatus(author(`/lectures/${lectureId}`, 'DELETE'), 204)
    expect((await json(await call(started.path, { cookie: reader.cookie }))).attempt).toMatchObject({ checkpoint: true, lecture: null })
    expect((await command(reader.cookie, started.path, revision, { type: 'finish' })).status).toBe(422)
    revision = (await json(await command(reader.cookie, started.path, revision, { type: 'answer', questionId: last!.id, response: written('Not sure') }))).attempt.revision
    expect((await command(reader.cookie, started.path, revision, { type: 'move', position: 2 })).status).toBe(422)
    const finished = (await json(await command(reader.cookie, started.path, revision, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', answered: 2, correct: 1, questionCount: 2 })
    expect((await reviewOf(reader.cookie, started.path)).map(entry => [entry.position, entry.question.id, entry.feedback?.correct]))
      .toEqual([[0, first!.id, true], [1, last!.id, false]])
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: reader.cookie }))).attempts
    expect(history.find((entry: { id: string }) => entry.id === started.id)).toMatchObject({ answered: 2, correct: 1, questionCount: 2 })
    const exported = await exportedAttempts(reader.cookie)
    expect(exported.find(entry => entry.id === started.id)).toMatchObject({ questionCount: 2 })
  })

  it('keep the release the lecture was published with when its practice set gets a newer one', async () => {
    const { staff, reader, set, practice, lecturePath } = await checkpointFixture()
    await grant(reader.id, 'practice.explain')
    const [first, ...rest] = practice.questions
    await expectStatus(manage(staff.cookie, `/practice-sets/${practice.slug}`, 'PUT',
      practiceSetSave({ collectionId: practice.collection, title: 'Practice set', revision: 0, questions: [{ ...first!, item: { ...first!.item, prompt: 'Revised question' } }, ...rest] })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${practice.slug}/publish`, 'POST', { revision: 1 }), 200)
    // The lecture still offers its checkpoint at the release it was written against, and an attempt from it starts there.
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.practice).toEqual({ ...set, title: 'Practice set' })
    const lectureId = (await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.id
    const checkpoint = start(reader, set, lectureId)
    const { attempt } = await json(await checkpoint.response)
    expect(attempt).toMatchObject({ set: { version: 1 }, questionCount: 1, lecture: { id: lectureId }, currentQuestion: { question: { item: { prompt: first!.item.prompt } } } })
    // The checkpoint is the lecture's own release: not the newer one, and not the old one without the lecture, while other
    // attempts start at the newest.
    expect((await start(reader, { ...set, version: 2 }, lectureId).response).status).toBe(404)
    expect((await start(reader, set).response).status).toBe(404)
    const current = start(reader, { ...set, version: 2 })
    expect((await json(await current.response)).attempt.set.version).toBe(2)
    for (const [path, taughtFrom] of [[checkpoint.path, lectureId], [current.path, null]] as const) {
      await expectStatus(command(reader.cookie, path, 0, { type: 'answer', questionId: first!.id, response: choose('B') }), 200)
      const { turn } = await json(await explainPractice(reader.cookie, path, first!.id))
      const origin = await env.DB.prepare("SELECT json_extract(revisions, '$.lectureId') AS lectureId FROM tutor_turns WHERE id = ?")
        .bind(turn.id).first('lectureId')
      expect(origin).toBe(taughtFrom)
    }
  })
})
