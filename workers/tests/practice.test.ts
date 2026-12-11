import { messageText } from './helpers/completion'
import { seedModelProfile } from './helpers/ai'
import { acceptedShortAnswer, modelProvider } from './helpers/model-provider'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@testready/shared'
import { applyCommand } from '../src/practice/attempts'
import { PracticeRepository } from '../src/practice/repository'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { learningFixture } from './helpers/learning'
import { constructionElectrician, electricianQuestions } from '../scripts/catalog/construction-electrician'
import {
  command, group, mixedQuestions, owner, publishedPractice, question, reachShortAnswer, signedIn, sql, startAttempt, tokenDigest, unique,
} from './helpers/fixtures'

const practising = ['practice.view', 'practice.submit']
const sequential = { lectureId: null, mode: 'sequential' as const, count: null }
/** The id of a question of the seeded practice set, by its key. */
const seeded = (key: string) => electricianQuestions.find(question => question.key === key)!.id
const learner = (subject = 'alice', permissions = practising) => signedIn(subject, { permissions })

async function sampleSet(cookie: string) {
  const { sets } = await json(await call(`${api}/catalog/sets`, { cookie }))
  // The sample catalog has one practice set in the site's single content language; other tests add their own sets.
  expect(sets.filter((set: { slug: string }) => set.slug === constructionElectrician.slug)).toEqual([{
    slug: constructionElectrician.slug, version: 1, title: 'Construction Electrician', collectionTitle: 'Construction Electrician',
    questionCount: 4, requiresAiGrading: false, mistakeCount: 0,
  }])
  return { slug: constructionElectrician.slug, version: 1 }
}

beforeEach(() => seedModelProfile())

