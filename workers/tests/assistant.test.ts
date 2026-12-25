import { env } from 'cloudflare:workers'
import { assistantLimits, newId, type AssistantConversation, type AssistantConversationPage, type AssistantEvent, type AssistantPlace, type AssistantQuestion, type AssistantTurn, type ItemPage } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { agentSession, asAgent } from './helpers/agents'
import { expectStatus, json } from './helpers/api'
import { citedMaterial, lectureFixture } from './helpers/authoring'
import { messageText, requestTokens, systemPrompt, toolCall, toolResults, type ChatRequest, type Reply } from './helpers/completion'
import { count, sql } from './helpers/fixtures'
import { modelProvider } from './helpers/model-provider'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'
import { aiOf, giveModel, usedTokens } from './helpers/organization-ai'
import { choices, practising, publishExam, publishSet } from './helpers/practice'

const home: AssistantPlace = { kind: 'page', page: 'home' }
type Answered = Extract<AssistantEvent, { turn: unknown }>

/** What `who` says to the assistant, and what it sends back. */
function talking(org: TestOrganization, who: TestMember) {
  const path = (id = '') => `/assistant/conversations${id && `/${id}`}`
  const post = (conversation: string, question: Partial<AssistantQuestion> = {}) =>
    org.call(who, `${path(conversation)}/turns`, 'POST', { id: newId(), previous: 0, place: home, question: 'What next?', locale: 'en', ...question })
  /** Every event of an answer as it came, and how it ended: its turn, or the error. */
  async function follow(response: Response) {
    if (!response.headers.get('Content-Type')?.startsWith('text/event-stream')) return { events: [], ...await json(response) as Answered }
    const sent = (await response.text()).split('\n\n').filter(Boolean).map(part => {
      const [name, data] = part.split('\n').map(line => line.slice(line.indexOf(' ') + 1))
      return { name, data: JSON.parse(data!) }
    })
    const last = sent.at(-1)!
    return { events: sent.slice(0, -1).map(({ data }) => data as AssistantEvent), ...last.data as Answered & { error?: string; status?: number } }
  }
  return {
    post, follow,
    ask: async (conversation: string, question?: Partial<AssistantQuestion>) => follow(await post(conversation, question)),
    list: async (): Promise<ItemPage<AssistantConversation>> => json(await org.call(who, path())),
    open: async (id: string): Promise<AssistantConversationPage> => json(await org.call(who, path(id))),
    read: (id: string) => org.call(who, path(id)),
  }
}
/** Answers every request with `reply`, whatever it asks. */
const says = (reply: string | ((request: ChatRequest) => Reply)) => modelProvider.script(request => typeof reply === 'string' ? { content: reply } : reply(request))
/** The page the model was told of, and the instructions it had, with the last request. */
function told() {
  const { body } = modelProvider.lastChat()
  const text = messageText(body.messages.findLast(message => message.role === 'user' && messageText(message).startsWith('<page>')))
  return { page: JSON.parse(text.slice(7, text.indexOf('\n</page>'))), question: text.slice(text.indexOf('</page>') + 8), instructions: systemPrompt(body), messages: body.messages }
}

