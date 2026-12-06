import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { newId, type LearnerExam, type PracticeExportPage, type Question, type SavedAttempt } from '@testready/shared'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { command, group, owner, publishedPractice, question, signedIn, sql } from './helpers/fixtures'

const practising = ['practice.view', 'practice.submit', 'practice.explain']
const questions = (prefix: string, count: number): Question[] => Array.from({ length: count }, (_, index) => question(`${prefix} ${index + 1}`))

/**
 * A published collection with two practice sets, A (4 questions) and B (3), and an exam drawing 2 from A and 5 (so all 3)
 * from B in 30 minutes with a 60% pass mark, published at revision 0.
 */
async function publishedExam(audience: { groupIds?: string[] } = {}) {
  const staff = await owner()
  const first = await publishedPractice(staff.cookie, questions('A', 4), audience)
  const second = newId()
  const secondQuestions = questions('B', 3)
  await expectStatus(manage(staff.cookie, `/resources/${second}`, 'PUT', { collectionId: first.collection, title: 'Set B', questions: secondQuestions, revision: null }), 200)
  await expectStatus(manage(staff.cookie, `/resources/${second}/publish`, 'POST', { revision: 0 }), 200)
  const exam = newId()
  const terms = { title: 'Mock exam', minutes: 30, passPercent: 60, sections: [{ slug: first.resource, count: 2 }, { slug: second, count: 5 }] }
  await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: first.collection, ...terms, revision: null }), 200)
  await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  return { staff, collection: first.collection, sets: [first.resource, second], questions: [...first.questions, ...secondQuestions], exam, terms }
}

const listExams = async (cookie: string): Promise<LearnerExam[]> => (await json(await call(`${api}/exams`, { cookie }))).exams

function startExam(cookie: string, exam: string, revision = 0, id = newId()) {
  const path = `${api}/practice/attempts/${id}`
  return { path, response: call(`${api}/exams/${exam}/attempts/${id}`, { cookie, method: 'PUT', body: { revision } }) }
}

/** Answers the current question of `attempt` with `option`, then moves to `position` if given. */
async function answer(cookie: string, path: string, attempt: SavedAttempt, option: string, position?: number) {
  let next: SavedAttempt = (await json(await command(cookie, path, attempt.revision,
    { type: 'answer', questionId: attempt.currentQuestion!.question.id, option }))).attempt
  if (position !== undefined) next = (await json(await command(cookie, path, next.revision, { type: 'move', position }))).attempt
  return next
}