describe('practice attempts', () => {
  it('shows only the current question, without answers, to its owner', async () => {
    const [alice, bob] = [await learner('alice'), await learner('bob')]
    const response = await call(`${api}/practice/attempts/${newId()}`, { cookie: alice.cookie, method: 'PUT', body: await sampleSet(alice.cookie) })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const { attempt } = await json(response)
    expect(attempt).toMatchObject({ revision: 0, currentQuestion: { position: 0, feedback: null } })
    expect(attempt.set).toEqual({ slug: constructionElectrician.slug, version: 1 })
    expect(attempt).toMatchObject({ title: 'Construction Electrician', questionCount: 4, exam: null })
    expect(attempt).not.toHaveProperty('questions')
    expect(attempt).not.toHaveProperty('reviewQuestions')
    expect(attempt.currentQuestion.question).not.toHaveProperty('answer')
    expect(JSON.stringify(attempt)).not.toMatch(new RegExp(`${seeded('parallel-resistance')}|${seeded('transformer-ratio')}`))

    const path = `${api}/practice/attempts/${attempt.id}`
    expect((await call(path, { cookie: bob.cookie })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: bob.cookie }))).attempts).toEqual([])
    expect((await json(await call(`${api}/practice/export`, { cookie: bob.cookie }))).attempts).toEqual([])
    const resumed = await signedIn('alice')
    expect((await json(await call(path, { cookie: resumed.cookie }))).attempt).toEqual(attempt)
  })

  it('applies commands against the expected revision and replays a repeated mutation', async () => {
    const alice = await learner()
    const other = await signedIn('alice')
    const bob = await learner('bob')
    const { path, attempt: started } = await startAttempt(alice.cookie, await sampleSet(alice.cookie))
    const questionId = started.currentQuestion.question.id
    const answer = { expectedRevision: 0, mutationId: newId(), action: { type: 'answer', questionId, option: 'A' } }
    const send = (cookie: string, body: unknown) => call(path, { cookie, method: 'PATCH', body })
    const move = (position: number, expectedRevision: number) => ({ expectedRevision, mutationId: newId(), action: { type: 'move', position } })

    expect((await send(bob.cookie, answer)).status).toBe(404)
    expect((await send(alice.cookie, move(1, 0))).status).toBe(422)
    expect((await send(alice.cookie, { ...answer, action: { ...answer.action, questionId: seeded('parallel-resistance') } })).status).toBe(422)

    const identical = await Promise.all([send(alice.cookie, answer), send(other.cookie, answer)])
    const [first, second] = await Promise.all(identical.map(response => json(response)))
    expect(second).toEqual(first)
    const saved = first.attempt
    expect(saved).toMatchObject({ revision: 1, currentQuestion: { feedback: { correct: false, answer: 'B' } } })
    const exported = await json(await call(`${api}/practice/export`, { cookie: alice.cookie }))
    expect(exported.attempts[0].answers).toEqual([{ questionId, selected: 'A', correct: 0 }])

    const moves = await Promise.all([send(alice.cookie, move(1, 1)), send(other.cookie, move(1, 1))])
    expect(moves.map(response => response.status).sort()).toEqual([200, 409])
    const replay = await json(await send(alice.cookie, answer))
    expect(replay.attempt).toMatchObject({ revision: 2, currentQuestion: { position: 1, feedback: null } })
    expect(JSON.stringify(replay.attempt)).not.toMatch(new RegExp(`${seeded('dc-current')}|${seeded('transformer-ratio')}`))
    expect((await json(await send(alice.cookie, move(0, 2)))).attempt.currentQuestion).toEqual(saved.currentQuestion)
  })

  it('rolls back an answer that fails to save', async () => {
    const alice = await learner()
    const { path, attempt } = await startAttempt(alice.cookie, await sampleSet(alice.cookie))
    const answer = { type: 'answer', questionId: attempt.currentQuestion.question.id, option: 'A' }
    await sql("CREATE TRIGGER simulate_write_failure BEFORE INSERT ON practice_answers BEGIN SELECT RAISE(ABORT, 'test write failure'); END")
    const mutationId = newId()
    expect(await json(await command(alice.cookie, path, 0, answer, mutationId), 500)).toEqual({ error: 'internal_error' })
    expect((await json(await call(path, { cookie: alice.cookie }))).attempt).toMatchObject({ revision: 0, answered: 0 })
    await sql('DROP TRIGGER simulate_write_failure')
    expect((await json(await command(alice.cookie, path, 0, answer, mutationId))).attempt.revision).toBe(1)
  })

  it('grades every question type and reveals answers only after the attempt is finished', async () => {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const { questions } = practice
    expect(questions.map(item => item.type)).toEqual(['single_choice', 'multi_choice', 'true_false', 'fill_blank', 'short_answer'])
    expect(questions[1]!.answer).toBe('AC')
    expect(questions[2]!.options).toEqual([])
    const alice = await learner()
    let { path, attempt } = await startAttempt(alice.cookie, { slug: practice.resource, version: 1 })
    expect(Object.keys(attempt.currentQuestion.question)).toEqual(['id', 'type', 'stem', 'options'])

    const selections = ['B', 'CA', 'B', 'ＯＨＭ。', acceptedShortAnswer]
    for (const [position, option] of selections.entries()) {
      const action = { type: 'answer', questionId: questions[position]!.id, option }
      const mutationId = newId()
      const revision = attempt.revision
      attempt = (await json(await command(alice.cookie, path, revision, action, mutationId))).attempt
      expect(attempt.currentQuestion.feedback.correct).toBe(position !== 0)
      if (position < selections.length - 1) {
        attempt = (await json(await command(alice.cookie, path, attempt.revision, { type: 'move', position: position + 1 }))).attempt
        continue
      }
      expect(attempt.currentQuestion.feedback.aiFeedback).toBe('Both describe a closed circuit.')
      const gradings = modelProvider.calls.length
      expect((await json(await command(alice.cookie, path, revision, action, mutationId))).attempt.revision).toBe(attempt.revision)
      expect(modelProvider.calls).toHaveLength(gradings)
    }
    const grader = JSON.parse(messageText(modelProvider.lastChat().body.messages[1]))
    expect(grader).toMatchObject({ referenceAnswer: 'A closed path is needed.', studentAnswer: acceptedShortAnswer, language: 'English' })

    const finished = await command(alice.cookie, path, attempt.revision, { type: 'finish' })
    expect(finished.headers.get('Cache-Control')).toBe('no-store')
    const completed = (await json(finished)).attempt
    expect(completed).toMatchObject({ correct: 4, currentQuestion: null, missedPositions: [0] })
    // The finished attempt comes back with its answered questions, as a later read does.
    const { attempt: reviewed } = await json(await call(path, { cookie: (await signedIn('alice')).cookie }))
    expect(completed.reviewQuestions).toEqual(reviewed.reviewQuestions)
    expect(reviewed.reviewQuestions.map((item: { question: { id: string } }) => item.question.id)).toEqual(questions.map(item => item.id))
    expect(reviewed.reviewQuestions[0]).toEqual({
      position: 0,
      question: { id: questions[0]!.id, stem: questions[0]!.stem, type: 'single_choice', options: questions[0]!.options },
      selected: 'B',
      feedback: { correct: false, answer: questions[0]!.answer, analysis: questions[0]!.analysis },
    })
    expect((await call(path, { cookie: staff.cookie })).status).toBe(404)
  })

  it('requires the current view and submit permissions', async () => {
    const alice = await learner()
    const { path, attempt } = await startAttempt(alice.cookie, await sampleSet(alice.cookie))
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'", alice.id)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(200)
    expect(await json(await command(alice.cookie, path, 0, { type: 'answer', questionId: attempt.currentQuestion.question.id, option: 'A' }), 403))
      .toEqual({ error: 'not_allowed' })
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.view'", alice.id)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(403)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0].canOpen).toBe(false)
  })

  it('keeps exported answers when the collection is no longer available', async () => {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const alice = await learner()
    const { path, id } = await startAttempt(alice.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(alice.cookie, path, practice.questions)
    await json(await command(alice.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, option: acceptedShortAnswer }))
    const before = (await json(await call(`${api}/practice/export`, { cookie: alice.cookie }))).attempts.find((row: { id: string }) => row.id === id)
    expect(before.answers).toHaveLength(5)
    expect(before.answers.every((answer: object) => !('aiFeedback' in answer))).toBe(true)

    const restricted = await group(unique('Restricted readers'))
    expect((await manage(staff.cookie, `/collections/${practice.collection}`, 'PUT', {
      title: 'Practice collection', audience: 'groups', groupIds: [restricted], revision: 1,
    })).status).toBe(200)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0].canOpen).toBe(false)
    const after = await json(await call(`${api}/practice/export`, { cookie: alice.cookie }))
    expect(after.accountId).toBe(alice.id)
    const exported = after.attempts.find((row: { id: string }) => row.id === id)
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
      .filter((set: { slug: string }) => set.slug === practice.resource)
    expect(await offered(bob.cookie)).toEqual([])
    expect((await call(`${api}/practice/attempts/${newId()}`, { cookie: bob.cookie, method: 'PUT', body: { slug: practice.resource, version: 1 } })).status).toBe(404)
    const { path, attempt } = await startAttempt(alice.cookie, { slug: practice.resource, version: 1 })

    const draft = { collectionId: practice.collection, title: 'Practice set', revision: 0, questions: [{ ...original, stem: 'Corrected question' }] }
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}`, 'PUT', draft), 200)
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}/publish`, 'POST', { revision: 1 }), 200)
    expect((await offered(alice.cookie)).map((set: { version: number }) => set.version)).toEqual([2])
    expect((await json(await call(path, { cookie: alice.cookie }))).attempt.currentQuestion.question.stem).toBe(original.stem)

    await sql('DELETE FROM group_members WHERE user_id = ?', alice.id)
    expect((await call(path, { cookie: alice.cookie })).status).toBe(404)
    expect((await command(alice.cookie, path, 0, { type: 'answer', questionId: original.id, option: 'B' })).status).toBe(404)
    expect((await json(await call(`${api}/practice/attempts`, { cookie: alice.cookie }))).attempts[0]).toMatchObject({ id: attempt.id, canOpen: false })

    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', members, alice.id)
    await expectStatus(manage(staff.cookie, `/collections/${practice.collection}`, 'PATCH', { action: 'archive', revision: 1 }), 200)
    expect(await offered(alice.cookie)).toEqual([])
    expect((await call(path, { cookie: alice.cookie })).status).toBe(200)
    expect((await call(`${api}/practice/attempts/${newId()}`, { cookie: alice.cookie, method: 'PUT', body: { slug: practice.resource, version: 2 } })).status).toBe(404)
  })
})

