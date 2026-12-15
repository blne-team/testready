import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { itemView, learnerQuotaDefaults, newId, pageLimits, type SavedAttempt } from '@testready/shared'
import { applyCommand } from '../src/practice/attempts'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { attemptStart, choose, command, owner, practising, publishedPractice, question, signedIn, written, practiceSetSave } from './helpers/fixtures'
import { exportedAttempts, exportPages } from './helpers/export'


/** A published set of `count` single-choice questions whose answer is B, and a learner who may practise it. */
async function practiceSet(count = 6) {
  const staff = await owner()
  const questions = Array.from({ length: count }, (_, index) => question(`Question ${index + 1}`))
  const { collection, slug } = await publishedPractice(staff.cookie, questions)
  const learner = await signedIn('modes-learner', { permissions: practising })
  const set = { slug, version: 1 }
  const start = (body: object = {}, id?: string) => attemptStart(learner.cookie, { ...set, ...body }, id)
  const listed = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets
    .find((entry: { slug: string }) => entry.slug === slug)
  /** Answers the open attempt's current question with the option of `letter` and moves on; returns the attempt. */
  async function answer(path: string, attempt: SavedAttempt, letter: string, move = true) {
    if (attempt.currentQuestion?.state !== 'available') throw new Error('Expected current question')
    let next = (await json(await command(learner.cookie, path, attempt.revision,
      { type: 'answer', questionId: attempt.currentQuestion.question.id, response: choose(letter) }))).attempt as SavedAttempt
    if (move && next.position < next.questionCount - 1) {
      next = (await json(await command(learner.cookie, path, next.revision, { type: 'move', position: next.position + 1 }))).attempt
    }
    return next
  }
  return { staff, learner, collection, slug, questions, start, listed, answer }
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
    expect(ended).toMatchObject({ status: 'completed', answered: 2, correct: 1 })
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
    const { staff, collection, slug, questions, start } = await practiceSet()
    const mode = 'mistakes'
    for (const selection of [{ slug: newId() }, { version: 2 }]) {
      expect(await json(await start({ mode, ...selection }).response, 404)).toEqual({ error: 'attempt_not_found' })
    }
    await expectStatus(manage(staff.cookie, `/practice-sets/${slug}`, 'PUT',
      practiceSetSave({ collectionId: collection, title: 'Second edition', questions, revision: 0 })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${slug}/publish`, 'POST', { revision: 1 }), 200)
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

  it('replays a start only with the same mode and draw size', async () => {
    const { start } = await practiceSet()
    const id = newId()
    expect((await json(await start({ mode: 'random', count: 10 }, id).response)).attempt.mode).toBe('random')
    expect(await json(await start({ mode: 'random', count: 25 }, id).response, 409)).toEqual({ error: 'attempt_conflict' })
    expect((await json(await start({ mode: 'random', count: 10 }, id).response)).attempt.mode).toBe('random')
    expect(await json(await start({}, id).response, 409)).toEqual({ error: 'attempt_conflict' })
  })

  it('exports a large attempt with long answers across pages within their bounds', async () => {
    // A set of six hundred questions, which one save request carries.
    const questionCount = 600
    const { learner, start } = await practiceSet(questionCount)
    const { attempt } = await json(await start().response)
    const response = written('界'.repeat(learnerQuotaDefaults.answerChars))
    await env.DB.prepare(`INSERT INTO attempt_answers (user_id, attempt_id, position, response, correct, answered_at)
      SELECT user_id, attempt_id, position, ?, 0, 0 FROM attempt_items WHERE user_id = ? AND attempt_id = ?`)
      .bind(JSON.stringify(response), learner.id, attempt.id).run()
    const { attempt: later } = await json(await start().response)

    const pages = await exportPages(learner.cookie)
    // Each page keeps within its records and, past its first record, its bytes.
    for (const { records } of pages) {
      expect(records.length).toBeLessThanOrEqual(pageLimits.exportRecords)
      const bytes = records.map(record => new TextEncoder().encode(JSON.stringify(record)).length)
      expect(bytes.slice(1).reduce((total, size) => total + size, bytes[0]!)).toBeLessThanOrEqual(pageLimits.exportBytes + bytes[0]!)
    }
    expect(pages.length).toBeGreaterThan(1)
    const attempts = await exportedAttempts(learner.cookie)
    expect(attempts.map(entry => entry.id)).toEqual([attempt.id, later.id])
    expect(attempts[0]!.answers).toHaveLength(questionCount)
    expect(attempts[0]!.answers.every(answer => JSON.stringify(answer.response) === JSON.stringify(response))).toBe(true)
    expect(attempts[1]!.answers).toEqual([])
  })

  it('finishes a lecture checkpoint only once every question is answered', async () => {
    const attempt = {
      id: newId(), mode: 'sequential', checkpoint: true, status: 'in_progress', position: 0, revision: 3, answered: 1, correct: 1,
      updatedAt: 0, canOpen: true, lecture: null, answeredPositions: [], currentQuestion: null,
      title: 'Checkpoint', questionCount: 2, set: { slug: newId(), version: 1 }, learning: null, exam: null,
    } satisfies SavedAttempt
    const store = (saved: SavedAttempt) => ({
      load: async () => saved, receipt: async () => null, gradingKey: async () => null, commit: async () => true,
    })
    const finish = (saved: SavedAttempt) => applyCommand(store(saved), saved.id, { expectedRevision: 3, mutationId: newId(), action: { type: 'finish' } },
      () => { throw new Error('unexpected grading') })
    const { id, item } = question()
    const current = { state: 'available' as const, position: 0, question: { id, item: itemView(item) }, lecture: null, response: null, feedback: null }
    expect((await finish({ ...attempt, currentQuestion: current })).status).toBe(422)
    expect((await finish({ ...attempt, checkpoint: false, currentQuestion: current })).status).toBe(200)
    expect((await finish({ ...attempt, checkpoint: false, answered: 0, currentQuestion: current })).status).toBe(422)
  })
})
