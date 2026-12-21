import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { minuteMs, newId, pageLimits, type LearnerExam, type Question, type SavedAttempt } from '@testready/shared'
import { api, call, expectStatus, json, manage } from './helpers/api'
import {
  command, group, owner, publishedPractice, question, reviewOf, signedIn, sql, practising, choose, practiceSetSave } from './helpers/fixtures'
import { conversationsPath, practicePlace } from './helpers/tutor'
import { exportedAttempts } from './helpers/export'

const practisingWithTutor = [...practising, 'practice.explain']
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
  await expectStatus(manage(staff.cookie, `/practice-sets/${second}`, 'PUT', practiceSetSave({ collectionId: first.collection, title: 'Set B', questions: secondQuestions, revision: null })), 200)
  await expectStatus(manage(staff.cookie, `/practice-sets/${second}/publish`, 'POST', { revision: 0 }), 200)
  const exam = newId()
  const terms = { title: 'Mock exam', minutes: 30, passPercent: 60, sections: [{ slug: first.slug, count: 2 }, { slug: second, count: 5 }] }
  await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: first.collection, ...terms, revision: null }), 200)
  await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  return { staff, collection: first.collection, sets: [first.slug, second], questions: [...first.questions, ...secondQuestions], exam, terms }
}

const listExams = async (cookie: string): Promise<LearnerExam[]> => (await json(await call(`${api}/exams`, { cookie }))).exams

function startExam(cookie: string, exam: string, revision = 0, id = newId()) {
  const path = `${api}/practice/attempts/${id}`
  return { path, response: call(`${api}/exams/${exam}/attempts/${id}`, { cookie, method: 'PUT', body: { revision } }) }
}

/** Answers the current question of `attempt` with the option of `letter`, then moves to `position` if given. */
async function answer(cookie: string, path: string, attempt: SavedAttempt, letter: string, position?: number) {
  if (attempt.currentQuestion?.state !== 'available') throw new Error('Expected current question')
  let next: SavedAttempt = (await json(await command(cookie, path, attempt.revision,
    { type: 'answer', questionId: attempt.currentQuestion.question.id, response: choose(letter) }))).attempt
  if (position !== undefined) next = (await json(await command(cookie, path, next.revision, { type: 'move', position }))).attempt
  return next
}

