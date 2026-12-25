import { minuteMs, newId, pageLimits, type AttemptExam, type SavedAttempt } from '@testready/shared'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { choose, sql } from './helpers/fixtures'
import { organization } from './helpers/organizations'
import { choices, practising, publishExam, publishSet, shown } from './helpers/practice'

const examOf = (attempt: SavedAttempt) => (attempt.source as { exam: AttemptExam }).exam

/** An exam in an open collection that draws 2 of set A's 4 questions, and 5 of set B, which is kept for exams and has 3. */
async function examFixture() {
  const org = await organization()
  const collection = await org.collection('Physics')
  await org.open(collection)
  const asked = [choices(4, 'A'), choices(3, 'B')] as const
  const sets = [await publishSet(org, collection, asked[0], { title: 'A' }), await publishSet(org, collection, asked[1], { title: 'B', examOnly: true })] as const
  const sections = [{ setId: sets[0], count: 2 }, { setId: sets[1], count: 5 }]
  const exam = await publishExam(org, collection, sections)
  const learner = await org.member('Alice', 'learner')
  return { org, collection, asked, sets, sections, exam, alice: practising(org, learner), take: (revision = 0) => ({ kind: 'exam' as const, examId: exam, revision }) }
}

describe('exams', () => {
  it('draw each section, keep verdicts to the end, and count what was not answered as wrong', async () => {
    const { asked, sets, exam, alice, take, collection } = await examFixture()
    const offered = { id: exam, revision: 0, title: 'Mock exam', collection: { id: collection, title: 'Physics' }, minutes: 30, passPercent: 60, questionCount: 5, requiresAiGrading: false, can: { take: true }, locked: null, latestAttempt: null }
    expect(await alice.exams()).toEqual([offered])
    let attempt = await alice.start(take())
    expect(attempt).toMatchObject({ title: 'Mock exam', questionCount: 5, status: 'in_progress', answeredPositions: [], source: { kind: 'exam', exam: { id: exam, passPercent: 60, passed: null, finishedAt: null } } })
    const { deadlineAt, startedAt, remainingMs } = examOf(attempt)
    expect(deadlineAt - startedAt).toBe(30 * minuteMs)
    expect(remainingMs).toBeGreaterThan(29 * minuteMs)
    expect(remainingMs).toBeLessThanOrEqual(30 * minuteMs)
    const drawn = (await env.DB.prepare('SELECT practice_set_id AS setId, question_id AS id FROM attempt_items WHERE attempt_id = ? ORDER BY position').bind(attempt.id).all<{ setId: string; id: string }>()).results
    expect(sets.map(set => new Set(drawn.filter(row => row.setId === set).map(row => row.id)).size)).toEqual([2, 3])

    // An answer may be replaced, and says nothing of whether it is right.
    attempt = await alice.answer(attempt, 'A')
    expect(attempt).toMatchObject({ answered: 1, correct: 0, currentQuestion: { response: choose('A'), feedback: null } })
    attempt = await alice.answer(attempt, 'B')
    attempt = await alice.answer(await alice.move(attempt, 3), 'A')
    expect(attempt).toMatchObject({ answered: 2, correct: 0, answeredPositions: [0, 3], wrongPositions: [], currentQuestion: { response: choose('A'), feedback: null } })
    expect(await alice.history()).toEqual([expect.objectContaining({ id: attempt.id, correct: 0, status: 'in_progress' })])
    expect((await alice.sets()).map(set => set.mistakeCount)).toEqual([0])
    expect((await alice.exams())[0]!.latestAttempt).toMatchObject({ id: attempt.id, status: 'in_progress', correct: 0, passed: null })
    expect(await alice.review(attempt.id)).toEqual([])

    const finished = await alice.finish(attempt)
    expect(finished).toMatchObject({ status: 'completed', answered: 2, correct: 1, currentQuestion: null })
    expect(examOf(finished)).toMatchObject({ passed: false, remainingMs: 0, finishedAt: finished.updatedAt })
    const key = (id: string) => asked.flat().find(entry => entry.id === id)!.item
    const review = (await alice.review(attempt.id)).map(shown)
    expect(review.map(entry => entry.feedback)).toEqual(drawn.map(({ id }, position) => ({ correct: position === 0, key: key(id) })))
    expect(review.map(entry => entry.response)).toEqual([choose('B'), null, null, choose('A'), null])
    expect((await alice.exams())[0]!.latestAttempt).toMatchObject({ id: attempt.id, status: 'completed', questionCount: 5, correct: 1, passed: false, remainingMs: 0 })
    // What it got wrong is a mistake now, when its set is one to practise.
    expect((await alice.sets()).map(set => set.mistakeCount)).toEqual([drawn[3]!.setId === sets[0] ? 1 : 0])
    expect(await alice.start(take())).toMatchObject({ status: 'in_progress', answered: 0 })
  })

  it('pass at the pass mark of all their questions', async () => {
    const { org, collection, sets, alice } = await examFixture()
    const exam = await publishExam(org, collection, [{ setId: sets[0], count: 4 }], { title: 'Halves', passPercent: 50 })
    const mistakes = async () => (await alice.sets()).map(set => set.mistakeCount)
    // Every question is one Practice offers, and still a wrong answer stays unsaid while the exam runs.
    const running = await alice.answer(await alice.start({ kind: 'exam', examId: exam, revision: 0 }), 'A')
    expect(await mistakes()).toEqual([0])
    await alice.finish(running)
    expect(await mistakes()).toEqual([1])
    const result = async (right: number) => {
      let attempt = await alice.start({ kind: 'exam', examId: exam, revision: 0 })
      for (let position = 0; position < right; position++) attempt = await alice.answer(await alice.move(attempt, position), 'B')
      return examOf(await alice.finish(attempt)).passed
    }
    expect([await result(1), await result(2)]).toEqual([false, true])
  })

  it('end at their deadline and keep the terms they began with', async () => {
    const { org, collection, sections, exam, alice, take } = await examFixture()
    let attempt = await alice.answer(await alice.start(take()), 'B')
    await publishExam(org, collection, sections, { id: exam, title: 'Renamed', passPercent: 100, revision: 0 })
    await expectStatus(org.call(org.owner, `/exams/${exam}/publication`, 'DELETE'), 200)
    attempt = (await json(await alice.read(attempt.id))).attempt
    expect(attempt).toMatchObject({ title: 'Mock exam', source: { exam: { passPercent: 60 } } })
    const deadline = Date.now() - 1
    await sql('UPDATE attempts SET started_at = ?, deadline_at = ?, updated_at = ? WHERE id = ?', deadline - minuteMs, deadline, deadline - minuteMs / 2, attempt.id)
    expect(await json(await alice.send(attempt.id, attempt.revision, { type: 'answer', questionId: shown(attempt.currentQuestion).question.id, response: choose('A') }), 409))
      .toMatchObject({ error: 'attempt_conflict', current: { status: 'completed' } })
    const over = (await json(await alice.read(attempt.id))).attempt
    expect(over).toMatchObject({ status: 'completed', answered: 1, correct: 1, currentQuestion: null })
    // It took all its time, whenever its last answer was.
    expect(over.source.exam).toMatchObject({ remainingMs: 0, passed: false, finishedAt: deadline })
    expect(await alice.review(attempt.id)).toHaveLength(5)
  })

  it('start only at the terms the learner read, where they may take them', async () => {
    const { org, collection, sections, exam, alice, take } = await examFixture()
    const id = newId()
    await alice.start(take(), id)
    await publishExam(org, collection, sections, { id: exam, minutes: 45, revision: 0 })
    expect(await json(await alice.tryStart(take()), 409)).toEqual({ error: 'exam_changed' })
    // The start that was made answers its attempt still, and its id starts no other.
    expect((await alice.start(take(), id)).id).toBe(id)
    expect((await json(await alice.tryStart(take(1), id), 409)).error).toBe('attempt_conflict')
    expect(await alice.exams()).toEqual([expect.objectContaining({ revision: 1, minutes: 45 })])
    await expectStatus(org.call(org.owner, `/exams/${exam}/publication`, 'DELETE'), 200)
    expect(await alice.exams()).toEqual([])
    expect(await json(await alice.tryStart(take(1)), 409)).toEqual({ error: 'exam_changed' })

    const stranger = practising(org, await org.member('Stranger'))
    expect(await stranger.exams()).toEqual([])
    await expectStatus(stranger.tryStart(take(1)), 404)
    // An exam of another organization is nobody's here.
    const other = await examFixture()
    await expectStatus(alice.tryStart(other.take()), 404)
  })

  it('alone ask the questions of a set kept for them', async () => {
    const { org, sets: [, held], asked, alice, collection } = await examFixture()
    expect((await alice.sets()).map(set => set.id)).not.toContain(held)
    for (const mode of ['sequential', 'mistakes'] as const) expect(await json(await alice.tryStart({ kind: 'set', setId: held, mode }), 404)).toEqual({ error: 'not_found' })
    // Published again as one to practise, it is offered like any other.
    await publishSet(org, collection, asked[1], { id: held, title: 'B', revision: 0 })
    expect((await alice.sets()).map(set => set.id)).toContain(held)
  })

  it('give their results without the key where the learner may not see answers', async () => {
    const { org, exam, sets, take } = await examFixture()
    const who = await org.member('No answers')
    await org.letIn(who.id, exam)
    const them = practising(org, who)
    const attempt = await them.finish(await them.answer(await them.start(take()), 'B'))
    const review = (await them.review(attempt.id)).map(shown)
    expect(review.map(entry => entry.feedback)).toEqual([true, false, false, false, false].map(correct => ({ correct, key: null })))
    // Answers seen at a set do not open the exam's: the learner met the question in the exam.
    for (const set of sets) await org.give(who.id, 'learner', set)
    expect((await them.review(attempt.id)).map(entry => shown(entry).feedback!.key)).toEqual([null, null, null, null, null])
  })

  it('are reviewed a page at a time', async () => {
    const { org, collection, alice } = await examFixture()
    const size = pageLimits.reviewQuestions + 1
    const set = await publishSet(org, collection, choices(size, 'Long'), { title: 'Long' })
    const exam = await publishExam(org, collection, [{ setId: set, count: size }], { title: 'Long exam' })
    const attempt = await alice.finish(await alice.start({ kind: 'exam', examId: exam, revision: 0 }))
    const first = await json(await org.call(await org.member('Alice too', 'learner'), `/practice/attempts/${attempt.id}/review`), 404)
    expect(first).toEqual({ error: 'not_found' })
    const review = await alice.review(attempt.id)
    expect(review.map(entry => entry.position)).toEqual(Array.from({ length: size }, (_, index) => index))
  })
})
