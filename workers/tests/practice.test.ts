import { messageText } from './helpers/completion'
import { seedModelProfile } from './helpers/ai'
import { acceptedShortAnswer, defaultFeedback, modelProvider } from './helpers/model-provider'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { itemView, newId } from '@testready/shared'
import { applyCommand } from '../src/practice/attempts'
import { PracticeRepository } from '../src/practice/repository'
import { api, call, expectStatus, json, manage } from './helpers/api'
import {
  command, group, mixedQuestions, owner, practising, publishedPractice, question, reachShortAnswer, reviewOf, scopeOf, signedIn, sql, startAttempt, unique, choose, typed, written, practiceSetSave } from './helpers/fixtures'
import { exportedAttempts, exportPages } from './helpers/export'
import { explainPractice } from './helpers/tutor'

const sequential = { lectureId: null, mode: 'sequential' as const, count: null }
const learner = (subject = 'alice', permissions = practising) => signedIn(subject, { permissions })

/** A published practice set of four single-choice questions, each answered by B: its release and its questions. */
async function sampleSet() {
  const questions = [1, 2, 3, 4].map(number => question(`Question ${number}`))
  const practice = await publishedPractice((await owner('practice-author')).cookie, questions)
  return { set: { slug: practice.slug, version: 1 }, questions }
}

beforeAll(() => seedModelProfile())

