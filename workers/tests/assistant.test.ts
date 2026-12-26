import { http } from 'msw'
import { env } from 'cloudflare:workers'
import { assistantLimits, hostedAiProviders, newId, speechClipFormat, type AssistantConversation, type AssistantConversationPage, type AssistantEvent, type AssistantPlace, type AssistantQuestion, type AssistantRunning, type AssistantTurn, type ItemPage } from '@testready/shared'
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { describe, expect, it, vi } from 'vitest'
import { agentSession, asAgent } from './helpers/agents'
import { transcriptionProbe } from '../src/ai/media/transcription-probe'
import { removeUnusedFiles } from '../src/learning/storage/stored-file-uses'
import { api, call, expectStatus, json, streamStatus, upload } from './helpers/api'
import { browserDouble } from './helpers/browser'
import { citedMaterial, lectureFixture } from './helpers/authoring'
import { lessonImage, lessonSave, pixel, sampleLesson } from './helpers/lessons'
import { fishAudioDouble, fishAudioKey } from './helpers/fish-audio'
import { afterWindow } from './helpers/materials'
import { messageText, requestTokens, systemPrompt, toolCall, toolResults, type ChatRequest, type Reply } from './helpers/completion'
import { count, sql } from './helpers/fixtures'
import { modelProvider } from './helpers/model-provider'
import { network } from './helpers/network'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'
import { aiOf, giveModel, seeing, storeCredential, usedTokens } from './helpers/organization-ai'
import { choices, practising, publishExam, publishSet } from './helpers/practice'

const home: AssistantPlace = { kind: 'page', page: 'home' }
type Answered = Extract<AssistantEvent, { turn: unknown }>

