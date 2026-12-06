import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { newId, pageLimits, practiceAnswerLimit, practiceSetLimits, type PracticeExportPage, type SavedAttempt } from '@testready/shared'
import { applyCommand } from '../src/practice/attempts'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { command, owner, publishedPractice, question, signedIn } from './helpers/fixtures'

const practising = ['practice.view', 'practice.submit']

/** A published set of `count` single-choice questions whose answer is B, and a learner who may practise it. */
async function practiceSet(count = 6) {
  const staff = await owner()
  const questions = Array.from({ length: count }, (_, index) => question(`Question ${index + 1}`))
  const { collection, resource } = await publishedPractice(staff.cookie, questions)
  const learner = await signedIn('modes-learner', { permissions: practising })
  const set = { slug: resource, version: 1 }
  const start = (body: object = {}, id = newId()) => {
    const path = `${api}/practice/attempts/${id}`
    return { path, response: call(path, { cookie: learner.cookie, method: 'PUT', body: { ...set, ...body } }) }
  }
  const listed = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets
    .find((entry: { slug: string }) => entry.slug === resource)
  /** Answers the open attempt's current question with `option` and moves on; returns the attempt. */
  async function answer(path: string, attempt: SavedAttempt, option: string, move = true) {
    let next = (await json(await command(learner.cookie, path, attempt.revision,
      { type: 'answer', questionId: attempt.currentQuestion!.question.id, option }))).attempt as SavedAttempt
    if (move && next.position < next.questionCount - 1) {
      next = (await json(await command(learner.cookie, path, next.revision, { type: 'move', position: next.position + 1 }))).attempt
    }
    return next
  }
  return { staff, learner, collection, resource, questions, start, listed, answer }
}