describe('practice attempts', () => {
  it('shows only the current question, without answers, to its owner', async () => {
    const [alice, bob] = [await learner('alice'), await learner('bob')]
    const { set, questions } = await sampleSet()
    expect((await json(await call(`${api}/catalog/sets`, { cookie: alice.cookie }))).sets.filter((offered: { slug: string }) => offered.slug === set.slug))
      .toEqual([{ ...set, title: 'Practice set', collectionTitle: 'Practice collection', questionCount: 4, requiresAiGrading: false, mistakeCount: 0, paid: null }])
    const response = await call(`${api}/practice/attempts/${newId()}`, { cookie: alice.cookie, method: 'PUT', body: set })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const { attempt } = await json(response)
    expect(attempt).toMatchObject({ revision: 0, currentQuestion: { position: 0, feedback: null } })
    expect(attempt.set).toEqual(set)
    expect(attempt).toMatchObject({ title: 'Practice set', questionCount: 4, exam: null })
    expect(attempt).not.toHaveProperty('questions')
    expect(attempt).not.toHaveProperty('reviewQuestions')
    expect(attempt.currentQuestion.question).not.toHaveProperty('answer')
    expect(JSON.stringify(attempt)).not.toMatch(new RegExp(`${questions[1]!.id}|${questions[3]!.id}`))

    const path = `${api}/practice/attempts/${attempt.id}`
    expect((await call(path, { cookie: bob.cookie })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: bob.cookie }))).attempts).toEqual([])
    expect(await exportedAttempts(bob.cookie)).toEqual([])
    const resumed = await signedIn('alice')
    expect((await json(await call(path, { cookie: resumed.cookie }))).attempt).toEqual(attempt)
  })

  it('applies commands against the expected revision and replays a repeated mutation', async () => {
    const alice = await learner()
    const other = await signedIn('alice')
    const bob = await learner('bob')
    const { set, questions } = await sampleSet()
    const { path, attempt: started } = await startAttempt(alice.cookie, set)
    const questionId = started.currentQuestion.question.id
    const answer = { expectedRevision: 0, mutationId: newId(), action: { type: 'answer', questionId, response: choose('A') } }
    const send = (cookie: string, body: unknown) => call(path, { cookie, method: 'PATCH', body })
    const move = (position: number, expectedRevision: number) => ({ expectedRevision, mutationId: newId(), action: { type: 'move', position } })

    expect((await send(bob.cookie, answer)).status).toBe(404)
    expect((await send(alice.cookie, move(1, 0))).status).toBe(422)
    expect((await send(alice.cookie, { ...answer, action: { ...answer.action, questionId: questions[1]!.id } })).status).toBe(422)

    const identical = await Promise.all([send(alice.cookie, answer), send(other.cookie, answer)])
    const [first, second] = await Promise.all(identical.map(response => json(response)))
    expect(second).toEqual(first)
    const saved = first.attempt
    expect(saved).toMatchObject({ revision: 1, currentQuestion: { response: choose('A'), feedback: { correct: false, key: questions[0]!.item } } })
    const exported = await exportedAttempts(alice.cookie)
    expect(exported.find(row => row.id === started.id)!.answers).toEqual([{
      kind: 'answer', attemptId: started.id, position: 0, questionId, set, lesson: null, response: choose('A'),
      correct: false, answeredAt: expect.any(Number),
    }])

    const moves = await Promise.all([send(alice.cookie, move(1, 1)), send(other.cookie, move(1, 1))])
    expect(moves.map(response => response.status).sort()).toEqual([200, 409])
    const replay = await json(await send(alice.cookie, answer))
    expect(replay.attempt).toMatchObject({ revision: 2, currentQuestion: { position: 1, feedback: null } })
    expect(JSON.stringify(replay.attempt)).not.toMatch(new RegExp(`${questions[0]!.id}|${questions[3]!.id}`))
    expect((await json(await send(alice.cookie, move(0, 2)))).attempt.currentQuestion).toEqual(saved.currentQuestion)
  })

  it('rolls back an answer that fails to save', async () => {
    const alice = await learner()
    const { path, attempt } = await startAttempt(alice.cookie, (await sampleSet()).set)
    const answer = { type: 'answer', questionId: attempt.currentQuestion.question.id, response: choose('A') }
    await sql("CREATE TRIGGER simulate_write_failure BEFORE INSERT ON attempt_answers BEGIN SELECT RAISE(ABORT, 'test write failure'); END")
    const mutationId = newId()
    expect(await json(await command(alice.cookie, path, 0, answer, mutationId), 500)).toEqual({ error: 'internal_error' })
    expect((await json(await call(path, { cookie: alice.cookie }))).attempt).toMatchObject({ revision: 0, answered: 0 })
    await sql('DROP TRIGGER simulate_write_failure')
    expect((await json(await command(alice.cookie, path, 0, answer, mutationId))).attempt.revision).toBe(1)
  })

  it('grades every question type and reveals answers only after the attempt is finished', async () => {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    const { questions } = practice
    const alice = await learner()
    let { path, attempt } = await startAttempt(alice.cookie, { slug: practice.slug, version: 1 })
    expect(attempt.currentQuestion.question).toEqual({ id: questions[0]!.id, item: itemView(questions[0]!.item) })

    const selections = [choose('B'), choose('CA'), choose('B'), typed('ＯＨＭ。'), written(acceptedShortAnswer)]
    for (const [position, response] of selections.entries()) {
      const action = { type: 'answer', questionId: questions[position]!.id, response }
      const mutationId = newId()
      const revision = attempt.revision
      attempt = (await json(await command(alice.cookie, path, revision, action, mutationId))).attempt
      expect(attempt.currentQuestion.feedback.correct).toBe(position !== 0)
      if (position < selections.length - 1) {
        attempt = (await json(await command(alice.cookie, path, attempt.revision, { type: 'move', position: position + 1 }))).attempt
        continue
      }
      expect(attempt.currentQuestion.feedback.aiFeedback).toBe(defaultFeedback)
      const gradings = modelProvider.calls.length
      expect((await json(await command(alice.cookie, path, revision, action, mutationId))).attempt.revision).toBe(attempt.revision)
      expect(modelProvider.calls).toHaveLength(gradings)
    }
    const grader = JSON.parse(messageText(modelProvider.lastChat().body.messages[1]))
    expect(grader).toMatchObject({ referenceAnswer: 'A closed path is needed.', studentAnswer: acceptedShortAnswer, language: 'English' })

    const finished = await command(alice.cookie, path, attempt.revision, { type: 'finish' })
    expect(finished.headers.get('Cache-Control')).toBe('no-store')
    const completed = (await json(finished)).attempt
    expect(completed).toMatchObject({ answered: 5, correct: 4, currentQuestion: null, answeredPositions: [] })
    expect(completed).not.toHaveProperty('reviewQuestions')
    // The finished attempt's review is read in pages: its answered questions, each with its verdict.
    const reviewed = await reviewOf((await signedIn('alice')).cookie, path)
    expect(reviewed.map(item => item.question.id)).toEqual(questions.map(item => item.id))
    expect(reviewed[0]).toEqual({
      state: 'available',
      position: 0,
      question: { id: questions[0]!.id, item: itemView(questions[0]!.item) },
      lecture: null,
      response: choose('B'),
      feedback: { correct: false, key: questions[0]!.item },
    })
    expect(reviewed[4]!.feedback).toEqual({ correct: true, key: questions[4]!.item, aiFeedback: defaultFeedback })
    expect((await call(path, { cookie: staff.cookie })).status).toBe(404)
    expect((await call(`${path}/review`, { cookie: staff.cookie })).status).toBe(404)
  })

  it('shows only right or wrong without the answers grant, in feedback, reviews and the AI judgement', async () => {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    const alice = await learner('no-answers', ['practice.view', 'practice.submit', 'practice.explain'])
    const { path } = await startAttempt(alice.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(alice.cookie, path, practice.questions)
    const graded = (await json(await command(alice.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, response: written(acceptedShortAnswer) }))).attempt
    expect(graded.currentQuestion.feedback).toEqual({ correct: true, key: null })
    await expectStatus(command(alice.cookie, path, graded.revision, { type: 'finish' }), 200)
    expect((await reviewOf(alice.cookie, path)).map(entry => entry.feedback))
      .toEqual([false, true, true, true, true].map(correct => ({ correct, key: null })))
    const text = JSON.stringify([(await json(await call(path, { cookie: alice.cookie }))).attempt, await reviewOf(alice.cookie, path)])
    for (const secret of ['One path carries one current.', 'A closed path is needed.', defaultFeedback, '"correct":true,"text"']) expect(text).not.toContain(secret)
    // The Practice Tutor reads the key, so it needs the grant too.
    const calls = modelProvider.calls.length
    expect(await json(await explainPractice(alice.cookie, path, practice.questions[0]!.id), 403)).toEqual({ error: 'not_allowed' })
    expect(modelProvider.calls).toHaveLength(calls)

    // Granting it shows the key of the same answers.
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'practice.answers')", alice.id)
    const reviewed = await reviewOf(alice.cookie, path)
    expect(reviewed[0]!.feedback).toEqual({ correct: false, key: practice.questions[0]!.item })
    expect(reviewed[4]!.feedback!.aiFeedback).toBe(defaultFeedback)
  })

  it('requires the current view and submit permissions', async () => {
    const alice = await learner()
    const { path, attempt } = await startAttempt(alice.cookie, (await sampleSet()).set)
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'", alice.id)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(200)
    expect(await json(await command(alice.cookie, path, 0, { type: 'answer', questionId: attempt.currentQuestion.question.id, response: choose('A') }), 403))
      .toEqual({ error: 'not_allowed' })
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.view'", alice.id)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(403)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0].canOpen).toBe(false)
  })

  it('keeps exported answers when the collection is no longer available', async () => {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    const alice = await learner()
    const { path, id } = await startAttempt(alice.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(alice.cookie, path, practice.questions)
    await json(await command(alice.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, response: written(acceptedShortAnswer) }))
    const before = (await exportedAttempts(alice.cookie)).find(row => row.id === id)!
    expect(before.answers).toHaveLength(5)
    expect(before.answers.every((answer: object) => !('aiFeedback' in answer))).toBe(true)

    const restricted = await group(unique('Restricted readers'))
    expect((await manage(staff.cookie, `/collections/${practice.collection}`, 'PUT', {
      title: 'Practice collection', audience: 'groups', groupIds: [restricted], revision: 1,
    })).status).toBe(200)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0].canOpen).toBe(false)
    const [after] = await exportPages(alice.cookie)
    expect(after!.accountId).toBe(alice.id)
    const exported = (await exportedAttempts(alice.cookie)).find(row => row.id === id)!
    expect(exported.answers).toEqual(before.answers)
    expect(exported).not.toHaveProperty('collectionTitle')
  })
})

