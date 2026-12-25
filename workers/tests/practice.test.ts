import { itemView, newId, pageLimits, type AttemptCommand, type ItemPage, type LearnerSet } from '@testready/shared'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { Waiting } from '../src/learning/study/waiting'
import { applyCommand } from '../src/practice/attempts'
import { PracticeOffers } from '../src/practice/offers'
import { Attempts } from '../src/practice/repository'
import { expectStatus, json } from './helpers/api'
import { choose, count, mixedQuestions, sql, typed } from './helpers/fixtures'
import { organization, sessionDigestOf, type TestMember, type TestOrganization } from './helpers/organizations'
import { choices, practising, publishSet, shown } from './helpers/practice'

const revoke = (org: TestOrganization, who: TestMember, role: string, scope = org.id) =>
  sql('DELETE FROM role_assignments WHERE organization_id = ? AND principal_id = ? AND role_id = ? AND scope_id = ?', org.id, who.id, role, scope)
/** Gives `who` a role at `set` that shows its questions and lets nobody answer them. */
async function giveView(org: TestOrganization, who: TestMember, set: string) {
  const role = `viewer-${org.id}`
  await sql("INSERT INTO roles (id, organization_id, name, kind) VALUES (?, ?, 'Viewer', 'general')", role, org.id)
  await sql("INSERT INTO role_permissions (role_id, permission) VALUES (?, 'practice.view')", role)
  await org.give(who.id, role, set)
}
const inOrder = (setId: string, more: { count?: number } = {}) => ({ kind: 'set' as const, setId, mode: 'sequential' as const, ...more })

/** An open collection with a practice set of `questions`, and a learner of the organization. */
async function practiceFixture(questions = choices(4)) {
  const org = await organization()
  const collection = await org.collection('Physics')
  await org.open(collection)
  const set = await publishSet(org, collection, questions, { title: 'Circuits' })
  const learner = await org.member('Alice', 'learner')
  return { org, collection, set, questions, learner, alice: practising(org, learner) }
}
const setOf = async (who: ReturnType<typeof practising>, id: string) => (await who.sets()).find(set => set.id === id)