describe('exams', () => {
  it('are drafted and published by staff, from released sets of the collection only', async () => {
    const { staff, collection, sets, exam, terms } = await publishedExam()
    const learner = await signedIn('exam-reader', { permissions: practising })

    const draft = newId()
    await expectStatus(manage(staff.cookie, `/exams/${draft}`, 'PUT', { collectionId: collection, ...terms, title: 'Draft only', revision: null }), 200)
    const listed = await json(await manage(staff.cookie, `/collections/${collection}/exams`))
    expect(listed.sets.map((set: { slug: string }) => set.slug).sort()).toEqual([...sets].sort())
    expect(listed.exams.find((entry: { id: string }) => entry.id === exam)).toMatchObject({ title: 'Mock exam', questionCount: 5, publishedRevision: 0 })
    expect((await json(await manage(staff.cookie, `/exams/${draft}`))).exam).toMatchObject({ ...terms, title: 'Draft only', publishedRevision: null })

    // Learners see only published exams, at their published terms.
    expect(await listExams(learner.cookie)).toEqual([expect.objectContaining({
      id: exam, revision: 0, title: 'Mock exam', minutes: 30, passPercent: 60, questionCount: 5, requiresAiGrading: false, latestAttempt: null,
    })])

    // A section must name a released set of the exam's own collection.
    const elsewhere = await publishedPractice(staff.cookie, questions('Other', 2))
    const foreign = { ...terms, sections: [{ slug: elsewhere.resource, count: 1 }] }
    await expectStatus(manage(staff.cookie, `/exams/${newId()}`, 'PUT', { collectionId: collection, ...foreign, revision: null }), 409)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...foreign, revision: 0 }), 409)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, sections: [{ slug: sets[0], count: 1 }, { slug: sets[0], count: 1 }], revision: 0 }), 400)

    // A republished exam refuses starts at the revision the learner read; withdrawing it hides it.
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, minutes: 45, revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect(await json(await startExam(learner.cookie, exam, 0).response, 409)).toEqual({ error: 'exam_changed' })
    expect((await listExams(learner.cookie))[0]).toMatchObject({ revision: 1, minutes: 45 })
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect(await listExams(learner.cookie)).toEqual([])
    expect(await json(await startExam(learner.cookie, exam, 1).response, 409)).toEqual({ error: 'exam_changed' })
  })

  it('are offered only to learners who may practise in the collection', async () => {
    const audience = await group('Exam cohort')
    const { exam } = await publishedExam({ groupIds: [audience] })
    const outsider = await signedIn('exam-outsider', { permissions: practising })
    const viewer = await signedIn('exam-viewer', { permissions: ['practice.view'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', audience, viewer.id)

    expect(await listExams(outsider.cookie)).toEqual([])
    expect(await json(await startExam(outsider.cookie, exam).response, 409)).toEqual({ error: 'exam_changed' })
    expect(await listExams(viewer.cookie)).toHaveLength(1)
    await expectStatus(startExam(viewer.cookie, exam).response, 403)
  })

  it('draw each section from its set, keep verdicts until the end, and score unanswered questions as wrong', async () => {
    const { questions: asked, sets, exam } = await publishedExam()
    const learner = await signedIn('exam-taker', { permissions: practising })
    const { path, response } = startExam(learner.cookie, exam)
    let attempt: SavedAttempt = (await json(await response)).attempt
    expect(attempt).toMatchObject({ mode: 'exam', set: null, title: 'Mock exam', questionCount: 5, status: 'in_progress', answeredPositions: [] })
    expect(attempt.exam).toMatchObject({ id: exam, passPercent: 60, passed: null, finishedAt: null })
    expect(attempt.exam!.deadlineAt - attempt.exam!.startedAt).toBe(30 * 60_000)
    expect(attempt.exam!.remainingMs).toBeGreaterThan(29 * 60_000)
    expect(attempt.exam!.remainingMs).toBeLessThanOrEqual(30 * 60_000)

    // Replaying the start returns the same attempt; an attempt id cannot start another exam.
    expect((await json(await call(`${api}/exams/${exam}/attempts/${attempt.id}`, { cookie: learner.cookie, method: 'PUT', body: { revision: 0 } }))).attempt.id).toBe(attempt.id)
    expect(await json(await call(`${api}/exams/${newId()}/attempts/${attempt.id}`, { cookie: learner.cookie, method: 'PUT', body: { revision: 0 } }), 409))
      .toEqual({ error: 'attempt_conflict' })

    // The draw: two of set A's four questions and all three of set B's.
    const draw = (await env.DB.prepare(`SELECT r.slug, aq.question_id AS id FROM attempt_questions aq
      JOIN catalog_releases r ON r.id = aq.release_id WHERE aq.user_id = ? AND aq.attempt_id = ? ORDER BY aq.position`)
      .bind(learner.id, attempt.id).all<{ slug: string; id: string }>()).results
    expect(draw.filter(row => row.slug === sets[0])).toHaveLength(2)
    expect(draw.filter(row => row.slug === sets[1])).toHaveLength(3)
    expect(new Set(draw.map(row => row.id)).size).toBe(5)

    // Answers are recorded without verdicts or a score, and may be replaced; any question can be visited.
    attempt = await answer(learner.cookie, path, attempt, 'A')
    expect(attempt.currentQuestion).toMatchObject({ position: 0, selected: 'A', feedback: null })
    expect(attempt).toMatchObject({ answered: 1, correct: 0, answeredPositions: [0] })
    attempt = await answer(learner.cookie, path, attempt, 'B', 3)
    attempt = await answer(learner.cookie, path, attempt, 'A', 0)
    expect(attempt).toMatchObject({ position: 0, answered: 2, correct: 0, answeredPositions: [0, 3] })
    expect(attempt.currentQuestion).toMatchObject({ selected: 'B', feedback: null })

    // Nothing reveals a verdict while the exam is under way: not the history, practice mistakes, the export or the tutor.
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: learner.cookie }))).attempts
    expect(history[0]).toMatchObject({ id: attempt.id, mode: 'exam', correct: 0, status: 'in_progress' })
    const mistakeCount = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets
      .filter((set: { slug: string }) => sets.includes(set.slug))
      .reduce((total: number, set: { mistakeCount: number }) => total + set.mistakeCount, 0)
    expect(await mistakeCount()).toBe(0)
    const exported: PracticeExportPage = await json(await call(`${api}/practice/export`, { cookie: learner.cookie }))
    expect(exported.attempts[0]).toMatchObject({ id: attempt.id, mode: 'exam', set: null, examId: exam, title: 'Mock exam' })
    expect(exported.attempts[0]!.answers.map(entry => entry.correct)).toEqual([null, null])
    const explained = `${path}/explain?${new URLSearchParams({ questionId: draw[0]!.id })}`
    await expectStatus(call(explained, { cookie: learner.cookie }), 404)

    // Submitting ends it: unanswered questions count as wrong, and every question is reviewed with its answer.
    const finished: SavedAttempt = (await json(await command(learner.cookie, path, attempt.revision, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', answered: 2, correct: 1, missedPositions: [1, 2, 3, 4] })
    expect(finished.exam).toMatchObject({ passed: false, remainingMs: 0, finishedAt: finished.updatedAt })
    expect(finished.reviewQuestions).toHaveLength(5)
    expect(finished.reviewQuestions![0]).toMatchObject({ selected: 'B', feedback: { correct: true, answer: 'B' } })
    expect(finished.reviewQuestions![1]).toMatchObject({ selected: null, feedback: { correct: false, answer: 'B', analysis: 'Explanation' } })
    expect(asked.map(entry => entry.id)).toEqual(expect.arrayContaining(finished.reviewQuestions!.map(entry => entry.question.id)))
    await expectStatus(call(explained, { cookie: learner.cookie }), 200)
    expect((await listExams(learner.cookie))[0]!.latestAttempt).toMatchObject({ id: attempt.id, status: 'completed', questionCount: 5, correct: 1, passed: false, remainingMs: 0 })
    expect(await mistakeCount()).toBe(1)
    expect(await json(await command(learner.cookie, path, finished.revision, { type: 'move', position: 1 }), 409)).toMatchObject({ error: 'attempt_conflict' })
  })

  it('end at their deadline and refuse answers from then on, keeping the terms they started with', async () => {
    const { staff, collection, exam, terms } = await publishedExam()
    const learner = await signedIn('exam-late', { permissions: practising })
    const { path, response } = startExam(learner.cookie, exam)
    let attempt: SavedAttempt = (await json(await response)).attempt
    attempt = await answer(learner.cookie, path, attempt, 'B')

    // Staff changing or withdrawing the exam does not change an attempt under way.
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, title: 'Renamed', passPercent: 100, revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect((await json(await call(path, { cookie: learner.cookie }))).attempt).toMatchObject({ title: 'Mock exam', exam: { passPercent: 60 } })

    const deadline = Date.now() - 1
    await sql('UPDATE practice_attempts SET started_at = ?, deadline_at = ? WHERE user_id = ? AND id = ?', deadline - 60_000, deadline, learner.id, attempt.id)
    const late = await json(await command(learner.cookie, path, attempt.revision, { type: 'answer', questionId: attempt.currentQuestion!.question.id, option: 'A' }), 409)
    expect(late).toMatchObject({ error: 'attempt_conflict', attempt: { status: 'completed' } })
    const over: SavedAttempt = (await json(await call(path, { cookie: learner.cookie }))).attempt
    expect(over).toMatchObject({ status: 'completed', answered: 1, correct: 1, currentQuestion: null, exam: { remainingMs: 0, passed: false, finishedAt: deadline } })
    expect(over.reviewQuestions).toHaveLength(5)
    expect(over.reviewQuestions![0]).toMatchObject({ selected: 'B', feedback: { correct: true } })
  })
})