describe('practice modes', () => {
  it('practises the questions whose latest answer was wrong until none are left', async () => {
    const { learner, questions, start, listed, answer } = await practiceSet()
    expect(await listed()).toMatchObject({ questionCount: 6, mistakeCount: 0 })
    expect(await json(await start({ mode: 'mistakes' }).response, 409)).toEqual({ error: 'no_mistakes' })

    // In order: miss the first question, answer the second, then end the session early.
    const first = start()
    let attempt = (await json(await first.response)).attempt as SavedAttempt
    expect(attempt).toMatchObject({ mode: 'sequential', checkpoint: false, questionCount: 6 })
    attempt = await answer(first.path, attempt, 'A')
    attempt = await answer(first.path, attempt, 'B', false)
    const ended = (await json(await command(learner.cookie, first.path, attempt.revision, { type: 'finish' }))).attempt
    expect(ended).toMatchObject({ status: 'completed', answered: 2, correct: 1, missedPositions: [0] })
    expect(await listed()).toMatchObject({ mistakeCount: 1 })

    // Mistakes asks only the missed question; answering it right clears it.
    const retry = start({ mode: 'mistakes' })
    attempt = (await json(await retry.response)).attempt
    expect(attempt).toMatchObject({ mode: 'mistakes', questionCount: 1, currentQuestion: { question: { id: questions[0]!.id } } })
    attempt = await answer(retry.path, attempt, 'B')
    await json(await command(learner.cookie, retry.path, attempt.revision, { type: 'finish' }))
    expect(await listed()).toMatchObject({ mistakeCount: 0 })
    expect(await json(await start({ mode: 'mistakes' }).response, 409)).toEqual({ error: 'no_mistakes' })
  })

  it('draws a random set of the requested size, or the whole set when it is smaller', async () => {
    const { questions, start } = await practiceSet(12)
    const drawn = (await json(await start({ mode: 'random', count: 10 }).response)).attempt
    expect(drawn).toMatchObject({ mode: 'random', questionCount: 10 })
    expect(questions.map(entry => entry.id)).toContain(drawn.currentQuestion.question.id)
    expect((await json(await start({ mode: 'random', count: 25 }).response)).attempt.questionCount).toBe(12)
    expect((await json(await start({ mode: 'random' }).response)).attempt.questionCount).toBe(12)

    // A draw size outside the offered sizes, or a size without a random draw, is not a request.
    for (const body of [{ mode: 'random', count: 3 }, { mode: 'sequential', count: 10 }, { mode: 'mistakes', count: 10 }, { mode: 'shuffled' }]) {
      expect((await start(body).response).status).toBe(400)
    }
  })

  it('distinguishes empty mistakes only for an eligible current release', async () => {
    const { staff, collection, resource, questions, start } = await practiceSet()
    const mode = 'mistakes'
    for (const selection of [{ slug: newId() }, { version: 2 }]) {
      expect(await json(await start({ mode, ...selection }).response, 404)).toEqual({ error: 'attempt_not_found' })
    }
    await expectStatus(manage(staff.cookie, `/resources/${resource}`, 'PUT',
      { collectionId: collection, title: 'Second edition', questions, revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/resources/${resource}/publish`, 'POST', { revision: 1 }), 200)
    expect(await json(await start({ mode }).response, 404)).toEqual({ error: 'attempt_not_found' })
    expect(await json(await start({ mode, version: 2 }).response, 409)).toEqual({ error: 'no_mistakes' })
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'archive', revision: 1 }), 200)
    expect(await json(await start({ mode, version: 2 }).response, 404)).toEqual({ error: 'attempt_not_found' })
  })

  it('uses submission order when two attempts overlap', async () => {
    const { start, listed, answer } = await practiceSet()
    const earlier = start()
    const first = (await json(await earlier.response)).attempt
    const later = start()
    const second = (await json(await later.response)).attempt
    await answer(later.path, second, 'A', false)
    expect(await listed()).toMatchObject({ mistakeCount: 1 })
    await answer(earlier.path, first, 'B', false)
    expect(await listed()).toMatchObject({ mistakeCount: 0 })
  })

  it('replays a start only with the same mode', async () => {
    const { start } = await practiceSet()
    const id = newId()
    expect((await json(await start({ mode: 'random', count: 10 }, id).response)).attempt.mode).toBe('random')
    expect((await json(await start({ mode: 'random', count: 10 }, id).response)).attempt.mode).toBe('random')
    expect(await json(await start({}, id).response, 409)).toEqual({ error: 'attempt_conflict' })
  })

  it('exports a full-sized attempt with long answers across bounded attempt pages', async () => {
    const { learner, start } = await practiceSet(practiceSetLimits.questions)
    const { attempt } = await json(await start().response)
    const selected = '界'.repeat(practiceAnswerLimit)
    await env.DB.prepare(`INSERT INTO practice_answers (user_id, attempt_id, release_id, question_id, selected, correct)
      SELECT user_id, attempt_id, release_id, question_id, ?, 0 FROM attempt_questions WHERE user_id = ? AND attempt_id = ?`)
      .bind(selected, learner.id, attempt.id).run()

    for (let index = 0; index < pageLimits.practiceExport; index++) await expectStatus(start().response, 200)
    const exportPath = `${api}/practice/export`
    const first: PracticeExportPage = await json(await call(exportPath, { cookie: learner.cookie }))
    expect(first.attempts).toHaveLength(pageLimits.practiceExport)
    expect(first.attempts.every(entry => entry.answers.length === 0)).toBe(true)
    expect(first.nextCursor).not.toBeNull()
    const last: PracticeExportPage = await json(await call(`${exportPath}?cursor=${encodeURIComponent(first.nextCursor!)}`, { cookie: learner.cookie }))
    expect(last.attempts).toHaveLength(1)
    expect(last.attempts[0]!.id).toBe(attempt.id)
    expect(last.attempts[0]!.answers).toHaveLength(practiceSetLimits.questions)
    expect(last.attempts[0]!.answers.every(answer => answer.selected === selected)).toBe(true)
    expect(last.nextCursor).toBeNull()
  })

  it('finishes a lecture checkpoint only once every question is answered', async () => {
    const attempt = {
      id: newId(), mode: 'sequential', checkpoint: true, status: 'in_progress', position: 0, revision: 3, answered: 1, correct: 1,
      updatedAt: 0, canOpen: true, lecture: null, answeredPositions: [0], missedPositions: [], currentQuestion: null,
      title: 'Checkpoint', questionCount: 2, set: { slug: newId(), version: 1 }, exam: null,
    } satisfies SavedAttempt
    const store = (saved: SavedAttempt) => ({
      load: async () => saved, receipt: async () => null, answerKey: async () => null, commit: async () => true,
    })
    const finish = (saved: SavedAttempt) => applyCommand(store(saved), saved.id, { expectedRevision: 3, mutationId: newId(), action: { type: 'finish' } },
      () => { throw new Error('unexpected grading') })
    const current = { position: 0, question: question(), selected: null, feedback: null }
    expect((await finish({ ...attempt, currentQuestion: current })).status).toBe(422)
    expect((await finish({ ...attempt, checkpoint: false, currentQuestion: current })).status).toBe(200)
    expect((await finish({ ...attempt, checkpoint: false, answered: 0, currentQuestion: current })).status).toBe(422)
  })
})