describe('practising a set', () => {
  it('shows one question at a time without its key, to its learner alone', async () => {
    const { org, collection, set, questions, alice, learner } = await practiceFixture()
    const offered = { id: set, title: 'Circuits', collection: { id: collection, title: 'Physics' }, questionCount: 4, requiresAiGrading: false, mistakeCount: 0, running: null, can: { practise: true }, locked: null }
    expect(await alice.sets()).toEqual([offered])
    const id = newId()
    const response = await alice.tryStart(inOrder(set), id)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const { attempt } = await json(response)
    expect(attempt).toEqual({
      id, title: 'Circuits', source: { kind: 'set', set: { setId: set, version: 1 }, mode: 'sequential' }, questionCount: 4, status: 'in_progress', position: 0, answered: 0, correct: 0, updatedAt: expect.any(Number),
      canOpen: true, revision: 0, answeredPositions: [], wrongPositions: [], can: { answer: true },
      currentQuestion: { state: 'available', position: 0, question: { id: questions[0]!.id, item: itemView(questions[0]!.item) }, lecture: null, response: null, feedback: null },
    })
    // The set's own page offers to go on with it.
    expect((await json(await org.call(learner, `/practice/sets/${set}`))).set).toEqual({ ...offered, running: { id, answered: 0, questionCount: 4 } })

    const bob = await org.member('Bob', 'learner')
    expect((await practising(org, bob).read(id)).status).toBe(404)
    expect((await practising(org, bob).send(id, 0, { type: 'finish' })).status).toBe(404)
    expect((await org.call(bob, `/practice/attempts/${id}/review`)).status).toBe(404)
    expect(await practising(org, bob).history()).toEqual([])
    // The same id is Bob's to use: attempts belong to their member.
    expect((await practising(org, bob).start(inOrder(set), id)).answered).toBe(0)
  })

  it('goes to any question, answers each once, and ends when the learner says', async () => {
    const { set, questions, alice } = await practiceFixture()
    let attempt = await alice.start(inOrder(set))
    attempt = await alice.move(attempt, 2)
    attempt = await alice.answer(attempt, 'A')
    expect(shown(attempt.currentQuestion)).toMatchObject({ position: 2, response: choose('A'), feedback: { correct: false, key: questions[2]!.item } })
    // Its verdict has been seen, so the answer stands.
    await expectStatus(alice.send(attempt.id, attempt.revision, { type: 'answer', questionId: questions[2]!.id, response: choose('B') }), 422)
    await expectStatus(alice.send(attempt.id, attempt.revision, { type: 'move', position: 4 }), 422)
    attempt = await alice.move(attempt, 0)
    // The question named must be the one the attempt is at, and the response one that answers it.
    await expectStatus(alice.send(attempt.id, attempt.revision, { type: 'answer', questionId: questions[1]!.id, response: choose('B') }), 422)
    await expectStatus(alice.send(attempt.id, attempt.revision, { type: 'answer', questionId: questions[0]!.id, response: typed('B') }), 422)
    attempt = await alice.answer(attempt, 'B')
    expect(attempt).toMatchObject({ answered: 2, correct: 1, answeredPositions: [0, 2], wrongPositions: [2] })
    attempt = await alice.finish(attempt)
    expect(attempt).toMatchObject({ status: 'completed', currentQuestion: null, can: { answer: false } })
    // The review goes over what was answered.
    expect((await alice.review(attempt.id)).map(slot => [slot.position, shown(slot).feedback?.correct])).toEqual([[0, true], [2, false]])
    expect(await json(await alice.send(attempt.id, attempt.revision, { type: 'move', position: 1 }), 409)).toMatchObject({ error: 'attempt_conflict', current: { status: 'completed' } })
    expect((await setOf(alice, set))!.running).toBeNull()
  })

  it('applies a command once, however often and from wherever it arrives', async () => {
    const { org, set, questions, learner, alice } = await practiceFixture()
    const { id } = await alice.start(inOrder(set))
    const answer = { expectedRevision: 0, mutationId: newId(), action: { type: 'answer', questionId: questions[0]!.id, response: choose('A') } } satisfies AttemptCommand
    const send = (body: AttemptCommand) => org.call(learner, `/practice/attempts/${id}`, 'PATCH', body)
    const [first, second] = await Promise.all((await Promise.all([send(answer), send(answer)])).map(response => json(response)))
    expect(second).toEqual(first)
    expect(first.attempt).toMatchObject({ revision: 1, answered: 1 })
    const moves = await Promise.all([1, 1].map(position => send({ expectedRevision: 1, mutationId: newId(), action: { type: 'move', position } })))
    expect(moves.map(response => response.status).sort()).toEqual([200, 409])
    // Sent again later it still changes nothing, and answers the attempt as it is now.
    expect((await json(await send(answer))).attempt).toMatchObject({ revision: 2, position: 1 })
    // Its id used for something else is a conflict, with the attempt as it is.
    expect(await json(await send({ ...answer, expectedRevision: 2 }), 409)).toMatchObject({ error: 'attempt_conflict', current: { revision: 2 } })
    expect(await count('SELECT COUNT(*) AS count FROM attempt_answers WHERE attempt_id = ?', id)).toBe(1)
  })

  it('grades every kind of question, and saves none that fails to be written', async () => {
    const { set, questions, alice } = await practiceFixture(mixedQuestions())
    expect((await setOf(alice, set))!.requiresAiGrading).toBe(true)
    let attempt = await alice.start(inOrder(set))
    await sql("CREATE TRIGGER refuse_answers BEFORE INSERT ON attempt_answers BEGIN SELECT RAISE(ABORT, 'refused'); END")
    try { expect((await alice.send(attempt.id, 0, { type: 'answer', questionId: questions[0]!.id, response: choose('B') })).status).toBe(500) } finally { await sql('DROP TRIGGER refuse_answers') }
    expect((await json(await alice.read(attempt.id))).attempt).toMatchObject({ revision: 0, answered: 0 })
    for (const [position, [response, correct]] of ([[choose('B'), false], [choose('CA'), true], [choose('B'), true], [typed('ＯＨＭ。'), true]] as const).entries()) {
      attempt = await alice.answer(await alice.move(attempt, position), response)
      expect(shown(attempt.currentQuestion).feedback).toEqual({ correct, key: questions[position]!.item })
    }
  })

  it('draws at random, asks at most what was asked for, and starts once', async () => {
    const { set, questions, alice } = await practiceFixture(choices(12))
    const random = (count?: number) => ({ kind: 'set' as const, setId: set, mode: 'random' as const, ...count && { count } })
    const id = newId()
    expect(await alice.start(random(5), id)).toMatchObject({ questionCount: 5, source: { mode: 'random' } })
    expect((await alice.start(random(5), id)).id).toBe(id)
    // Its id names that start and no other.
    expect(await json(await alice.tryStart(random(6), id), 409)).toMatchObject({ error: 'attempt_conflict', current: { id } })
    expect(await Promise.all([random(50), random(), inOrder(set, { count: 3 })].map(async start => (await alice.start(start)).questionCount))).toEqual([12, 12, 3])
    const drawn = (await env.DB.prepare('SELECT question_id AS id FROM attempt_items WHERE attempt_id = ?').bind(id).all<{ id: string }>()).results.map(row => row.id)
    expect(new Set(drawn).size).toBe(5)
    expect(questions.map(entry => entry.id)).toEqual(expect.arrayContaining(drawn))
    for (const start of [{ ...random(), count: 0 }, { kind: 'set', setId: set }, { kind: 'set', setId: set, mode: 'shuffled' }, { setId: set, mode: 'random' }]) await expectStatus(alice.tryStart(start as never), 400)
  })

  it('asks again what was last answered wrong, whichever attempt that was in', async () => {
    const { org, collection, set, questions, alice } = await practiceFixture()
    const mistakes = { kind: 'set' as const, setId: set, mode: 'mistakes' as const }
    const missed = async () => (await setOf(alice, set))!.mistakeCount
    expect(await json(await alice.tryStart(mistakes), 409)).toEqual({ error: 'no_mistakes' })
    let [earlier, later] = [await alice.start(inOrder(set)), await alice.start(inOrder(set))]
    later = await alice.answer(await alice.move(await alice.answer(later, 'A'), 2), 'A')
    expect(await missed()).toBe(2)
    // The latest answer counts, even in an attempt begun before.
    earlier = await alice.answer(earlier, 'B')
    expect(await missed()).toBe(1)
    const retry = await alice.start(mistakes)
    expect(retry).toMatchObject({ questionCount: 1, currentQuestion: { question: { id: questions[2]!.id } } })
    await alice.answer(retry, 'B')
    expect(await missed()).toBe(0)
    // A question the newest release no longer asks is no longer a mistake to practise.
    await alice.answer(await alice.start(inOrder(set)), 'A')
    expect(await missed()).toBe(1)
    const shorter = await json(await org.call(org.owner, `/practice-sets/${set}`, 'PUT', { collectionId: collection, title: 'Circuits', examOnly: false, questions: [], moved: [], removed: [questions[0]!.id], revision: 0 }))
    await expectStatus(org.call(org.owner, `/practice-sets/${set}/publication`, 'PUT', { revision: shorter.practiceSet.revision }), 200)
    expect([await missed(), (await json(await alice.tryStart(mistakes), 409)).error]).toEqual([0, 'no_mistakes'])
    // An attempt keeps the release it began at.
    expect(shown((await json(await alice.read(earlier.id))).attempt.currentQuestion).question.id).toBe(questions[0]!.id)
  })
})

