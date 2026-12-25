import { env } from 'cloudflare:workers'
import { newId, type AssistantEvent, type MemberExportPage, type MemberExportRecord } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { agentSession, asAgent } from './helpers/agents'
import { expectStatus, json } from './helpers/api'
import { lectureFixture } from './helpers/authoring'
import { modelProvider } from './helpers/model-provider'
import { giveModel } from './helpers/organization-ai'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'
import { choices, practising, publishExam, publishSet } from './helpers/practice'

/** Everything of `who`, read a page at a time, and how many pages it took. */
async function exported(org: TestOrganization, who: TestMember) {
  const records: MemberExportRecord[] = []
  let [cursor, pages]: [string | null, number] = [null, 0]
  do {
    const page: MemberExportPage = await json(await org.call(who, `/export${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`))
    records.push(...page.records)
    ;[cursor, pages] = [page.nextCursor, pages + 1]
  } while (cursor)
  const of = <K extends MemberExportRecord['kind']>(kind: K) => records.filter((record): record is Extract<MemberExportRecord, { kind: K }> => record.kind === kind)
  return { records, pages, of }
}

describe('a member\'s own data', () => {
  it('is all they did and made, and nobody else\'s', async () => {
    const fixture = await lectureFixture()
    const { org, collection } = fixture
    await fixture.publishAll()
    await giveModel(org)
    const maker = (await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.boards', 'learning.create'] }), 201)).id as string
    const [alice, bob] = [await org.member('alice', 'learner-with-tutor'), await org.member('bob', 'learner-with-tutor')]
    await org.give(alice.id, maker)
    const own = newId()
    await json(await org.call(alice, `/authoring/learnings/${own}`, 'PUT', { title: 'Mine', description: '', references: [], collectionId: collection, owned: true, revision: null }))
    await json(await org.call(alice, `/authoring/modules/${newId()}`, 'PUT', { learningId: own, title: 'Part', description: '', revision: null }))
    const set = await publishSet(org, collection, choices(2))
    const attempt = await practising(org, alice).start({ kind: 'set', setId: set, mode: 'sequential' } as never)
    const question = (attempt.currentQuestion as Extract<typeof attempt.currentQuestion, { state: 'available' }>).question
    await json(await org.call(alice, `/practice/attempts/${attempt.id}`, 'PATCH', { expectedRevision: attempt.revision, mutationId: newId(), action: { type: 'answer', questionId: question.id, response: { kind: 'choice', selected: [(question.item.interaction as { options: { id: string }[] }).options[0]!.id] } } }))
    modelProvider.script(() => ({ content: 'Begin with the first lecture.' }))
    const asked = await org.call(alice, `/assistant/conversations/${newId()}/turns`, 'POST', { id: newId(), previous: 0, place: { kind: 'page', page: 'home' }, question: 'What next?', locale: 'en' })
    expect(JSON.parse((await asked.text()).trim().split('data: ').at(-1)!) as AssistantEvent).toHaveProperty('turn')

    const { of } = await exported(org, alice)
    expect(of('learning')).toMatchObject([{ id: own, title: 'Mine', guide: null }])
    expect(of('module')).toMatchObject([{ learningId: own, title: 'Part' }])
    expect(of('attempt')).toMatchObject([{ id: attempt.id, source: 'set', mode: 'sequential', set: { setId: set, version: 1 }, questionCount: 2, status: 'in_progress' }])
    expect(of('answer')).toMatchObject([{ attemptId: attempt.id, questionId: question.id, correct: expect.any(Boolean) }])
    expect(of('turn')).toMatchObject([{ index: 1, question: 'What next?', reply: 'Begin with the first lecture.', place: { kind: 'page' } }])
    expect((await exported(org, bob)).records).toEqual([])
    // It is the person's to take away, never an agent's.
    expect((await asAgent((await agentSession(org, alice)).token, `/orgs/${org.id}/export`)).status).toBe(403)
  })

  it('stays theirs to take away while they are suspended, and nothing else does', async () => {
    const org = await organization()
    const [alice, elsewhere] = [await org.member('alice', 'learner'), await (await organization()).member('elsewhere')]
    await env.DB.prepare('INSERT INTO conversations (organization_id, id, member_id, title, updated_at) VALUES (?, ?, ?, ?, 0)').bind(org.id, newId(), alice.id, 'Kept').run()
    const agent = await agentSession(org, alice)
    await expectStatus(org.call(org.owner, `/members/${alice.id}/status`, 'PUT', { suspended: true }), 204)
    expect((await exported(org, alice)).of('conversation')).toMatchObject([{ title: 'Kept' }])
    expect((await org.call(alice, '/assistant/conversations')).status).toBe(404)
    expect((await asAgent(agent.token, `/orgs/${org.id}/export`)).status).toBe(403)
    expect((await org.call(elsewhere, '/export')).status).toBe(404)
    expect((await org.call({}, '/export')).status).toBe(401)
    await expectStatus(org.call(org.owner, `/members/${alice.id}`, 'DELETE'), 204)
    expect((await org.call(alice, '/export')).status).not.toBe(200)
  })

  it('comes in pages, whole and once, and keeps an exam\'s verdicts until it is over', async () => {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const alice = await org.member('alice', 'learner')
    const conversations = Array.from({ length: 150 }, (_, index) => newId() + index).map(id => id.slice(0, 36))
    await env.DB.batch(conversations.map((id, index) => env.DB.prepare('INSERT INTO conversations (organization_id, id, member_id, title, updated_at) VALUES (?, ?, ?, ?, ?)').bind(org.id, id, alice.id, `Talk ${index}`, index)))
    const exam = await publishExam(org, collection, [{ setId: await publishSet(org, collection, choices(1), { examOnly: true }), count: 1 }])
    const [offered] = await practising(org, alice).exams()
    const attempt = await practising(org, alice).start({ kind: 'exam', examId: exam, revision: offered!.revision } as never)
    const question = (attempt.currentQuestion as Extract<typeof attempt.currentQuestion, { state: 'available' }>).question
    await json(await org.call(alice, `/practice/attempts/${attempt.id}`, 'PATCH', { expectedRevision: attempt.revision, mutationId: newId(), action: { type: 'answer', questionId: question.id, response: { kind: 'choice', selected: [(question.item.interaction as { options: { id: string }[] }).options[0]!.id] } } }))
    const { of, pages } = await exported(org, alice)
    expect(pages).toBeGreaterThan(1)
    expect(new Set(of('conversation').map(record => record.id))).toEqual(new Set(conversations))
    expect(of('answer')).toMatchObject([{ attemptId: attempt.id, correct: null }])
  })
})