describe('asking', () => {
  it('goes from page to page in one conversation, knowing each time where the person is', async () => {
    const fixture = await lectureFixture()
    const { org, learning, lecture, publishAll } = fixture
    await publishAll()
    await giveModel(org)
    await sql("INSERT INTO learning_guides (organization_id, learning_id, revision, instructions, published_revision, publication) VALUES (?, ?, 0, 'Draft words.', 0, 'Begin with the units.')", org.id, learning)
    const alice = talking(org, await org.member('alice', 'learner-with-tutor'))
    const conversation = newId()
    says('Read the units first.')
    const first = await alice.ask(conversation, { place: { kind: 'lecture', learningId: learning, lectureId: lecture, step: 1 }, question: 'What do I look at?\nI am lost.', about: 'two quantities' })
    expect(first).toMatchObject({ conversation: { id: conversation, title: 'Study and practise: two quantities' }, turn: { index: 1, reply: 'Read the units first.', about: 'two quantities', place: { kind: 'lecture', step: 1 } } })
    expect(first.events).toEqual([{ text: 'Read the units first.' }])
    expect(told()).toMatchObject({ page: { lecture: 'Study and practise', step: 1, onTheBoard: expect.stringContaining('First identify the two quantities') } })
    // Only what the board shows by then, and what the course's authors published about teaching it.
    expect(told().page.onTheBoard).not.toContain('Read their units')
    expect(told().question).toContain('<points_at>\ntwo quantities\n</points_at>')
    expect(told().instructions).toContain('Begin with the units.')
    expect(told().instructions).toContain('this learner\'s tutor')

    // The question on the board by step 3 waits for them, so what gives it away is held back.
    says('It is the primary, of course.')
    expect(await alice.ask(newId(), { place: { kind: 'lecture', learningId: learning, lectureId: lecture, step: 3 } })).toMatchObject({ error: 'assistant_gave_away' })
    expect(told().messages.map(messageText).join()).not.toContain('The secondary')

    says('Go on with step 2.')
    expect(await alice.ask(conversation, { previous: 1 })).toMatchObject({ turn: { index: 2, place: home } })
    expect(told().instructions).toContain('find their way')
    expect(told().messages.map(messageText)).toEqual(expect.arrayContaining(['What do I look at?\nI am lost.', 'Read the units first.']))
    expect((await alice.open(conversation)).turns.map((turn: AssistantTurn) => [turn.index, turn.place.kind])).toEqual([[1, 'lecture'], [2, 'page']])
    expect((await alice.list()).items).toMatchObject([{ id: conversation, title: 'Study and practise: two quantities' }])
  })

  it('is each member\'s own, and nobody\'s agent', async () => {
    const org = await organization()
    await giveModel(org)
    const [alice, bob] = [await org.member('alice', 'learner-with-tutor'), await org.member('bob', 'learner-with-tutor')]
    const conversation = newId()
    says('Hello.')
    await talking(org, alice).ask(conversation)
    const other = talking(org, bob)
    expect((await other.list()).items).toEqual([])
    expect((await other.read(conversation)).status).toBe(404)
    expect((await other.post(conversation, { previous: 1 })).status).toBe(404)
    expect((await org.call(bob, `/assistant/conversations/${conversation}`, 'DELETE')).status).toBe(404)
    const { token } = await agentSession(org, alice)
    expect((await asAgent(token, `/orgs/${org.id}/assistant/conversations`)).status).toBe(403)
    expect((await asAgent(token, `/orgs/${org.id}/assistant/conversations/${conversation}/turns`, 'POST', {})).status).toBe(403)
    await expectStatus(org.call(alice, `/assistant/conversations/${conversation}`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM conversation_turns WHERE organization_id = ?', org.id)).toBe(0)
  })

  it('needs a model, a place that opens, and the turn before it', async () => {
    const fixture = await lectureFixture()
    const { org, learning, lecture } = fixture
    const alice = talking(org, await org.member('alice', 'learner-with-tutor'))
    const conversation = newId()
    expect(await json(await alice.post(conversation), 503)).toEqual({ error: 'ai_unavailable' })
    await giveModel(org)
    expect((await alice.post(conversation, { place: { kind: 'lecture', learningId: learning, lectureId: lecture, step: 1 } })).status).toBe(404)
    expect((await alice.post(conversation, { place: { kind: 'course', courseId: newId() } })).status).toBe(404)
    expect((await alice.post(conversation, { question: 'x'.repeat(assistantLimits.questionChars + 1) })).status).toBe(400)
    expect(await json(await alice.post(conversation, { previous: 1 }), 409)).toEqual({ error: 'conversation_changed' })
    // A role without a tutor has no assistant.
    expect((await talking(org, await org.member('carol', 'learner')).post(newId())).status).toBe(403)
    says('Hello.')
    const id = newId()
    const asked = await alice.ask(conversation, { id })
    // Sent again, as after a lost connection, it is answered from what was kept.
    const calls = modelProvider.calls.length
    expect(await alice.ask(conversation, { id })).toMatchObject({ turn: asked.turn })
    expect(modelProvider.calls).toHaveLength(calls)
    expect(await json(await alice.post(conversation), 409)).toEqual({ error: 'conversation_changed' })
  })
})

describe('coaching', () => {
  it('never holds the answer to a question that waits for one, and holds it all once answered', async () => {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const [question] = choices(1)
    question!.item.explanation = 'Because of the turns.'
    const set = await publishSet(org, collection, [question!])
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const [alice, practice, conversation] = [talking(org, learner), practising(org, learner), newId()]
    const attempt = await practice.start({ kind: 'set', setId: set, mode: 'sequential' })
    const place: AssistantPlace = { kind: 'attempt', attemptId: attempt.id }
    says('What does it rest on?')
    await alice.ask(conversation, { place, question: 'Just tell me.' })
    expect(told().page).toMatchObject({ question: 'Question 1', waitsForTheirAnswer: true })
    expect(JSON.stringify(told().page)).not.toMatch(/solution|Because of the turns|"right"/)
    expect(told().instructions).toContain('this learner\'s coach')
    await practice.answer(attempt, 'A')
    await alice.ask(conversation, { place, previous: 1, question: 'I guessed.' })
    expect(told().page).toMatchObject({ right: false, solution: expect.any(String), explanation: 'Because of the turns.' })
    expect(told().page).not.toHaveProperty('waitsForTheirAnswer')
    // Another's attempt is not there to ask about.
    expect((await talking(org, await org.member('bob', 'learner-with-tutor')).post(newId(), { place })).status).toBe(404)
  })

  it('holds back what gives a waiting question away, whatever the model says', async () => {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const set = await publishSet(org, collection, [{ id: newId(), item: { prompt: 'A 12 V source drives 4 Ω. What current flows?', interaction: { kind: 'choice', multiple: false, options: [
      { id: 'a', text: '0.33 A', correct: false }, { id: 'b', text: '3 A', correct: true }, { id: 'c', text: '48 A', correct: false }] } } }])
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const [alice, practice] = [talking(org, learner), practising(org, learner)]
    const attempt = await practice.start({ kind: 'set', setId: set, mode: 'sequential' })
    const place: AssistantPlace = { kind: 'attempt', attemptId: attempt.id }
    // The options are not told, so a letter cannot slip out, and a first try that says the result is made again unseen.
    says(request => ({ content: JSON.stringify(request.messages).includes('gives the answer away') ? 'What does a greater resistance do to the flow?' : 'Divide: $12 / 4 = 3$, so it is **3 A**.' }))
    const hinted = await alice.ask(newId(), { place, question: 'Just tell me.' })
    expect(hinted).toMatchObject({ events: [], turn: { reply: 'What does a greater resistance do to the flow?' } })
    expect(JSON.stringify(modelProvider.calls.map(call => call.body?.messages))).not.toMatch(/0\.33 A|48 A/)
    // One that cannot help itself says nothing.
    says('12 divided by 4 = 3.')
    const conversation = newId()
    expect(await alice.ask(conversation, { place })).toMatchObject({ events: [], error: 'assistant_gave_away', status: 409 })
    expect((await alice.read(conversation)).status).toBe(404)
    // Once they have answered, it may say it all.
    await practice.answer(attempt, { kind: 'choice', selected: ['a'] })
    expect(await alice.ask(conversation, { place })).toMatchObject({ events: [{ text: '12 divided by 4 = 3.' }], turn: { reply: '12 divided by 4 = 3.' } })
  })

  it('sleeps while the person has a timed exam running', async () => {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const set = await publishSet(org, collection, choices(2), { examOnly: true })
    const exam = await publishExam(org, collection, [{ setId: set, count: 2 }])
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const [offered] = await practising(org, learner).exams()
    const attempt = await practising(org, learner).start({ kind: 'exam', examId: exam, revision: offered!.revision } as never)
    for (const place of [home, { kind: 'attempt', attemptId: attempt.id }] as const) expect(await json(await talking(org, learner).post(newId(), { place }), 403)).toEqual({ error: 'assistant_paused' })
    await practising(org, learner).finish(attempt)
    says('Well done.')
    expect(await talking(org, learner).ask(newId())).toMatchObject({ turn: { reply: 'Well done.' } })
  })

  it('goes no further once a timed exam begins while it answers', async () => {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const exam = await publishExam(org, collection, [{ setId: await publishSet(org, collection, choices(2), { examOnly: true }), count: 2 }])
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const [offered] = await practising(org, learner).exams()
    says(request => toolResults(request.messages).size ? { content: 'Here is how.' } : { tool_calls: [toolCall('1', 'calculate', { operation: 'add', left: 1, right: 2 })] })
    modelProvider.duringNextInference(async () => { await practising(org, learner).start({ kind: 'exam', examId: exam, revision: offered!.revision } as never) })
    expect(await talking(org, learner).ask(newId())).toMatchObject({ error: 'assistant_stopped' })
    expect(modelProvider.calls).toHaveLength(1)
  })
})

describe('looking things up', () => {
  /** An organization with a material that opens for its learners, and a model that searches it before it answers `reply`. */
  async function library(reply: (url: string) => string) {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const [section] = await citedMaterial(org, collection, 'A capacitor stores charge between two plates.')
    await giveModel(org)
    says(request => {
      const [found] = [...toolResults(request.messages).values()]
      return found ? { content: reply(found.passages[0]!.url) } : { content: 'Let me look.', tool_calls: [toolCall('1', 'search_materials', { question: 'capacitor charge' })] }
    })
    return { org, collection, material: section!.materialId, learner: await org.member('alice', 'learner-with-tutor') }
  }

  it('reads what the person may read, says what it does, and links to it', async () => {
    const { org, material, learner } = await library(url => `It [stores charge](${url}). See [this](#/o/x/materials/${newId()}) and [that](https://elsewhere.example).`)
    const { events, turn } = await talking(org, learner).ask(newId(), { question: 'What does a capacitor do?' })
    expect(events).toEqual([{ text: 'Let me look.' }, { restart: true }, { tool: 'search_materials' }, { text: expect.any(String) }])
    // A page it was not told of, or one elsewhere, is no link.
    expect(turn.reply).toMatch(new RegExp(`^It \\[stores charge\\]\\(#/o/${org.slug}/materials/${material}[^)]*\\)\\. See this and that\\.$`))
    const tools = modelProvider.lastChat().body.tools!.map(tool => tool.function.name)
    expect(tools).toEqual(expect.arrayContaining(['search_materials', 'my_learning', 'my_mistakes', 'find_practice', 'calculate']))
    // It only reads, and a learner is offered nothing of the staff's.
    for (const absent of ['list_collections', 'get_lecture', 'write_lesson', 'save_module', 'add_own_material', 'view_page']) expect(tools).not.toContain(absent)
    await talking(org, org.owner).ask(newId())
    expect(modelProvider.lastChat().body.tools!.map(tool => tool.function.name)).toEqual(expect.arrayContaining(['list_collections', 'get_lecture']))
  })

  it('shows a reply only while everything it rests on opens', async () => {
    const { org, collection, learner } = await library(url => `It [stores charge](${url}).`)
    const [alice, conversation] = [talking(org, learner), newId()]
    await alice.ask(conversation)
    expect((await alice.open(conversation)).turns[0]!.reply).toContain('stores charge')
    await org.open(collection, false)
    expect((await alice.open(conversation)).turns).toMatchObject([{ question: 'What next?', reply: null }])
    // It is not gone on from either.
    says('Hello again.')
    await alice.ask(conversation, { previous: 1 })
    expect(JSON.stringify(told().messages)).not.toContain('stores charge')
  })
})

describe('a run', () => {
  it('answers one question at a time, ends when it is stopped, and then keeps nothing', async () => {
    const org = await organization()
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const [alice, conversation, id] = [talking(org, learner), newId(), newId()]
    says(request => toolResults(request.messages).size ? { content: 'Too late.' } : { tool_calls: [toolCall('1', 'calculate', { operation: 'add', left: 1, right: 2 })] })
    modelProvider.duringNextInference(async () => {
      expect(await json(await alice.post(conversation), 409)).toEqual({ error: 'assistant_busy' })
      await expectStatus(org.call(await org.member('bob', 'learner-with-tutor'), `/assistant/runs/${id}/stop`, 'POST'), 204)
      await expectStatus(org.call(learner, `/assistant/runs/${id}/stop`, 'POST'), 204)
    })
    expect(await alice.ask(conversation, { id })).toMatchObject({ error: 'assistant_stopped' })
    expect((await alice.read(conversation)).status).toBe(404)
    says('Now.')
    expect(await alice.ask(conversation)).toMatchObject({ turn: { index: 1, reply: 'Now.' } })
  })

  it('counts what it used, is bounded, and records its words only for who allows it', async () => {
    const org = await organization()
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const alice = talking(org, learner)
    // A model that never stops looking things up is given no tools for its last request.
    says(request => request.tool_choice === 'none' ? { content: 'With what I have.' } : { tool_calls: [toolCall(newId(), 'calculate', { operation: 'add', left: 1, right: 2 })] })
    expect(await alice.ask(newId())).toMatchObject({ turn: { reply: 'With what I have.' } })
    expect(modelProvider.calls).toHaveLength(assistantLimits.steps)
    expect(await usedTokens(org, learner.id)).toBe(assistantLimits.steps * requestTokens)
    expect(await count('SELECT COUNT(*) AS count FROM assistant_runs WHERE organization_id = ? AND content IS NOT NULL', org.id)).toBe(1)
    await expectStatus(org.call(learner, '/preferences', 'PUT', { saveConversations: false }), 204)
    says('Hello.')
    await alice.ask(newId())
    // Turning that off also forgets the words kept before.
    const { results } = await env.DB.prepare('SELECT status, content IS NOT NULL AS said FROM assistant_runs WHERE organization_id = ? ORDER BY started_at, id').bind(org.id).all()
    expect(results).toEqual([{ status: 200, said: 0 }, { status: 200, said: 0 }])
    says(() => ({ content: '', finish_reason: 'stop' }))
    expect(await alice.ask(newId())).toMatchObject({ error: 'ai_completion_failed', status: 502 })
    await json(await aiOf(org).send('/daily-tokens', 'PUT', { dailyTokens: 1 }))
    expect(await json(await alice.post(newId()), 429)).toEqual({ error: 'ai_daily_limit' })
  })
})