describe('exams', () => {
  it('are drafted and published by staff, from released sets of the collection only', async () => {
    const { staff, collection, sets, exam, terms } = await publishedExam()
    const learner = await signedIn('exam-reader', { permissions: practisingWithTutor })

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
    const foreign = { ...terms, sections: [{ slug: elsewhere.slug, count: 1 }] }
    await expectStatus(manage(staff.cookie, `/exams/${newId()}`, 'PUT', { collectionId: collection, ...foreign, revision: null }), 409)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...foreign, revision: 0 }), 409)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, sections: [{ slug: sets[0], count: 1 }, { slug: sets[0], count: 1 }], revision: 0 }), 400)

    const takenId = newId()
    await expectStatus(startExam(learner.cookie, exam, 0, takenId).response, 200)
    // A republished exam refuses starts at the revision the learner read; withdrawing it hides it.
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, minutes: 45, revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect(await json(await startExam(learner.cookie, exam, 0).response, 409)).toEqual({ error: 'exam_changed' })
    expect(await json(await startExam(learner.cookie, exam, 1, takenId).response, 409)).toEqual({ error: 'attempt_conflict' })
    expect((await json(await startExam(learner.cookie, exam, 0, takenId).response)).attempt.id).toBe(takenId)
    expect((await listExams(learner.cookie))[0]).toMatchObject({ revision: 1, minutes: 45 })
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect(await listExams(learner.cookie)).toEqual([])
    expect(await json(await startExam(learner.cookie, exam, 1).response, 409)).toEqual({ error: 'exam_changed' })
  })

  it('alone ask the questions of an exam-only set, which Practice, Search and the preview leave out', async () => {
    const staff = await owner()
    const audience = await group('Held exam cohort')
    const open = await publishedPractice(staff.cookie, [question('Reactance practised openly')], { groupIds: [audience] })
    const held = { slug: newId(), questions: questions('Reactance held for the exam', 3) }
    const heldSave = (revision: number | null, examOnly: boolean) => manage(staff.cookie, `/practice-sets/${held.slug}`, 'PUT',
      practiceSetSave({ collectionId: open.collection, title: 'Exam pool', examOnly, questions: held.questions, revision }))
    expect((await json(await heldSave(null, true))).practiceSet).toMatchObject({ examOnly: true, revision: 0 })
    await expectStatus(manage(staff.cookie, `/practice-sets/${held.slug}/publish`, 'POST', { revision: 0 }), 200)
    expect((await json(await manage(staff.cookie, `/practice-sets/${held.slug}`))).practiceSet).toMatchObject({ examOnly: true, publishedRevision: 0 })
    expect((await json(await manage(staff.cookie, `/collections/${open.collection}/practice-sets`))).practiceSets
      .map((set: { id: string; examOnly: boolean }) => [set.id, set.examOnly]).sort()).toEqual([[open.slug, false], [held.slug, true]].sort())

    // Staff draw an exam from it, and cannot offer it as a free practice set.
    const choices = await json(await manage(staff.cookie, `/collections/${open.collection}/exams`))
    expect(choices.sets.map((set: { slug: string; examOnly: boolean }) => [set.slug, set.examOnly]).sort()).toEqual([[open.slug, false], [held.slug, true]].sort())
    const previewChoices = await json(await manage(staff.cookie, `/collections/${open.collection}/preview/choices?kind=practice_set`))
    expect(previewChoices.choices.map((choice: { id: string }) => choice.id)).toEqual([open.slug])
    const exam = newId()
    const terms = { title: 'Held exam', minutes: 30, passPercent: 60, sections: [{ slug: held.slug, count: 2 }] }
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: open.collection, ...terms, revision: null }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 0 }), 200)

    // A learner does not find the set in Practice or Search and cannot start practising it.
    const learner = await signedIn('held-set-learner', { permissions: [...practising, 'search.view'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', audience, learner.id)
    const listedSets = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets
      .map((set: { slug: string }) => set.slug).filter((slug: string) => [open.slug, held.slug].includes(slug))
    const found = async () => (await json(await call(`${api}/tools/search?q=reactance`, { cookie: learner.cookie }))).matches
      .map((match: { item: { prompt: string } }) => match.item.prompt)
    const practise = () => call(`${api}/practice/attempts/${newId()}`, { cookie: learner.cookie, method: 'PUT', body: { slug: held.slug, version: 1 } })
    expect(await listedSets()).toEqual([open.slug])
    expect((await json(await call(`${api}/catalog/sets?set=${held.slug}`, { cookie: learner.cookie }))).sets).toEqual([])
    expect(await found()).toEqual(['Reactance practised openly'])
    await expectStatus(practise(), 404)
    await expectStatus(call(`${api}/practice/attempts/${newId()}`, { cookie: learner.cookie, method: 'PUT', body: { slug: held.slug, version: 1, mode: 'mistakes' } }), 404)

    // The exam asks its questions, and its review shows them once it is over.
    expect((await listExams(learner.cookie)).filter(entry => entry.id === exam)).toEqual([expect.objectContaining({ questionCount: 2 })])
    const { path, response } = startExam(learner.cookie, exam)
    const attempt: SavedAttempt = (await json(await response)).attempt
    expect(attempt).toMatchObject({ mode: 'exam', questionCount: 2 })
    await expectStatus(command(learner.cookie, path, attempt.revision, { type: 'finish' }), 200)
    const review = await reviewOf(learner.cookie, path)
    expect(review.map(entry => entry.question.id).every(id => held.questions.some(question => question.id === id))).toBe(true)
    // Having met them in the exam does not open the set for practice, in Practice's mistakes or anywhere else.
    expect(await listedSets()).toEqual([open.slug])
    await expectStatus(practise(), 404)

    // Published again as a set learners practise, it is offered like any other.
    expect((await json(await heldSave(0, false))).practiceSet).toMatchObject({ examOnly: false, revision: 1 })
    expect(await listedSets()).toEqual([open.slug])
    await expectStatus(manage(staff.cookie, `/practice-sets/${held.slug}/publish`, 'POST', { revision: 1 }), 200)
    expect((await listedSets()).sort()).toEqual([open.slug, held.slug].sort())
    expect((await found()).length).toBe(4)
  })

  it('are offered only to learners who may practise in the collection', async () => {
    const audience = await group('Exam cohort')
    const { exam } = await publishedExam({ groupIds: [audience] })
    const outsider = await signedIn('exam-outsider', { permissions: practisingWithTutor })
    const viewer = await signedIn('exam-viewer', { permissions: ['practice.view'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', audience, viewer.id)

    expect(await listExams(outsider.cookie)).toEqual([])
    expect(await json(await startExam(outsider.cookie, exam).response, 409)).toEqual({ error: 'exam_changed' })
    expect(await listExams(viewer.cookie)).toHaveLength(1)
    await expectStatus(startExam(viewer.cookie, exam).response, 403)
  })

  it('draw each section from its set, keep verdicts until the end, and score unanswered questions as wrong', async () => {
    const { questions: asked, sets, exam, terms } = await publishedExam()
    const learner = await signedIn('exam-taker', { permissions: practisingWithTutor })
    const { path, response } = startExam(learner.cookie, exam)
    let attempt: SavedAttempt = (await json(await response)).attempt
    expect(attempt).toMatchObject({ mode: 'exam', set: null, title: 'Mock exam', questionCount: 5, status: 'in_progress', answeredPositions: [] })
    expect(attempt.exam).toMatchObject({ id: exam, passPercent: 60, passed: null, finishedAt: null })
    const examMs = terms.minutes * minuteMs
    expect(attempt.exam!.deadlineAt - attempt.exam!.startedAt).toBe(examMs)
    expect(attempt.exam!.remainingMs).toBeGreaterThan(examMs - minuteMs)
    expect(attempt.exam!.remainingMs).toBeLessThanOrEqual(examMs)

    // Replaying the start returns the same attempt; an attempt id cannot start another exam.
    expect((await json(await call(`${api}/exams/${exam}/attempts/${attempt.id}`, { cookie: learner.cookie, method: 'PUT', body: { revision: 0 } }))).attempt.id).toBe(attempt.id)
    expect(await json(await call(`${api}/exams/${newId()}/attempts/${attempt.id}`, { cookie: learner.cookie, method: 'PUT', body: { revision: 0 } }), 409))
      .toEqual({ error: 'attempt_conflict' })

    // The draw: two of set A's four questions and all three of set B's.
    const draw = (await env.DB.prepare(`SELECT r.slug, aq.question_id AS id FROM attempt_items aq
      JOIN catalog_releases r ON r.id = aq.release_id WHERE aq.user_id = ? AND aq.attempt_id = ? ORDER BY aq.position`)
      .bind(learner.id, attempt.id).all<{ slug: string; id: string }>()).results
    expect(draw.filter(row => row.slug === sets[0])).toHaveLength(2)
    expect(draw.filter(row => row.slug === sets[1])).toHaveLength(3)
    expect(new Set(draw.map(row => row.id)).size).toBe(5)

    // Answers are recorded without verdicts or a score, and may be replaced; any question can be visited.
    attempt = await answer(learner.cookie, path, attempt, 'A')
    expect(attempt.currentQuestion).toMatchObject({ position: 0, response: choose('A'), feedback: null })
    expect(attempt).toMatchObject({ answered: 1, correct: 0, answeredPositions: [0] })
    attempt = await answer(learner.cookie, path, attempt, 'B', 3)
    attempt = await answer(learner.cookie, path, attempt, 'A', 0)
    expect(attempt).toMatchObject({ position: 0, answered: 2, correct: 0, answeredPositions: [0, 3] })
    expect(attempt.currentQuestion).toMatchObject({ response: choose('B'), feedback: null })

    // Nothing reveals a verdict while the exam is under way: not the history, practice mistakes, the export or the tutor.
    const history = (await json(await call(`${api}/practice/attempts`, { cookie: learner.cookie }))).attempts
    expect(history[0]).toMatchObject({ id: attempt.id, mode: 'exam', correct: 0, status: 'in_progress' })
    const mistakeCount = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets
      .filter((set: { slug: string }) => sets.includes(set.slug))
      .reduce((total: number, set: { mistakeCount: number }) => total + set.mistakeCount, 0)
    expect(await mistakeCount()).toBe(0)
    const exportedAttempt = (await exportedAttempts(learner.cookie)).find(entry => entry.id === attempt.id)
    expect(exportedAttempt).toMatchObject({ mode: 'exam', set: null, examId: exam, title: 'Mock exam' })
    expect(exportedAttempt!.answers.map(entry => entry.correct)).toEqual([null, null])
    const explained = `${conversationsPath}?${new URLSearchParams({ kind: 'practice', ...practicePlace(path, draw[0]!.id) })}`
    await expectStatus(call(explained, { cookie: learner.cookie }), 404)

    // Submitting ends it: unanswered questions count as wrong, and every question is reviewed with its answer.
    const finished: SavedAttempt = (await json(await command(learner.cookie, path, attempt.revision, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', answered: 2, correct: 1, answeredPositions: [0, 3] })
    expect(finished.exam).toMatchObject({ passed: false, remainingMs: 0, finishedAt: finished.updatedAt })
    const reviewed = await reviewOf(learner.cookie, path)
    expect(reviewed.map(entry => entry.feedback?.correct)).toEqual([true, false, false, false, false])
    const key = (id: string) => asked.find(entry => entry.id === id)!.item
    expect(reviewed[0]).toEqual(expect.objectContaining({ response: choose('B'), feedback: { correct: true, key: key(reviewed[0]!.question.id) } }))
    expect(reviewed[1]).toEqual(expect.objectContaining({ response: null, feedback: { correct: false, key: key(reviewed[1]!.question.id) } }))
    expect(key(reviewed[1]!.question.id).explanation).toBe('Explanation')
    expect(asked.map(entry => entry.id)).toEqual(expect.arrayContaining(reviewed.map(entry => entry.question.id)))
    await expectStatus(call(explained, { cookie: learner.cookie }), 200)
    expect((await listExams(learner.cookie))[0]!.latestAttempt).toMatchObject({ id: attempt.id, status: 'completed', questionCount: 5, correct: 1, passed: false, remainingMs: 0 })
    expect(await mistakeCount()).toBe(1)
    expect(await json(await command(learner.cookie, path, finished.revision, { type: 'move', position: 1 }), 409)).toMatchObject({ error: 'attempt_conflict' })
  })

  it('end at their deadline and refuse answers from then on, keeping the terms they started with', async () => {
    const { staff, collection, exam, terms } = await publishedExam()
    const learner = await signedIn('exam-late', { permissions: practisingWithTutor })
    const { path, response } = startExam(learner.cookie, exam)
    let attempt: SavedAttempt = (await json(await response)).attempt
    attempt = await answer(learner.cookie, path, attempt, 'B')

    // Staff changing or withdrawing the exam does not change an attempt under way.
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, title: 'Renamed', passPercent: 100, revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect((await json(await call(path, { cookie: learner.cookie }))).attempt).toMatchObject({ title: 'Mock exam', exam: { passPercent: 60 } })

    const deadline = Date.now() - 1
    await sql('UPDATE attempts SET started_at = ?, deadline_at = ? WHERE user_id = ? AND id = ?', deadline - minuteMs, deadline, learner.id, attempt.id)
    if (attempt.currentQuestion?.state !== 'available') throw new Error('Expected current question')
    const late = await json(await command(learner.cookie, path, attempt.revision, { type: 'answer', questionId: attempt.currentQuestion.question.id, response: choose('A') }), 409)
    expect(late).toMatchObject({ error: 'attempt_conflict', attempt: { status: 'completed' } })
    const over: SavedAttempt = (await json(await call(path, { cookie: learner.cookie }))).attempt
    expect(over).toMatchObject({ status: 'completed', answered: 1, correct: 1, currentQuestion: null, exam: { remainingMs: 0, passed: false, finishedAt: deadline } })
    const reviewed = await reviewOf(learner.cookie, path)
    expect(reviewed).toHaveLength(5)
    expect(reviewed[0]).toMatchObject({ response: choose('B'), feedback: { correct: true } })
  })

  it('show results without the answer key to a learner without the answers grant', async () => {
    const { exam } = await publishedExam()
    const learner = await signedIn('exam-unkeyed', { permissions: ['practice.view', 'practice.submit'] })
    const { path, response } = startExam(learner.cookie, exam)
    let attempt: SavedAttempt = (await json(await response)).attempt
    attempt = await answer(learner.cookie, path, attempt, 'B')
    const finished: SavedAttempt = (await json(await command(learner.cookie, path, attempt.revision, { type: 'finish' }))).attempt
    expect(finished).toMatchObject({ status: 'completed', answered: 1, correct: 1 })
    const reviewed = await reviewOf(learner.cookie, path)
    expect(reviewed.map(entry => entry.feedback)).toEqual([true, false, false, false, false].map(correct => ({ correct, key: null })))
    expect(JSON.stringify([finished, reviewed])).not.toContain('Explanation')
  })

  it('review a finished exam of more questions than a page, a page at a time in order', async () => {
    const staff = await owner()
    const set = await publishedPractice(staff.cookie, questions('Long', pageLimits.reviewQuestions + 1))
    const exam = newId()
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: set.collection, title: 'Long exam', minutes: 30, passPercent: 60,
      sections: [{ slug: set.slug, count: pageLimits.reviewQuestions + 1 }], revision: null }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const learner = await signedIn('exam-long', { permissions: practising })
    const { path, response } = startExam(learner.cookie, exam)
    const attempt: SavedAttempt = (await json(await response)).attempt
    // Nothing is reviewed before the end.
    expect(await json(await call(`${path}/review`, { cookie: learner.cookie }))).toEqual({ questions: [], nextCursor: null })
    await expectStatus(command(learner.cookie, path, attempt.revision, { type: 'finish' }), 200)
    const first = await json(await call(`${path}/review`, { cookie: learner.cookie }))
    expect(first.questions).toHaveLength(pageLimits.reviewQuestions)
    expect(first.nextCursor).toBe(String(pageLimits.reviewQuestions - 1))
    const reviewed = await reviewOf(learner.cookie, path)
    expect(reviewed.map(entry => entry.position)).toEqual(Array.from({ length: pageLimits.reviewQuestions + 1 }, (_, index) => index))
    expect(reviewed.every(entry => entry.feedback?.correct === false)).toBe(true)
  })
})