describe('who may practise', () => {
  it('shows the key and explanation only with practice.answers', async () => {
    const { org, set, questions } = await practiceFixture()
    const who = await org.member('No answers', 'practice-learner')
    const them = practising(org, who)
    let attempt = await them.answer(await them.start(inOrder(set)), 'A')
    expect(shown(attempt.currentQuestion).feedback).toEqual({ correct: false, key: null })
    await sql("UPDATE attempt_answers SET ai_feedback = 'Judged so.' WHERE attempt_id = ?", attempt.id)
    attempt = await them.finish(attempt)
    expect(JSON.stringify([attempt, await them.review(attempt.id)])).not.toMatch(/Explanation|Judged so|"correct":true/)
    await org.give(who.id, 'learner', set)
    expect(shown((await them.review(attempt.id))[0]!).feedback).toEqual({ correct: false, key: questions[0]!.item, aiFeedback: 'Judged so.' })
  })

  it('offers a set where a role reaches it, lists it as locked to those who may only know of it, and hides it from others', async () => {
    const { org, collection, set } = await practiceFixture()
    const other = await publishSet(org, collection, choices(1), { title: 'Antennas' })
    await expectStatus(org.call(org.owner, `/collections/${collection}/access-note`, 'PUT', { accessNote: 'Ask us.', revision: 0 }), 200)
    const [preview, stranger] = [await org.member('Preview'), await org.member('Stranger')]
    const them = practising(org, preview)
    await sql("INSERT INTO roles (id, organization_id, name, kind) VALUES (?, ?, 'Finder', 'general')", `finder-${org.id}`, org.id)
    await sql("INSERT INTO role_permissions (role_id, permission) VALUES (?, 'content.discover')", `finder-${org.id}`)
    await org.give(preview.id, `finder-${org.id}`, collection)
    await org.letIn(preview.id, set)
    // What they can practise comes before what is locked.
    expect((await them.sets()).map(entry => [entry.id, entry.can.practise, entry.locked])).toEqual([[set, true, null], [other, false, { note: 'Ask us.' }]])
    await expectStatus(them.tryStart(inOrder(set)), 200)
    expect(await json(await them.tryStart(inOrder(other)), 403)).toEqual({ error: 'not_allowed' })
    expect(await practising(org, stranger).sets()).toEqual([])
    await expectStatus(practising(org, stranger).tryStart(inOrder(set)), 404)
    await expectStatus(org.call(stranger, `/practice/sets/${set}`), 404)
  })

  it('keeps an attempt in its learner\'s history once the set no longer opens, and opens it again when it does', async () => {
    const { org, collection, set, questions, learner, alice } = await practiceFixture()
    const attempt = await alice.start(inOrder(set))
    const closed = async () => {
      expect((await alice.read(attempt.id)).status).toBe(404)
      expect((await alice.send(attempt.id, 0, { type: 'answer', questionId: questions[0]!.id, response: choose('A') })).status).toBe(404)
      expect(await alice.sets()).toEqual([])
      await expectStatus(alice.tryStart(inOrder(set)), 404)
      expect(await alice.history()).toEqual([expect.objectContaining({ id: attempt.id, title: 'Circuits', canOpen: false })])
    }
    await revoke(org, learner, 'learner')
    await closed()
    await org.give(learner.id, 'learner', set)
    await expectStatus(alice.read(attempt.id), 200)
    await org.open(collection, false)
    await closed()
    await org.open(collection)
    // One who may look and not answer reads the attempt, and is told so.
    await revoke(org, learner, 'learner', set)
    await giveView(org, learner, set)
    expect((await json(await alice.read(attempt.id))).attempt.can).toEqual({ answer: false })
    expect((await setOf(alice, set))!.can).toEqual({ practise: false })
    await expectStatus(alice.send(attempt.id, 0, { type: 'answer', questionId: questions[0]!.id, response: choose('A') }), 403)
    await expectStatus(alice.tryStart(inOrder(set)), 403)
  })

  it('checks again as it writes that the learner may still answer', async () => {
    const { org, set, questions, learner, alice } = await practiceFixture()
    const command = (): AttemptCommand => ({ expectedRevision: 0, mutationId: newId(), action: { type: 'answer', questionId: questions[0]!.id, response: choose('A') } })
    const store = new Attempts({ db: env.DB, organization: org.id, session: await sessionDigestOf(learner) })
    /** The attempts, where `change` happens after a command was read and graded and before it is written. */
    const meanwhile = (change: () => Promise<unknown>) => ({
      state: store.state.bind(store), load: store.load.bind(store), commit: async (...args: Parameters<Attempts['commit']>) => { await change(); return store.commit(...args) },
    })
    const judge = () => { throw new Error('unexpected grading') }
    const { id } = await alice.start(inOrder(set))
    expect(await applyCommand(meanwhile(() => alice.send(id, 0, { type: 'move', position: 1 })), id, command(), judge)).toMatchObject({ status: 409, current: { revision: 1 } })
    const second = await alice.start(inOrder(set))
    const third = await alice.start(inOrder(set))
    await giveView(org, learner, set)
    expect(await applyCommand(meanwhile(() => revoke(org, learner, 'learner')), third.id, command(), judge)).toMatchObject({ status: 403, error: 'not_allowed' })
    await org.give(learner.id, 'learner')
    expect(await applyCommand(meanwhile(() => sql('DELETE FROM role_assignments WHERE principal_id = ?', learner.id)), second.id, command(), judge)).toMatchObject({ status: 404, error: 'not_found' })
    expect(await count('SELECT COUNT(*) AS count FROM attempt_answers WHERE member_id = ?', learner.id)).toBe(0)
    expect(await count('SELECT revision AS count FROM attempts WHERE id = ?', second.id)).toBe(0)
  })

  it('is closed to agents, whatever their person may do', async () => {
    const { org, set, learner, alice } = await practiceFixture()
    const attempt = await alice.start(inOrder(set))
    // The person's own browser session, made their agent's: it is still a session of the organization.
    const [mine, agent] = [await sessionDigestOf(learner), await org.agent(learner)]
    await sql('UPDATE sessions SET agent = 1 WHERE token_digest = ?', mine)
    await sql('UPDATE agent_connections SET session_digest = ? WHERE session_digest = ?', mine, agent)
    await expectStatus(org.call(learner, '/learnings'), 200)
    for (const path of ['/practice/sets', `/practice/sets/${set}`, '/practice/exams', '/practice/attempts', `/practice/attempts/${attempt.id}`, `/practice/attempts/${attempt.id}/review`, `/learnings/${newId()}/mistakes`, `/lecture-pictures?of=${newId()}`, '/home', '/courses', `/courses/${newId()}`, '/lectures?q=a']) {
      await expectStatus(org.call(learner, path), 404)
    }
    await expectStatus(alice.tryStart(inOrder(set)), 404)
    await expectStatus(alice.send(attempt.id, 0, { type: 'finish' }), 404)
  })

  it('reads what the learner answered, not the whole of a large set', async () => {
    const { org, set, learner, alice } = await practiceFixture(choices(1000))
    let attempt = await alice.start(inOrder(set))
    for (let position = 0; position < 5; position++) attempt = await alice.answer(await alice.move(attempt, position), 'A')
    let read = 0
    const counted = <Method extends (...args: never[]) => Promise<D1Result | D1Result[]>>(run: Method) => async (...args: Parameters<Method>) => {
      const results = await run(...args)
      for (const { meta } of [results].flat()) read += meta.rows_read
      return results
    }
    const db = { batch: counted(env.DB.batch.bind(env.DB)), prepare: (query: string) => ({ bind: (...values: unknown[]) => {
      const statement = env.DB.prepare(query).bind(...values)
      const all = counted(statement.all.bind(statement))
      return Object.assign(statement, { all, first: async () => ((await all()) as D1Result).results[0] ?? null })
    } }) } as unknown as D1Database
    const scope = { db, organization: org.id, session: await sessionDigestOf(learner) }
    const cost = async (work: () => Promise<unknown>) => { read = 0; await work(); return read }
    const [store, offers] = [new Attempts(scope), new PracticeOffers(scope)]
    const costs = {
      list: await cost(() => offers.sets(null)), load: await cost(() => store.load(attempt.id)), state: await cost(() => store.state(attempt.id, newId())),
      commit: await cost(() => store.commit(attempt.id, attempt.revision, newId(), 'digest', { position: 5, status: 'in_progress' })), history: await cost(() => store.list(null)),
      waiting: await cost(() => new Waiting(scope).all()),
    }
    for (const [name, rows] of Object.entries(costs)) expect(rows, `${name}: ${JSON.stringify(costs)}`).toBeLessThan(400)
  })

  it('pages the sets by collection and title', async () => {
    const { org, collection, learner } = await practiceFixture(choices(1))
    const total = pageLimits.practiceSets + 1
    const titles = Array.from({ length: total }, (_, index) => `Drill ${String(index).padStart(3, '0')}`)
    await env.DB.batch(titles.flatMap(title => {
      const id = newId()
      return [
        env.DB.prepare("INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'set', ?)").bind(org.id, id, collection),
        env.DB.prepare('INSERT INTO practice_sets (organization_id, id, collection_id, title) VALUES (?, ?, ?, ?)').bind(org.id, id, collection, title),
        env.DB.prepare('INSERT INTO catalog_releases (organization_id, practice_set_id, version, title, publication_id, question_count, judged) VALUES (?, ?, 1, ?, ?, 1, 0)').bind(org.id, id, title, newId()),
      ]
    }))
    const first = await json(await org.call(learner, '/practice/sets')) as ItemPage<LearnerSet>
    const second = await json(await org.call(learner, `/practice/sets?cursor=${encodeURIComponent(first.nextCursor!)}`)) as ItemPage<LearnerSet>
    expect(first.items).toHaveLength(pageLimits.practiceSets)
    expect([...first.items, ...second.items].map(set => set.title)).toEqual(['Circuits', ...titles])
    expect(second.nextCursor).toBeNull()
  })
})