describe('practice writes recheck access when they commit', () => {
  async function racingLearner() {
    const learnerAccount = await learner('write-race', [])
    const other = await signedIn('other-account')
    const raceGroup = await group(unique('Write race group'), [], [learnerAccount.id])
    const digest = await tokenDigest(learnerAccount.token)
    const repository = new PracticeRepository({ db: env.DB, actor: learnerAccount.id, session: tokenDigest(learnerAccount.token) })
    const set = await sampleSet((await learner('catalog-reader')).cookie)
    return { ...learnerAccount, other, raceGroup, digest, repository, set }
  }

  type Race = Awaited<ReturnType<typeof racingLearner>>
  const grant = (race: Race, direct: string[], groupPolicy: string[] = []) => env.DB.batch([
    env.DB.prepare('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)').bind(race.id, JSON.stringify(direct)),
    env.DB.prepare('UPDATE learner_groups SET permissions = ? WHERE id = ?').bind(JSON.stringify(groupPolicy), race.raceGroup),
  ])

  it.each([
    { name: 'direct view grant', direct: practising, readable: false, revoke: (race: Race) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.view'", race.id) },
    { name: 'direct submit grant', direct: practising, readable: true, revoke: (race: Race) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'", race.id) },
    { name: 'group policy', direct: ['practice.view'], group: ['practice.submit'], readable: true, revoke: (race: Race) => sql("UPDATE learner_groups SET permissions = '[]' WHERE id = ?", race.raceGroup) },
    { name: 'group membership', direct: ['practice.view'], group: ['practice.submit'], readable: true, revoke: (race: Race) => sql('DELETE FROM group_members WHERE user_id = ?', race.id) },
    { name: 'active account', direct: practising, readable: false, revoke: (race: Race) => sql("UPDATE users SET status = 'suspended' WHERE id = ?", race.id) },
    { name: 'session', direct: practising, readable: false, revoke: (race: Race) => sql('DELETE FROM sessions WHERE token_digest = ?', race.digest) },
    { name: 'unexpired session', direct: practising, readable: false, revoke: (race: Race) => sql('UPDATE sessions SET expires_at = ? WHERE token_digest = ?', Date.now() - 1, race.digest) },
    { name: 'session owner', direct: practising, readable: false, revoke: (race: Race) => sql('UPDATE sessions SET user_id = ? WHERE token_digest = ?', race.other.id, race.digest) },
  ])('an answer does not commit after losing the $name', async ({ direct, group: groupPolicy, readable, revoke }) => {
    const race = await racingLearner()
    await grant(race, direct, groupPolicy)
    const id = newId()
    await race.repository.start(id, race.set, sequential)
    const attempt = (await race.repository.load(id))!
    const store = {
      load: race.repository.load.bind(race.repository),
      receipt: race.repository.receipt.bind(race.repository),
      answerKey: race.repository.answerKey.bind(race.repository),
      commit: async (...args: Parameters<PracticeRepository['commit']>) => {
        await revoke(race)
        return race.repository.commit(...args)
      },
    }
    const action = { type: 'answer' as const, questionId: attempt.currentQuestion!.question.id, option: 'A' }
    const result = await applyCommand(store, id, { expectedRevision: 0, mutationId: newId(), action }, () => {
      throw new Error('unexpected AI grading')
    })
    expect(result.status).toBe(readable ? 409 : 404)
    if (!readable) expect(result).not.toHaveProperty('attempt')
    const started = newId()
    await race.repository.start(started, race.set, sequential)
    expect(await env.DB.prepare('SELECT id FROM practice_attempts WHERE id = ?').bind(started).first()).toBeNull()
    expect(await env.DB.prepare(`SELECT revision,
      (SELECT COUNT(*) FROM practice_answers WHERE attempt_id = ?1) AS answers,
      (SELECT COUNT(*) FROM attempt_mutations WHERE attempt_id = ?1) AS receipts
      FROM practice_attempts WHERE id = ?1`).bind(id).first()).toEqual({ revision: 0, answers: 0, receipts: 0 })
  })

  it('accepts permissions inherited from a group or the owner role, and stops when the role is removed', async () => {
    const race = await racingLearner()
    await grant(race, [], practising)
    const groupOnly = newId()
    await race.repository.start(groupOnly, race.set, sequential)
    expect(await race.repository.load(groupOnly)).not.toBeNull()
    expect(await race.repository.commit(groupOnly, 0, newId(), 'digest', { position: 1, status: 'in_progress' })).toBe(true)

    await sql("UPDATE learner_groups SET permissions = '[]' WHERE id = ?", race.raceGroup)
    await sql("UPDATE users SET role = 'owner' WHERE id = ?", race.id)
    const owned = newId()
    await race.repository.start(owned, race.set, sequential)
    expect(await race.repository.commit(owned, 0, newId(), 'digest', { position: 1, status: 'in_progress' })).toBe(true)
    await sql("UPDATE users SET role = 'learner' WHERE id = ?", race.id)
    expect(await race.repository.commit(owned, 1, newId(), 'digest', { position: 0, status: 'in_progress' })).toBe(false)
  })
})

describe('short-answer grading rechecks access after inference', () => {
  interface Grading { learner: string; collection: string }

  it.each([
    { name: 'submit permission', status: 403, change: ({ learner }: Grading) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'", learner) },
    { name: 'view permission', status: 403, change: ({ learner }: Grading) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.view'", learner) },
    { name: 'session', status: 401, change: ({ learner }: Grading) => sql('DELETE FROM sessions WHERE user_id = ?', learner) },
    { name: 'collection publication', status: 404, change: ({ collection }: Grading) => sql('UPDATE collections SET published_at = NULL WHERE id = ?', collection) },
    { name: 'group membership', status: 404, change: ({ learner }: Grading) => sql('DELETE FROM group_members WHERE user_id = ?', learner) },
  ])('does not save the grade after losing the $name', async ({ status, change }) => {
    const staff = await owner()
    const alice = await learner()
    const members = await group(unique('Graded learners'), [], [alice.id])
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie), { groupIds: [members] })
    const { path, id } = await startAttempt(alice.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(alice.cookie, path, practice.questions)
    modelProvider.duringNextInference(() => change({ learner: alice.id, collection: practice.collection }))
    const response = await command(alice.cookie, path, revision, { type: 'answer', questionId: practice.questions[4]!.id, option: acceptedShortAnswer })
    const expected = { 401: 'sign_in_required', 403: 'not_allowed', 404: 'attempt_not_found' }[status]
    expect(await json(response, status)).toEqual({ error: expected })
    expect(await env.DB.prepare('SELECT revision, (SELECT COUNT(*) FROM practice_answers WHERE attempt_id = ?1) AS answers FROM practice_attempts WHERE id = ?1')
      .bind(id).first()).toEqual({ revision, answers: 4 })
  })
})

describe('lecture checkpoints in practice', () => {
  it('start at the release the lecture was published with after a newer release, while other attempts start at the newest', async () => {
    const { staff, reader, practice, lectureId, publishAll } = await learningFixture()
    await publishAll()
    await sql('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)', reader.id, JSON.stringify(practising))
    const [first, ...rest] = practice.questions
    const draft = { collectionId: practice.collection, title: 'Practice set', revision: 0, questions: [{ ...first!, stem: 'Revised question' }, ...rest] }
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}`, 'PUT', draft), 200)
    await expectStatus(manage(staff.cookie, `/resources/${practice.resource}/publish`, 'POST', { revision: 1 }), 200)

    const start = (version: number, lecture?: string) => call(`${api}/practice/attempts/${newId()}`,
      { cookie: reader.cookie, method: 'PUT', body: { slug: practice.resource, version, ...(lecture && { lectureId: lecture }) } })
    const pinned = (await json(await start(1, lectureId))).attempt
    expect(pinned).toMatchObject({ set: { version: 1 }, questionCount: 1, lecture: { id: lectureId } })
    expect(pinned.currentQuestion.question.stem).toBe(first!.stem)
    // The checkpoint is the lecture's own release: not the newer one, and not the old one without the lecture.
    expect((await start(2, lectureId)).status).toBe(404)
    expect((await start(1)).status).toBe(404)
    expect((await json(await start(2))).attempt.set.version).toBe(2)
  })
})