/** What `who` says to the assistant, and what it sends back. */
function talking(org: TestOrganization, who: TestMember) {
  const path = (id = '') => `/assistant/conversations${id && `/${id}`}`
  const post = (conversation: string, question: Partial<AssistantQuestion> = {}) =>
    org.call(who, `${path(conversation)}/turns`, 'POST', { id: newId(), previous: 0, place: home, question: 'What next?', locale: 'en', ...question })
  /** Every event of an answer as it came, after what was asked, and how it ended: its turn, or the error. */
  async function follow(response: Response) {
    if (!response.headers.get('Content-Type')?.startsWith('text/event-stream')) return { events: [], ...await json(response) as Answered }
    const sent = (await response.text()).split('\n\n').filter(Boolean).map(part => {
      const [name, data] = part.split('\n').map(line => line.slice(line.indexOf(' ') + 1))
      return { name, data: JSON.parse(data!) }
    })
    const [first, last] = [sent[0]!, sent.at(-1)!]
    expect(first.data).toHaveProperty('asked')
    return { asked: first.data.asked, events: sent.slice(1, -1).map(({ data }) => data as AssistantEvent), ...last.data as Answered & { error?: string; status?: number } }
  }
  return {
    post, follow,
    /** The answer that is on its way in a conversation. */
    join: (conversation: string) => org.call(who, `${path(conversation)}/run`),
    running: async (): Promise<AssistantRunning | null> => json(await org.call(who, '/assistant/running')),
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

describe('showing a picture', () => {
  const png = Uint8Array.from(atob(pixel.split(',')[1]!), character => character.charCodeAt(0))
  const put = (org: TestOrganization, who: TestMember, id: string, bytes: Uint8Array = png) => upload(org.path(`/assistant/pictures/${id}`), who.cookie, 'image/png', bytes.slice(), 'PUT')
  const seen = (org: TestOrganization, who: TestMember, id: string) => streamStatus(org.call(who, `/assistant/pictures/${id}`))
  /** The pictures in each message of the last request that has any. */
  const shown = () => modelProvider.lastChat().body.messages.flatMap(({ content }) => Array.isArray(content) ? content.flatMap(part => part.image_url?.url ?? []) : [])

  it('goes to the model with the question and those after it, and is gone with the conversation', async () => {
    const org = await organization()
    await giveModel(org, ...seeing)
    const [alice, bob] = [await org.member('alice', 'learner-with-tutor'), await org.member('bob', 'learner-with-tutor')]
    const [talk, conversation, picture] = [talking(org, alice), newId(), newId()]
    await expectStatus(put(org, alice, picture), 204)
    says('The second line slips.')
    expect(await talk.ask(conversation, { question: 'Where did I slip?', picture })).toMatchObject({ turn: { index: 1, picture, reply: 'The second line slips.' } })
    expect(shown()).toEqual([pixel])
    expect(told().question).toContain('Where did I slip?')
    await talk.ask(conversation, { previous: 1, question: 'And after that?' })
    expect(shown()).toEqual([pixel])
    expect((await talk.open(conversation)).turns.map(turn => turn.picture)).toEqual([picture, null])

    // It is theirs alone: nobody else sees it, shows it or takes its place.
    expect([await seen(org, alice, picture), await seen(org, bob, picture), await seen(org, org.owner, picture)]).toEqual([200, 404, 404])
    expect((await talking(org, bob).post(newId(), { picture })).status).toBe(404)
    expect(await streamStatus(put(org, bob, picture))).toBe(404)
    // The day's sweep leaves it while the conversation names it.
    await afterWindow(() => removeUnusedFiles(env))
    expect(await seen(org, alice, picture)).toBe(200)
    await expectStatus(org.call(alice, `/assistant/conversations/${conversation}`, 'DELETE'), 204)
    expect(await seen(org, alice, picture)).toBe(404)
    expect(await env.FILES.head(`${org.id}/${picture}`)).toBeNull()
  })

  it('sends the latest pictures of a conversation, and says of older ones that they were there', async () => {
    const org = await organization()
    await giveModel(org, ...seeing)
    const alice = await org.member('alice', 'learner-with-tutor')
    const [talk, conversation] = [talking(org, alice), newId()]
    says('I see.')
    for (let previous = 0; previous <= assistantLimits.historyPictures; previous++) {
      const picture = newId()
      await expectStatus(put(org, alice, picture), 204)
      await talk.ask(conversation, { previous, question: `Picture ${previous + 1}`, picture })
    }
    await talk.ask(conversation, { previous: assistantLimits.historyPictures + 1, question: 'Compare them.' })
    expect(shown()).toHaveLength(assistantLimits.historyPictures)
    expect(told().messages.map(messageText).filter(text => text.includes('no longer see'))).toEqual([expect.stringContaining('Picture 1')])
  })

  it('needs a model that reads pictures, a picture that is there, and room for it', async () => {
    const org = await organization()
    await giveModel(org)
    const [alice, carol, picture] = [await org.member('alice', 'learner-with-tutor'), await org.member('carol', 'learner'), newId()]
    await expectStatus(put(org, alice, picture), 204)
    expect(await json(await talking(org, alice).post(newId(), { picture }), 400)).toEqual({ error: 'ai_no_pictures' })
    await giveModel(org, ...seeing)
    expect((await talking(org, alice).post(newId(), { picture: newId() })).status).toBe(404)
    expect(await streamStatus(put(org, alice, newId(), new TextEncoder().encode('not a picture at all')))).toBe(400)
    const large = new Uint8Array(assistantLimits.pictureBytes + 1)
    large.set(png)
    expect(await json(await put(org, alice, newId(), large), 413)).toEqual({ error: 'file_too_large', maxBytes: assistantLimits.pictureBytes })
    // Someone without an assistant has nobody to show it to.
    expect(await streamStatus(put(org, carol, newId()))).toBe(403)
    await sql('UPDATE organization_settings SET file_bytes = ? WHERE organization_id = ?', png.length, org.id)
    expect(await json(await put(org, alice, newId()), 409)).toEqual({ error: 'file_storage_limit', limit: png.length, used: png.length })
    // One no question named does not stay.
    await afterWindow(() => removeUnusedFiles(env))
    expect(await seen(org, alice, picture)).toBe(404)
  })
})

describe('saying a question', () => {
  const clip = transcriptionProbe()
  async function hearing() {
    const org = await organization()
    await giveModel(org)
    await sql("INSERT INTO ai_media_settings (organization_id, capability, provider, credential_id, model) VALUES (?, 'transcription', 'fish-audio', ?, 'transcribe-1')", org.id, await storeCredential(org, fishAudioKey, hostedAiProviders['fish-audio'].baseURL))
    const say = (who: TestMember, { bytes = clip, type = speechClipFormat.type as string, locale = 'zh' } = {}) => upload(org.path(`/assistant/speech?locale=${locale}`), who.cookie, type, bytes)
    return { org, say, alice: await org.member('alice', 'learner-with-tutor') }
  }

  it('writes it down in the language of the page, counts it, and asks nothing', async () => {
    const { org, say, alice } = await hearing()
    expect(await json(await say(alice))).toEqual({ text: 'How does the turns ratio change voltage?' })
    expect(fishAudioDouble.calls).toMatchObject([{ path: 'asr', body: { language: 'zh', audioBytes: clip.length } }])
    expect(await usedTokens(org, alice.id)).toBeGreaterThan(0)
    expect(modelProvider.calls).toEqual([])
    expect((await talking(org, alice).list()).items).toEqual([])
  })

  it('needs a clip of speech, someone with an assistant who has some of their allowance left, and a provider', async () => {
    const { org, say, alice } = await hearing()
    for (const wrong of [{ type: 'audio/mpeg' }, { locale: 'xx' }, { bytes: new Uint8Array([1, 2, 3]) }]) expect(await streamStatus(say(alice, wrong)), JSON.stringify(wrong)).toBe(400)
    expect(await streamStatus(say(await org.member('carol', 'learner')))).toBe(403)
    network.use(http.post(`${hostedAiProviders['fish-audio'].baseURL}/asr`, () => new Response(null, { status: 503 }), { once: true }))
    expect(await json(await say(alice), 502)).toEqual({ error: 'ai_completion_failed' })
    await sql('UPDATE ai_settings SET daily_tokens = 0 WHERE organization_id = ?', org.id)
    expect(await json(await say(alice), 429)).toEqual({ error: 'ai_daily_limit' })
    await sql('DELETE FROM ai_media_settings WHERE organization_id = ?', org.id)
    expect(await json(await say(alice), 503)).toEqual({ error: 'ai_unavailable' })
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
    expect(tools).toEqual(expect.arrayContaining(['search_materials', 'my_learning', 'my_mistakes', 'list', 'calculate']))
    // It only reads, and a learner is offered nothing of the staff's.
    for (const absent of ['open', 'write_lesson', 'save_module', 'save_material', 'view_page', 'publish']) expect(tools).not.toContain(absent)
    await talking(org, org.owner).ask(newId())
    expect(modelProvider.lastChat().body.tools!.map(tool => tool.function.name)).toEqual(expect.arrayContaining(['open', 'check_lesson']))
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

describe('changing things', () => {
  /** A model that makes `calls` one after another, each from the answers before it, and then says it is done. */
  const does = (...calls: ((answers: any[]) => [string, object])[]) => says(request => {
    const answers = [...toolResults(request.messages).values()]
    const next = calls[answers.length]
    return next ? { tool_calls: [toolCall(newId(), ...next(answers))] } : { content: 'Done.' }
  })
  const changing = (org: TestOrganization, who: TestMember) => ({
    ...talking(org, who), does: async (id: string, what: 'undo' | 'press' | 'decline') => org.call(who, `/assistant/changes/${id}/${what}`, 'POST'),
  })
  async function school() {
    const org = await organization()
    await giveModel(org)
    return { org, teacher: changing(org, org.owner), read: async (path: string) => json(await org.call(org.owner, path)) }
  }
  const choice = (prompt: string) => ({ item: { prompt, interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: 'Press', correct: true }, { id: 'b', text: 'Wait', correct: false }] } } })

  it('saves drafts at once, says each once, and puts them back in any order', async () => {
    const { org, teacher, read } = await school()
    const conversation = newId()
    does(
      () => ['save_course', { title: 'First aid', summary: '', subjectId: null }],
      ([{ collection }]) => ['save_learning', { courseId: collection.id, title: 'Path', modules: [{ title: 'Basics', lectures: [{ title: 'Wounds' }] }] }],
      ([, { modules }]) => ['write_lesson', { lectureId: modules[0].lectures[0].id, ...lessonSave(0, sampleLesson()) }],
      ([{ collection }]) => ['save_practice_set', { courseId: collection.id, title: 'Drill', questions: [choice('A cut?')] }],
    )
    const { events, turn } = await teacher.ask(conversation, { question: 'Make a course on first aid.' })
    expect(turn.changes.map(({ act, state, item, names, undo }) => [act, state, item?.kind, names.item, undo])).toEqual([
      ['created', 'done', 'course', 'First aid', true], ['created', 'done', 'learning', 'Path', true], ['created', 'done', 'module', 'Basics', true],
      ['created', 'done', 'lecture', 'Wounds', true], ['created', 'done', 'practice_set', 'Drill', true],
    ])
    expect(events.filter(event => 'change' in event)).toHaveLength(6)
    const [course, learning, module, lecture, set] = turn.changes
    // What holds something is not taken away with it.
    expect(await json(await teacher.does(learning!.id, 'undo'), 409)).toEqual({ error: 'management_conflict' })
    for (const change of [set!, lecture!, module!, learning!, course!]) expect(await json(await teacher.does(change.id, 'undo'))).toMatchObject({ state: 'undone', undo: false })
    // Asked for again, it is undone as it was.
    expect(await json(await teacher.does(set!.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect((await read('/collections')).items).toEqual([])
    expect((await teacher.open(conversation)).turns[0]!.changes.every(change => change.state === 'undone')).toBe(true)
    // The model is told what became of what it did.
    says('I see.')
    await teacher.ask(conversation, { previous: 1 })
    expect(JSON.stringify(told().messages)).toContain('undone')
    // They go with the conversation.
    await expectStatus(org.call(org.owner, `/assistant/conversations/${conversation}`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM assistant_changes WHERE organization_id = ?', org.id)).toBe(0)
  })

  it('puts back what was there before the first change, and nothing someone has touched since', async () => {
    const { org, teacher, read } = await school()
    const { collection } = await json(await org.call(org.owner, '/collections', 'POST', { title: 'First aid' }), 201)
    const save = (id: string, body: object) => org.call(org.owner, `/practice-sets/${id}`, 'PUT', { collectionId: collection.id, title: 'Drill', examOnly: false, moved: [], removed: [], ...body })
    const [setId, first, second] = [newId(), newId(), newId()]
    await json(await save(setId, { revision: null, questions: [{ id: first, position: 0, ...choice('One?') }, { id: second, position: 4, ...choice('Two?') }] }))
    const prompts = async () => (await read(`/practice-sets/${setId}`)).items.map((question: { item: { prompt: string } }) => question.item.prompt)
    const rewrite = () => does(
      () => ['save_practice_set', { setId, revision: 0, courseId: collection.id, title: 'Renamed', questions: [{ id: first, ...choice('One, better?') }] }],
      () => ['save_practice_set', { setId, revision: 1, courseId: collection.id, title: 'Renamed', questions: [choice('Three?')], remove: [second] }],
    )
    rewrite()
    const { turn: { changes } } = await teacher.ask(newId())
    expect(changes).toMatchObject([{ act: 'changed', names: { item: 'Renamed' }, undo: true }])
    expect(await prompts()).toEqual(['One, better?', 'Three?'])
    expect(await json(await teacher.does(changes[0]!.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect(await prompts()).toEqual(['One?', 'Two?'])
    expect((await read(`/practice-sets/${setId}`)).items.map((question: { position: number }) => question.position)).toEqual([0, 4])
    expect((await read(`/practice-sets/${setId}`)).practiceSet.title).toBe('Drill')

    does(() => ['save_course', { courseId: collection.id, revision: 0, title: 'First aid at sea', summary: '', subjectId: null }])
    const later = (await teacher.ask(newId())).turn.changes[0]!
    await json(await org.call(org.owner, `/collections/${collection.id}`, 'PUT', { title: 'Mine', summary: '', subjectId: null, revision: 1 }))
    expect(await json(await teacher.does(later.id, 'undo'), 409)).toEqual({ error: 'management_conflict' })
    expect((await read(`/collections/${collection.id}`)).collection.title).toBe('Mine')
  })

  it('keeps the pictures it took away while it can put them back, and no longer', async () => {
    const fixture = await lectureFixture()
    const { org, lecture } = fixture
    await giveModel(org)
    const [teacher, collection] = [changing(org, org.owner), await org.collection()]
    const png = Uint8Array.from(atob(pixel.split(',')[1]!), character => character.charCodeAt(0))
    const [setId, asked, drawn] = [newId(), newId(), newId()]
    const store = (path: string) => expectStatus(upload(org.path(path), org.owner.cookie, 'image/png', png, 'PUT'), 204)
    await store(`/collections/${collection}/question-images/${drawn}`)
    await json(await org.call(org.owner, `/practice-sets/${setId}`, 'PUT', { collectionId: collection, title: 'Drill', examOnly: false, revision: null, moved: [], removed: [],
      questions: [{ id: asked, ...choice('Which reading?'), image: { id: drawn, description: 'A meter' } }] }))
    const shown = newId()
    await store(`/authoring/lectures/${lecture}/media/${shown}`)
    const read = async () => json(await org.call(org.owner, `/authoring/lectures/${lecture}`))
    const revision = async () => (await read()).lecture.revision as number
    const [pictured, plain] = [sampleLesson(lessonImage(shown)), sampleLesson()]
    const write = async (lesson: typeof plain) => json(await org.call(org.owner, `/authoring/lectures/${lecture}/lesson`, 'PUT', lessonSave(await revision(), lesson)))
    await write(pictured)
    const [before, at] = [(await read()).lesson.pages, await revision()]
    const stored = async () => (await Promise.all([shown, drawn].map(key => env.FILES.head(`${org.id}/${key}`)))).map(Boolean)

    does(
      () => ['write_lesson', { lectureId: lecture, ...lessonSave(at, plain) }],
      () => ['save_practice_set', { setId, revision: 0, courseId: collection, title: 'Drill', questions: [{ id: asked, ...choice('Which reading?'), image: null }] }],
      // What it saves next in the same answer still goes back to the first.
      () => ['save_practice_set', { setId, revision: 1, courseId: collection, title: 'Drill', questions: [{ id: asked, ...choice('What reading?') }] }],
    )
    const { turn: { changes } } = await teacher.ask(newId())
    expect(changes).toHaveLength(2)
    await afterWindow(() => removeUnusedFiles(env))
    expect(await stored()).toEqual([true, true])
    for (const change of changes) expect(await json(await teacher.does(change.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect((await read()).lesson.pages).toEqual(before)
    expect((await json(await org.call(org.owner, `/practice-sets/${setId}`))).items[0].image).toEqual({ id: drawn, description: 'A meter' })

    // Taken off by hand, nothing puts it back.
    await write(plain)
    await afterWindow(() => removeUnusedFiles(env))
    expect(await stored()).toEqual([false, true])
  })

  it('takes a lesson back to what it was, with none if there was none', async () => {
    const fixture = await lectureFixture()
    const { org } = fixture
    await giveModel(org)
    const teacher = changing(org, org.owner)
    const read = async (path: string) => json(await org.call(org.owner, path))
    const lesson = async () => { const { lecture, lesson: pages } = await read(`/authoring/lectures/${fixture.lecture}`); return lecture.lesson && pages.pages }
    const before = await lesson()
    does(
      () => ['open', { kind: 'lecture', id: fixture.lecture }],
      ([{ lecture, lesson: { pages } }]) => ['write_lesson', { lectureId: fixture.lecture, revision: lecture.revision, lang: 'en', order: pages.map((entry: { id: string }) => entry.id), pages: [{ ...pages[0], steps: pages[0].steps.map((step: object) => ({ ...step, say: 'Changed.' })) }] }],
    )
    const { turn: { changes } } = await teacher.ask(newId())
    expect(JSON.stringify(await lesson())).toContain('Changed.')
    await json(await teacher.does(changes[0]!.id, 'undo'))
    expect(await lesson()).toEqual(before)

    const { lecture } = await json(await org.call(org.owner, `/authoring/lectures/${newId()}`, 'PUT', { learningId: fixture.learning, moduleId: fixture.module, title: 'Empty', objectives: '', references: [], practice: null, revision: null }))
    does(() => ['write_lesson', { lectureId: lecture.id, ...lessonSave(0, sampleLesson()) }])
    const written = (await teacher.ask(newId())).turn.changes[0]!
    expect(written).toMatchObject({ act: 'changed', names: { item: 'Empty' } })
    await json(await teacher.does(written.id, 'undo'))
    expect((await read(`/authoring/lectures/${lecture.id}`)).lecture).toMatchObject({ lesson: null, revision: 2 })
  })

  it('looks at the page it wrote, corrects a part of it, and takes the whole back', async () => {
    const fixture = await lectureFixture()
    const { org, lecture } = fixture
    await giveModel(org, ...seeing)
    const teacher = changing(org, org.owner)
    const read = async () => json(await org.call(org.owner, `/authoring/lectures/${lecture}`))
    const before = await read()
    const [page] = before.lesson.pages
    const look = (): [string, object] => ['view_page', { lectureId: lecture, page: 1 }]
    const correct = (say: string, step: number): [string, object] => ['correct_page', { lectureId: lecture, revision: before.lecture.revision + step, page: 1, steps: [{ id: page.steps[0].id, say }] }]
    does(look, () => correct('First try.', 0), look, () => correct('Second try.', 1), look)
    const { turn: { changes } } = await teacher.ask(newId(), { question: 'Make the first step clearer.' })
    const { messages, tools } = modelProvider.lastChat().body
    expect(tools!.map(tool => tool.function.name)).toContain('view_page')
    // It gets the picture with what the picture shows, and of three only the latest two.
    const answers = [...toolResults(messages).values()]
    expect(answers[4]).toMatchObject({ page: page.id, revision: before.lecture.revision + 2, frames: expect.any(Array) })
    const pictures = messages.flatMap(message => Array.isArray(message.content) ? message.content.flatMap(part => part.image_url?.url ?? []) : [])
    expect(pictures).toEqual(Array(assistantLimits.toolPictures).fill(`data:image/jpeg;base64,${btoa('picture')}`))
    expect(messages.map(messageText).filter(text => text.includes('no longer see this picture'))).toHaveLength(1)
    // The site's browser reads the page with the ticket, in the person's own session, and nothing else of theirs.
    const { cookies: [carried] } = browserDouble.taken.at(-1)!
    const cookie = `${carried!.name}=${carried!.value}`
    expect((await json(await call(`${api}/lesson-view`, { cookie }))).lesson.pages[0].steps[0].say).toBe('Second try.')
    expect((await call(org.path(`/authoring/lectures/${lecture}`), { cookie })).status).toBe(401)

    expect(changes).toMatchObject([{ act: 'changed', item: { kind: 'lecture', id: lecture }, undo: true }])
    await json(await teacher.does(changes[0]!.id, 'undo'))
    expect((await read()).lesson.pages).toEqual(before.lesson.pages)

    // A model that reads no pictures is offered none, and can still correct.
    await giveModel(org)
    says('Yes?')
    await teacher.ask(newId())
    const offered = modelProvider.lastChat().body.tools!.map(tool => tool.function.name)
    expect([offered.includes('view_page'), offered.includes('correct_page')]).toEqual([false, true])
  })

  it('puts a syllabus back in its order, whatever else it changed, and not once somebody moved its parts', async () => {
    const fixture = await lectureFixture()
    const { org, learning, module, lecture } = fixture
    await giveModel(org)
    const teacher = changing(org, org.owner)
    const workspace = async () => (await json(await org.call(org.owner, `/authoring/learnings/${learning}`))).workspace
    const places = async () => {
      const { modules, lectures } = await workspace()
      return modules.map((entry: { id: string }) => [entry.id, lectures.filter(({ moduleId }: { moduleId: string }) => moduleId === entry.id).map(({ id }: { id: string }) => id)])
    }
    const open = () => ['open', { kind: 'learning', id: learning }] as [string, object]
    /** The syllabus as it was last read, with `lectures` of the second module first in it, and that module first. */
    const turned = ({ modules, lectures }: { modules: { id: string; revision: number }[]; lectures: { id: string; revision: number; moduleId: string }[] }) => ({ learningId: learning, modules: [...modules].reverse()
      .map(({ id, revision }, index) => ({ id, revision, lectures: index ? [] : lectures.map(entry => ({ id: entry.id, revision: entry.revision })) })) })
    const before = await places()
    expect(before).toEqual([[module, [lecture]]])
    does(
      () => ['save_module', { learningId: learning, title: 'Second' }],
      () => ['save_lecture', { learningId: learning, moduleId: module, title: 'Added' }],
      open,
      answers => ['order_syllabus', turned(answers[2].workspace)],
      () => ['save_learning', { learningId: learning, revision: 0, title: 'Renamed' }],
    )
    const { turn: { changes } } = await teacher.ask(newId())
    const [second, added, whole] = changes
    expect(changes).toMatchObject([{ act: 'created', item: { kind: 'module' } }, { act: 'created', item: { kind: 'lecture' } }, { act: 'changed', item: { kind: 'learning', id: learning }, undo: true }])
    expect(await places()).toEqual([[second!.item!.id, [lecture, added!.item!.id]], [module, []]])
    // What it made can be taken away though it was moved since, and the order put back though something is gone.
    expect(await json(await teacher.does(added!.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect(await json(await teacher.does(whole!.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect(await places()).toEqual([[module, [lecture]], [second!.item!.id, []]])
    expect((await workspace()).learning.title).not.toBe('Renamed')
    expect(await json(await teacher.does(second!.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect(await places()).toEqual(before)

    const third = (await json(await org.call(org.owner, `/authoring/modules/${newId()}`, 'PUT', { learningId: learning, title: 'Third', description: '', revision: null }))).module.id
    does(open, answers => ['order_syllabus', turned(answers[0].workspace)])
    const later = (await teacher.ask(newId())).turn.changes[0]!
    expect(await places()).toEqual([[third, [lecture]], [module, []]])
    await json(await org.call(org.owner, `/authoring/learnings/${learning}/syllabus`, 'PUT', { modules: turned(await workspace()).modules }))
    expect(await json(await teacher.does(later.id, 'undo'), 409)).toEqual({ error: 'management_conflict' })
  })

  it('takes a first lesson away again from someone who studies what they write', async () => {
    const fixture = await lectureFixture()
    const { org, collection } = fixture
    await fixture.publishAll()
    await giveModel(org)
    const maker = (await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.boards', 'learning.create', 'learning.explain'] }), 201)).id as string
    const alice = await org.member('alice')
    await org.give(alice.id, maker)
    const [own, module, lecture] = [newId(), newId(), newId()]
    const put = async (path: string, body: object) => json(await org.call(alice, `/authoring/${path}`, 'PUT', { ...body, revision: null }))
    await put(`learnings/${own}`, { title: 'Mine', description: '', references: [], collectionId: collection, owned: true })
    await put(`modules/${module}`, { learningId: own, title: 'Part', description: '' })
    await put(`lectures/${lecture}`, { learningId: own, moduleId: module, title: 'Empty', objectives: '', references: [], practice: null })
    const studied = async () => (await org.call(alice, `/learnings/${own}/lectures/${lecture}`)).status
    expect(await studied()).toBe(404)
    does(() => ['write_lesson', { lectureId: lecture, ...lessonSave(0, sampleLesson()) }])
    const mine = changing(org, alice)
    const change = (await mine.ask(newId())).turn.changes[0]!
    expect(await studied()).toBe(200)
    expect(await json(await mine.does(change.id, 'undo'))).toMatchObject({ state: 'undone' })
    expect(await studied()).toBe(404)
  })

  it('only proposes what others would see, until the person carries it out', async () => {
    const { org, teacher, read } = await school()
    const course = await org.collection('First aid')
    const nina = await org.member('nina', 'learner')
    does(
      () => ['publish', { kind: 'course', id: course }],
      () => ['set_access', { place: course, give: { to: nina.id, role: 'learner', until: null } }],
      () => ['save_group', { name: 'Evening class' }],
      () => ['publish', { kind: 'course', id: course }],
    )
    const { turn: { changes } } = await teacher.ask(newId(), { question: 'Open it to Nina.' })
    expect(changes).toMatchObject([
      { act: 'published', state: 'waiting', item: { kind: 'course', id: course }, names: { item: 'First aid' } },
      { act: 'gave_role', state: 'waiting', item: { kind: 'course' }, names: { item: 'First aid', who: 'nina', role: { id: 'learner', name: 'Learner' }, until: null } },
      { act: 'group_created', state: 'waiting', item: null, names: { item: 'Evening class' } },
    ])
    expect((await read(`/collections/${course}`)).collection.state).toBe('draft')
    expect(await json(await teacher.does(changes[0]!.id, 'press'))).toMatchObject({ state: 'done', undo: false })
    expect((await read(`/collections/${course}`)).collection.state).toBe('published')
    // Pressed once, turned down for good, and never someone else's to press.
    expect((await teacher.does(changes[0]!.id, 'press')).status).toBe(409)
    expect(await json(await teacher.does(changes[2]!.id, 'decline'))).toMatchObject({ state: 'declined' })
    expect((await teacher.does(changes[2]!.id, 'press')).status).toBe(409)
    expect((await org.call(nina, `/assistant/changes/${changes[1]!.id}/press`, 'POST')).status).toBe(409)
    expect((await read('/groups')).items).toEqual([])
    // Refused, it says why and still waits.
    await expectStatus(org.call(org.owner, `/members/${nina.id}`, 'DELETE'), 204)
    expect(await json(await teacher.does(changes[1]!.id, 'press'), 403)).toMatchObject({ error: 'not_allowed' })
    expect(await json(await teacher.does(changes[1]!.id, 'decline'))).toMatchObject({ state: 'declined' })
  })

  it('keeps what it changed in sight when it fails half way', async () => {
    const { teacher } = await school()
    const conversation = newId()
    says(request => toolResults(request.messages).size ? { content: '', finish_reason: 'stop' } : { tool_calls: [toolCall('1', 'save_course', { title: 'First aid', summary: '', subjectId: null })] })
    expect((await teacher.ask(conversation)).turn).toMatchObject({ reply: '', changes: [{ act: 'created', undo: true }] })
    expect((await teacher.open(conversation)).turns).toHaveLength(1)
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
      await expectStatus(org.call(await org.member('bob', 'learner-with-tutor'), `/assistant/conversations/${conversation}/runs/${id}/stop`, 'POST'), 204)
      await expectStatus(org.call(learner, `/assistant/conversations/${conversation}/runs/${id}/stop`, 'POST'), 204)
    })
    expect(await alice.ask(conversation, { id })).toMatchObject({ error: 'assistant_stopped' })
    expect((await alice.read(conversation)).status).toBe(404)
    says('Now.')
    expect(await alice.ask(conversation)).toMatchObject({ turn: { index: 1, reply: 'Now.' } })
  })

  it('goes on when its page is closed, for any page of the same person to come back to', async () => {
    const org = await organization()
    await giveModel(org)
    const [learner, other] = [await org.member('alice', 'learner-with-tutor'), await org.member('bob', 'learner-with-tutor')]
    const [alice, conversation, id] = [talking(org, learner), newId(), newId()]
    const held = Promise.withResolvers<void>()
    says(request => toolResults(request.messages).size ? { content: 'It is three.' } : { content: 'Let me see.', tool_calls: [toolCall('1', 'calculate', { operation: 'add', left: 1, right: 2 })] })
    modelProvider.duringNextInference(async () => {})
    modelProvider.duringNextInference(() => held.promise)
    const page = (await alice.post(conversation, { id, question: 'What is it?' })).body!.getReader()
    await page.read()
    await page.cancel()

    // It has no turn yet, so no list has it, and still it is found.
    await vi.waitFor(async () => expect(await alice.running()).toEqual({ conversation, turns: [], before: null }))
    expect((await alice.list()).items).toEqual([])
    const [back, twice] = [alice.follow(await alice.join(conversation)), alice.follow(await alice.post(conversation, { id, question: 'What is it?' }))]
    expect((await talking(org, other).join(conversation)).status).toBe(404)
    expect(await talking(org, other).running()).toBeNull()
    held.resolve()
    for (const answered of [await back, await twice]) expect(answered).toMatchObject({ asked: { id, question: 'What is it?', about: null, picture: null }, turn: { id, reply: 'It is three.' } })
    expect((await back).events.at(-1)).toEqual({ text: 'It is three.' })
    expect(await alice.running()).toBeNull()
    expect(await alice.open(conversation)).toMatchObject({ turns: [{ id }], running: false })
    expect(await count('SELECT COUNT(*) AS count FROM assistant_runs WHERE conversation_id = ?', conversation)).toBe(1)
  })

  it('is ended when its object was started again, with what it had changed in sight', async () => {
    const org = await organization()
    await giveModel(org)
    const [teacher, conversation] = [talking(org, org.owner), newId()]
    const run = () => env.CONVERSATION_RUNS.getByName(`${org.id}/${conversation}`)
    const lose = async (...replies: Reply[]) => {
      const held = Promise.withResolvers<void>()
      const asked = modelProvider.calls.length + replies.length + 1
      says(request => replies[toolResults(request.messages).size] ?? { content: 'Too late.' })
      for (const _reply of replies) modelProvider.duringNextInference(async () => {})
      modelProvider.duringNextInference(() => held.promise)
      const page = await teacher.post(conversation, { previous: (await teacher.read(conversation)).status === 200 ? 1 : 0 })
      const heard = page.text().catch(() => '')
      await vi.waitFor(() => expect(modelProvider.calls).toHaveLength(asked))
      // It breaks off, as when a new version is deployed.
      await runInDurableObject(run(), (_object, state) => state.abort()).catch(() => undefined)
      held.resolve()
      await heard
    }
    await lose({ tool_calls: [toolCall('1', 'save_course', { title: 'First aid', summary: '', subjectId: null })] })
    // The next look at it, by the alarm or by anyone who asks, ends it.
    expect(await runDurableObjectAlarm(run())).toBe(true)
    expect((await teacher.open(conversation)).turns).toMatchObject([{ reply: '', changes: [{ act: 'created', undo: true }] }])
    expect(await runDurableObjectAlarm(run())).toBe(false)
    await lose()
    expect((await teacher.join(conversation)).status).toBe(404)
    expect(await teacher.open(conversation)).toMatchObject({ running: false, turns: [{ index: 1 }] })
    says('Now.')
    expect(await teacher.ask(conversation, { previous: 1 })).toMatchObject({ turn: { index: 2, reply: 'Now.' } })
  })

  it('is stopped once it has taken as long as it may', async () => {
    const org = await organization()
    await giveModel(org)
    const [teacher, conversation] = [talking(org, org.owner), newId()]
    says(request => toolResults(request.messages).size ? { content: 'Too late.' } : { tool_calls: [toolCall('1', 'calculate', { operation: 'add', left: 1, right: 2 })] })
    modelProvider.duringNextInference(async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + assistantLimits.runMs + 1 })
      await runDurableObjectAlarm(env.CONVERSATION_RUNS.getByName(`${org.id}/${conversation}`))
      vi.useRealTimers()
    })
    expect(await teacher.ask(conversation)).toMatchObject({ error: 'assistant_stopped' })
  })

  it('ends with its conversation, which stays deleted, also after it changed something', async () => {
    const org = await organization()
    await giveModel(org)
    const [teacher, conversation] = [talking(org, org.owner), newId()]
    says('Hello.')
    await teacher.ask(conversation)
    says(request => toolResults(request.messages).size ? { content: 'Too late.' } : { tool_calls: [toolCall('1', 'save_course', { title: 'First aid', summary: '', subjectId: null })] })
    // The first request answers with the change. The conversation goes while the next is under way.
    modelProvider.duringNextInference(async () => {})
    modelProvider.duringNextInference(async () => expectStatus(org.call(org.owner, `/assistant/conversations/${conversation}`, 'DELETE'), 204))
    expect(await teacher.ask(conversation, { previous: 1 })).toMatchObject({ error: 'assistant_stopped' })
    expect((await teacher.read(conversation)).status).toBe(404)
    expect((await json(await org.call(org.owner, '/assistant/conversations'))).items).toEqual([])
    // What it had drafted is there, as if made by hand.
    expect((await json(await org.call(org.owner, '/collections'))).items).toMatchObject([{ title: 'First aid' }])
    says('Now.')
    expect(await teacher.ask(newId())).toMatchObject({ turn: { index: 1, reply: 'Now.' } })
  })

  it('counts what it used, is bounded, and records its words only for who allows it', async () => {
    const org = await organization()
    await giveModel(org)
    const learner = await org.member('alice', 'learner-with-tutor')
    const alice = talking(org, learner)
    // A model that never stops looking things up is given no tools for its last request.
    says(request => request.tool_choice === 'none' ? { content: 'With what I have.' } : { tool_calls: [toolCall(newId(), 'calculate', { operation: 'add', left: 1, right: 2 })] })
    expect(await alice.ask(newId())).toMatchObject({ turn: { reply: 'With what I have.' } })
    expect(modelProvider.calls).toHaveLength(assistantLimits.talk.steps)
    expect(await usedTokens(org, learner.id)).toBe(assistantLimits.talk.steps * requestTokens)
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