describe('group collections', () => {
  it('offer practice only to group members and keep each attempt on its release', async () => {
    const staff = await owner()
    const [alice, bob] = [await learner('alice'), await learner('bob')]
    const members = await group(unique('Trade learners'), [], [alice.id])
    const original = question()
    const practice = await publishedPractice(staff.cookie, [original], { groupIds: [members] })
    const offered = async (cookie: string) => (await json(await call(`${api}/catalog/sets`, { cookie }))).sets
      .filter((set: { slug: string }) => set.slug === practice.slug)
    expect(await offered(bob.cookie)).toEqual([])
    expect((await call(`${api}/practice/attempts/${newId()}`, { cookie: bob.cookie, method: 'PUT', body: { slug: practice.slug, version: 1 } })).status).toBe(404)
    const { path, attempt } = await startAttempt(alice.cookie, { slug: practice.slug, version: 1 })

    const draft = practiceSetSave({ collectionId: practice.collection, title: 'Practice set', revision: 0, questions: [{ ...original, item: { ...original.item, prompt: 'Corrected question' } }] })
    await expectStatus(manage(staff.cookie, `/practice-sets/${practice.slug}`, 'PUT', draft), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${practice.slug}/publish`, 'POST', { revision: 1 }), 200)
    expect((await offered(alice.cookie)).map((set: { version: number }) => set.version)).toEqual([2])
    expect((await json(await call(path, { cookie: alice.cookie }))).attempt.currentQuestion.question.item.prompt).toBe(original.item.prompt)

    await sql('DELETE FROM group_members WHERE user_id = ?', alice.id)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(404)
    expect((await command(alice.cookie, path, 0, { type: 'answer', questionId: original.id, response: choose('B') })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0]).toMatchObject({ id: attempt.id, canOpen: false })

    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', members, alice.id)
    await expectStatus(manage(staff.cookie, `/collections/${practice.collection}`, 'PATCH', { action: 'archive', revision: 1 }), 200)
    expect(await offered(alice.cookie)).toEqual([])
    // Archiving withdraws the collection's questions: the attempt stays in the learner's history and export, closed.
    expect((await call(path, { cookie: alice.cookie })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0]).toMatchObject({ id: attempt.id, canOpen: false })
    expect((await exportedAttempts(alice.cookie)).map(entry => entry.id)).toEqual([attempt.id])
    expect((await call(`${api}/practice/attempts/${newId()}`, { cookie: alice.cookie, method: 'PUT', body: { slug: practice.slug, version: 2 } })).status).toBe(404)
  })
})

// Practice writes recheck access in the batch that commits them, and after inference for a graded answer; the access tests
// cover the states that decide it.
describe('practice writes recheck access when they commit', () => {
  it('an answer does not commit after the learner loses a grant', async () => {
    const alice = await learner('write-race')
    const repository = new PracticeRepository(scopeOf(alice))
    const { set } = await sampleSet()
    const id = newId()
    await repository.start(id, newId(), { ...set, ...sequential })
    const attempt = (await repository.load(id))!
    const store = {
      load: repository.load.bind(repository),
      receipt: repository.receipt.bind(repository),
      gradingKey: repository.gradingKey.bind(repository),
      commit: async (...args: Parameters<PracticeRepository['commit']>) => {
        await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'", alice.id)
        return repository.commit(...args)
      },
    }
    if (attempt.currentQuestion?.state !== 'available') throw new Error('Expected current question')
    const action = { type: 'answer' as const, questionId: attempt.currentQuestion.question.id, response: choose('A') }
    const result = await applyCommand(store, id, { expectedRevision: 0, mutationId: newId(), action }, () => {
      throw new Error('unexpected AI grading')
    })
    expect(result.status).toBe(409)
    expect(await env.DB.prepare(`SELECT revision,
      (SELECT COUNT(*) FROM attempt_answers WHERE attempt_id = ?1) AS answers,
      (SELECT COUNT(*) FROM attempt_mutations WHERE attempt_id = ?1) AS receipts
      FROM attempts WHERE id = ?1`).bind(id).first()).toEqual({ revision: 0, answers: 0, receipts: 0 })
  })

  it('the grade of a short answer is not saved after the learner loses access during inference', async () => {
    const staff = await owner()
    const alice = await learner()
    const members = await group(unique('Graded learners'), [], [alice.id])
    const practice = await publishedPractice(staff.cookie, mixedQuestions(), { groupIds: [members] })
    const { path, id } = await startAttempt(alice.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(alice.cookie, path, practice.questions)
    modelProvider.duringNextInference(() => sql('DELETE FROM group_members WHERE user_id = ?', alice.id))
    const response = await command(alice.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, response: written(acceptedShortAnswer) })
    expect(await json(response, 404)).toEqual({ error: 'attempt_not_found' })
    expect(await env.DB.prepare('SELECT revision, (SELECT COUNT(*) FROM attempt_answers WHERE attempt_id = ?1) AS answers FROM attempts WHERE id = ?1')
      .bind(id).first()).toEqual({ revision, answers: 4 })
  })
})
