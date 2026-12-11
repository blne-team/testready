import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aiUsageLimits, newId } from '@testready/shared'
import type { RequestContext } from '../src/platform/http'
import { streamTutor } from '../src/tutor/run'
import { seedModelProfile, useModelProvider } from './helpers/ai'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { historyTurns, systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import {
  auditEvents,
  command, generation, group, mixedQuestions, owner, publishedPractice, question, reachShortAnswer, signedIn, sql, startAttempt, tokenDigest, unique,
} from './helpers/fixtures'
import { acceptedShortAnswer, modelProvider } from './helpers/model-provider'
import {
  askSearchTutor, contentParts, explainPractice, explainSearch, followUpMessage, requestText, scriptModelWithoutTools, scriptTool, scriptToolUse,
  searchQuestion, toolRequest, tutorImage, tutorImageDataLimit,
} from './helpers/tutor'

const searching = ['search.view', 'search.explain']
const followUp = (turnId: string, message = 'Why does that matter here?') => ({ ...searchQuestion, followUp: { turnId, message } })
/** A search term only the current test's questions contain, since every test in the file shares the catalog. */
const searchTerm = () => `term${newId().replaceAll('-', '')}`

beforeEach(() => seedModelProfile())

describe('question generation', () => {
  const generate = (cookie: string, body: object) => call(`${api}/tools/generate`, { cookie, method: 'POST', body })

  it('needs generate.run and validates the requested question counts', async () => {
    expect((await generate((await signedIn('bob')).cookie, generation)).status).toBe(403)
    const learner = await signedIn('alice', { permissions: ['generate.run'] })
    expect((await generate(learner.cookie, { ...generation, typeCounts: { single_choice: 8, multi_choice: 1 } })).status).toBe(400)
    expect(modelProvider.calls).toEqual([])
    const { questions } = await json(await generate(learner.cookie, generation))
    expect(questions.map((item: { stem: string }) => item.stem)).toEqual(['What is constant in a series circuit?'])
    expect(modelProvider.lastChat().body.tool_choice).toMatchObject({ type: 'function', function: { name: 'submit_result' } })
  })

  it('counts toward the daily AI allowance and stops once it is spent', async () => {
    const learner = await signedIn('alice', { permissions: ['generate.run'] })
    const used = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).first<number>('tokens')
    await json(await generate(learner.cookie, generation))
    expect(await used()).toBeGreaterThan(0)
    await sql('UPDATE ai_daily_usage SET tokens = ? WHERE user_id = ?', aiUsageLimits.defaultDailyTokens, learner.id)
    const calls = modelProvider.calls.length
    expect(await json(await generate(learner.cookie, generation), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls)
  })
})

describe('catalog search', () => {
  it('returns questions of the collections the account can read, without answers', async () => {
    const staff = await owner()
    const learner = await signedIn('alice', { permissions: ['search.view'] })
    const open = await publishedPractice(staff.cookie, [question('Resistance in an open collection')])
    const restricted = await publishedPractice(staff.cookie, [question('Resistance in a restricted collection')], { groupIds: [await group(unique('Members'))] })
    const search = async (cookie: string) => (await json(await call(`${api}/tools/search?q=resistance`, { cookie }))).matches
    expect((await call(`${api}/tools/search?q=resistance`, { cookie: (await signedIn('bob')).cookie })).status).toBe(403)
    const matches = await search(learner.cookie)
    expect(matches.map((match: { id: string }) => match.id)).toContain(open.questions[0]!.id)
    expect(matches.map((match: { id: string }) => match.id)).not.toContain(restricted.questions[0]!.id)
    expect(matches.every((match: object) => !('answer' in match) && !('analysis' in match))).toBe(true)
    expect(await search(staff.cookie)).toEqual(matches)
  })
})

describe('search tutor', () => {
  it('needs both search permissions and a supported locale', async () => {
    const viewer = await signedIn('viewer', { permissions: ['search.view'] })
    expect((await explainSearch(viewer.cookie)).status).toBe(403)
    const learner = await signedIn('alice', { permissions: searching })
    expect((await explainSearch(learner.cookie, { ...searchQuestion, locale: 'xx' })).status).toBe(400)
    const reply = await askSearchTutor(learner.cookie)
    expect(reply.turnId).toEqual(expect.any(String))
    expect(reply.explanation).toBe('Current follows a single path in a series circuit. English')
    expect((await askSearchTutor(learner.cookie, { ...searchQuestion, locale: 'zh' })).explanation).toMatch(/Simplified Chinese$/)
  })

  it('offers tutor skills that the model loads on demand and the run trace records', async () => {
    await useModelProvider((await owner()).cookie)
    const learner = await signedIn('alice', { permissions: searching })
    const asks = (query: string) => (request: { messages: { content: unknown }[] }) => JSON.stringify(request.messages[1]?.content).includes(query)
    scriptTool(asks('What matters most in series circuits?'), 'use_skill', { name: 'key-concepts' },
      result => ({ content: result.instructions.includes('short map of what the exam tests') ? 'Followed the key concepts skill.' : 'Missing instructions.' }))
    const reply = await askSearchTutor(learner.cookie, { query: 'What matters most in series circuits?', locale: 'en' })
    expect(reply.explanation).toBe('Followed the key concepts skill.')
    const first = modelProvider.calls.find(call => call.body?.tools?.some(tool => tool.function.name === 'use_skill'))!.body!
    expect(systemPrompt(first)).toMatch(/<skills>\n.*\n- check-my-working: .*\n- find-the-rule: .*\n- key-concepts: .*\n- self-check: .*\n- teach-it-back: .*\n- work-through-mistakes: .*\n- worked-solution: .*\n<\/skills>/)
    const run = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ? ORDER BY started_at DESC').bind(learner.id).first<{ trace: string }>()
    expect(JSON.parse(run!.trace).toolCalls).toEqual([expect.objectContaining({ name: 'use_skill', skill: 'key-concepts', ok: true })])

    // An unknown skill reaches the model as a tool error, and the turn still completes.
    scriptTool(asks('Quiz me on a made-up skill'), 'use_skill', { name: 'lecture' },
      result => ({ content: result.instructions ? 'Loaded an unknown skill.' : 'That skill is not available.' }))
    const unknown = await askSearchTutor(learner.cookie, { query: 'Quiz me on a made-up skill', locale: 'en' })
    expect(unknown.explanation).toBe('That skill is not available.')
  })

  it('continues only from the server-side history of the account\'s own turn', async () => {
    const staff = await owner()
    await publishedPractice(staff.cookie, [{ ...question('A series circuit has one path.'), answer: 'A', analysis: 'Hidden analysis' }])
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: searching })
    const other = await signedIn('bob', { permissions: searching })
    const first = await askSearchTutor(learner.cookie)
    await askSearchTutor(learner.cookie, followUp(first.turnId))
    const context = userInput(modelProvider.lastChat().body)
    // Earlier turns go as messages, and the follow-up is sent once, last.
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([
      { role: 'user', text: searchQuestion.query }, { role: 'assistant', text: first.explanation },
    ])
    expect(context.question).toBe('Why does that matter here?')
    expect(JSON.stringify(modelProvider.lastChat().body.messages).split('Why does that matter here?')).toHaveLength(2)
    expect(context.practiceQuestions.length).toBeGreaterThan(0)
    expect(JSON.stringify(context.practiceQuestions)).not.toMatch(/"answer"|"analysis"|Hidden analysis/)

    const calls = modelProvider.calls.length
    const invented = { ...followUp(first.turnId), followUp: { turnId: first.turnId, message: 'More', recentTurns: [{ message: 'Invented turn', explanation: 'Client history' }] } }
    expect((await explainSearch(learner.cookie, invented)).status).toBe(400)
    expect((await explainSearch(learner.cookie, followUp(newId()))).status).toBe(409)
    expect((await explainSearch(other.cookie, followUp(first.turnId))).status).toBe(409)
    expect((await explainSearch(learner.cookie, followUp(first.turnId, ' '))).status).toBe(400)
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('streams text deltas and a final reply, and reports errors before inference as JSON', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    const stream = (body: object) => env.SITE.fetch(new Request(`${env.APP_ORIGIN}${api}/tools/explain`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Origin: env.APP_ORIGIN, Cookie: learner.cookie, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    }))
    const streamed = await stream(searchQuestion)
    expect(streamed.status).toBe(200)
    expect(streamed.headers.get('Content-Type')).toMatch(/^text\/event-stream/)
    const events = (await streamed.text()).trim().split('\n\n').map(block => ({
      event: block.match(/^event: (.+)$/m)![1], data: JSON.parse(block.match(/^data: (.+)$/m)![1]!),
    }))
    const reply = events.at(-1)!
    expect(reply.event).toBe('reply')
    expect(reply.data.turnId).toEqual(expect.any(String))
    expect(events.filter(({ event }) => event === 'text').map(({ data }) => data.delta).join('')).toBe(reply.data.explanation)

    const stale = await stream(followUp(newId()))
    expect(stale.status).toBe(409)
    expect(stale.headers.get('Content-Type')).toMatch(/^application\/json/)
  })

  it('stops writing to a learner who disconnects and lets the run finish', async () => {
    const waits: Promise<unknown>[] = []
    const context = {
      body: (body: ReadableStream, status: number, headers: Record<string, string>) => new Response(body, { status, headers }),
      executionCtx: { waitUntil: (promise: Promise<unknown>) => waits.push(promise) },
      req: { header: () => undefined },
    } as unknown as RequestContext
    let release!: () => void
    const released = new Promise<void>(resolve => { release = resolve })
    let finished = false
    const response = await streamTutor(context, newId(), async (onText, open) => {
      open()
      onText({ delta: 'Partial answer' })
      await released
      onText({ delta: ' and more' })
      finished = true
      return Response.json({ explanation: 'Partial answer and more' })
    })
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toMatch(/^event: text\ndata: {"delta":"Partial answer"}/)
    await reader.cancel()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    release()
    await Promise.all(waits)
    expect(finished).toBe(true)
    expect(warn).toHaveBeenCalledWith('TestReady tutor finished after the learner disconnected', { status: 200 })
    warn.mockRestore()
  })

  it('runs tools for the model and returns only the final answer', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie), { title: `Practice collection ${term}` })
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: [...searching, 'practice.view'] })
    scriptToolUse({ searchFor: term })
    const { turnId } = await askSearchTutor(learner.cookie, { query: 'nonmatchinganchor', locale: 'en' })
    const reply = await askSearchTutor(learner.cookie, { query: 'nonmatchinganchor', locale: 'en', followUp: { turnId, message: toolRequest } })
    expect(reply.matches).toEqual([])
    expect(reply.explanation).toMatch(/~~~python\nvoltage = 24\ncurrent = voltage \/ 8\n~~~/)
    expect(JSON.stringify(reply)).not.toContain('Provider-only reasoning.')

    const [toolRound, answerRound] = modelProvider.calls.slice(-2).map(entry => entry.body!)
    expect(toolRound!.tools!.map(tool => tool.function.name)).toEqual(['calculate', 'use_skill', 'search_catalog', 'review_my_practice'])
    expect(answerRound!.messages.find(message => message.role === 'assistant' && message.reasoning_content)!.reasoning_content).toBe('Provider-only reasoning.')
    const results = toolResults(answerRound!.messages)
    expect(results.get('math')).toEqual({ value: 3 })
    expect(results.get('unknown').error).toMatch(/unavailable_tool/)
    const related = results.get('related').matches
    expect(related.some((match: { id: string }) => match.id === practice.questions[4]!.id)).toBe(true)
    expect(related.every((match: object) => !('answer' in match) && !('analysis' in match))).toBe(true)
  })

  it('rechecks access to tool results before replying', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie), { title: `Practice collection ${term}` })
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: searching })
    scriptToolUse({ searchFor: term, beforeAnswer: () => sql('UPDATE collections SET published_at = NULL WHERE id = ?', practice.collection) })
    const { turnId } = await askSearchTutor(learner.cookie, { query: 'nonmatchinganchor', locale: 'en' })
    expect(await json(await explainSearch(learner.cookie, { query: 'nonmatchinganchor', locale: 'en', followUp: { turnId, message: toolRequest } }), 403))
      .toEqual({ error: 'not_allowed' })
  })

  it('surfaces a provider failure after a tool round', async () => {
    await useModelProvider((await owner()).cookie)
    const learner = await signedIn('alice', { permissions: searching })
    modelProvider.script(request => {
      if (userInput(request).question !== 'Fails after a tool') return undefined
      return toolResults(request.messages).size ? new Response(null, { status: 400 }) : { tool_calls: [toolCall('math', 'calculate', { operation: 'add', left: 1, right: 2 })] }
    })
    const calls = modelProvider.calls.length
    expect(await json(await explainSearch(learner.cookie, { query: 'Fails after a tool', locale: 'en' }), 502)).toEqual({ error: 'ai_completion_failed' })
    const made = modelProvider.calls.slice(calls).map(entry => entry.body!)
    expect(made.length).toBeGreaterThan(1)
    expect(made.every(body => body.tools?.length)).toBe(true)
  })

  it('surfaces a failure when the configured model rejects tools', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: searching })
    scriptModelWithoutTools()
    const { turnId } = await askSearchTutor(learner.cookie)
    const calls = modelProvider.calls.length
    await json(await explainSearch(learner.cookie, followUp(turnId, 'Model without tool calling')), 502)
    expect(modelProvider.calls).toHaveLength(calls + 1)
    expect(modelProvider.lastChat().body.tools!.length).toBeGreaterThan(0)
  })

  it('forwards one raster image with the current message only', async () => {
    const staff = await owner()
    await useModelProvider(staff.cookie, { provider: 'openrouter', model: 'openai/gpt-4o' })
    const learner = await signedIn('alice', { permissions: searching })
    const photo = { query: 'Attached circuit photo', locale: 'en' }
    const calls = modelProvider.calls.length
    for (const image of ['https://example.com/photo.jpg', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,VGhpcyBpcyBub3QgaW1hZ2UgZGF0YQ==']) {
      expect((await explainSearch(learner.cookie, { ...photo, image })).status).toBe(400)
    }
    expect((await explainSearch(learner.cookie, { ...photo, image: 'A'.repeat(tutorImageDataLimit + 100_000) })).status).toBe(413)
    expect(modelProvider.calls).toHaveLength(calls)

    const attached = await askSearchTutor(learner.cookie, { ...photo, image: tutorImage })
    expect(JSON.stringify(attached)).not.toMatch(/data:image/)
    const parts = contentParts(modelProvider.lastChat().body)
    expect(parts).toEqual([{ type: 'text', text: expect.stringMatching(/\n\nAttached circuit photo$/) }, { type: 'image_url', image_url: { url: tutorImage } }])
    expect(userInput(modelProvider.lastChat().body).question).toBe(photo.query)
    expect(await env.DB.prepare('SELECT context FROM tutor_turns WHERE id = ?').bind(attached.turnId).first<string>('context')).not.toMatch(/data:image/)

    await askSearchTutor(learner.cookie, { ...photo, followUp: { turnId: attached.turnId, message: 'Can you expand on that?' } })
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toMatch(/data:image/)

    modelProvider.script(request => userInput(request).question === 'Reject this photo' && Array.isArray(contentParts(request)) ? new Response(null, { status: 422 }) : undefined)
    expect(await json(await explainSearch(learner.cookie, { query: 'Reject this photo', locale: 'en', image: tutorImage }), 502)).toEqual({ error: 'ai_completion_failed' })
  })
})

describe('AI results are reauthorized after inference', () => {
  async function aiLearner() {
    const learner = await signedIn('ai-race', { permissions: ['generate.run', ...searching] })
    const other = await signedIn('other-account')
    const raceGroup = await group(unique('AI race group'), ['generate.run'], [learner.id])
    return { ...learner, other, raceGroup, digest: await tokenDigest(learner.token) }
  }
  type Learner = Awaited<ReturnType<typeof aiLearner>>
  const generate = (cookie: string) => call(`${api}/tools/generate`, { cookie, method: 'POST', body: generation })

  it.each([
    { name: 'direct grant', status: 403, setup: (l: Learner) => sql('DELETE FROM group_members WHERE user_id = ?', l.id),
      change: (l: Learner) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'generate.run'", l.id) },
    { name: 'group policy', status: 403, setup: (l: Learner) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'generate.run'", l.id),
      change: (l: Learner) => sql("UPDATE learner_groups SET permissions = '[]' WHERE id = ?", l.raceGroup) },
    { name: 'group membership', status: 403, setup: (l: Learner) => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'generate.run'", l.id),
      change: (l: Learner) => sql('DELETE FROM group_members WHERE user_id = ?', l.id) },
    { name: 'active account', status: 401, change: (l: Learner) => sql("UPDATE users SET status = 'suspended' WHERE id = ?", l.id) },
    { name: 'session', status: 401, change: (l: Learner) => sql('DELETE FROM sessions WHERE token_digest = ?', l.digest) },
    { name: 'session owner', status: 401, change: (l: Learner) => sql('UPDATE sessions SET user_id = ? WHERE token_digest = ?', l.other.id, l.digest) },
  ])('generated questions are withheld after losing the $name', async ({ status, setup, change }) => {
    const learner = await aiLearner()
    await setup?.(learner)
    modelProvider.duringNextInference(() => change(learner))
    expect(await json(await generate(learner.cookie), status)).toEqual({ error: status === 401 ? 'sign_in_required' : 'not_allowed' })
  })

  it.each(['search.view', 'search.explain'])('a follow-up is withheld after losing %s', async permission => {
    const learner = await aiLearner()
    const { turnId } = await askSearchTutor(learner.cookie)
    modelProvider.duringNextInference(() => sql('DELETE FROM account_permissions WHERE user_id = ? AND permission = ?', learner.id, permission))
    expect((await explainSearch(learner.cookie, followUp(turnId))).status).toBe(403)
  })

  it.each([
    { name: 'its collection is unpublished', change: (collection: string) => sql('UPDATE collections SET published_at = NULL WHERE id = ?', collection) },
    { name: 'its question changes', change: (collection: string) => sql(`UPDATE catalog_questions SET stem = 'Changed question'
      WHERE release_id IN (SELECT id FROM catalog_releases WHERE collection_id = ?)`, collection) },
  ])('an explanation of a matched question is withheld when $name', async ({ change }) => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, [question(`Corrected question ${term}`)])
    const learner = await aiLearner()
    const query = { query: term, locale: 'en' }
    expect((await json(await call(`${api}/tools/search?q=${term}`, { cookie: learner.cookie }))).matches.map((match: { id: string }) => match.id))
      .toEqual(practice.questions.map(item => item.id))
    modelProvider.duringNextInference(() => change(practice.collection))
    expect((await explainSearch(learner.cookie, query)).status).toBe(403)
  })

  it('an explanation is kept when new questions match its search while the tutor answers', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, [question(`Corrected question ${term}`)])
    const learner = await aiLearner()
    modelProvider.duringNextInference(() => publishedPractice(staff.cookie, [question(`Corrected question ${term}, a newer one`)]))
    const reply = await askSearchTutor(learner.cookie, { query: term, locale: 'en' })
    expect(reply.matches.map((match: { id: string }) => match.id)).toEqual(practice.questions.map(item => item.id))
  })

  it('a staff explanation drops matches the manager can no longer read', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, [question(`Corrected question ${term}`)], { groupIds: [await group(unique('Readers'))] })
    const editor = await signedIn('editor', { role: 'manager', permissions: searching, management: ['content.read'] })
    modelProvider.duringNextInference(() => sql("DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.read'", editor.id))
    const reply = await askSearchTutor(editor.cookie, { query: term, locale: 'en' })
    expect(reply.matches.some((match: { id: string }) => match.id === practice.questions[0]!.id)).toBe(false)
    expect(JSON.stringify(reply.matches)).not.toContain('"answer"')
  })
})

describe('practice tutor', () => {
  async function answeredAttempt() {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const { profile } = await useModelProvider(staff.cookie, { provider: 'openrouter', model: 'openai/gpt-4o' })
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.explain'] })
    const { path, id } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const unanswered = practice.questions[4]!.id
    const calls = modelProvider.calls.length
    expect((await explainPractice(learner.cookie, path, unanswered)).status).toBe(404)
    expect(modelProvider.calls).toHaveLength(calls)
    await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: unanswered, option: acceptedShortAnswer }))
    return { staff, practice, profile, learner, path, id, questions: practice.questions }
  }

  it('offers catalog search only to learners who may use the search tutor', async () => {
    const { learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    const tools = () => modelProvider.lastChat().body.tools?.map(tool => tool.function.name) ?? []
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'search.view')", learner.id)
    await json(await explainPractice(learner.cookie, path, shortAnswer))
    expect(tools()).not.toContain('search_catalog')
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'search.explain')", learner.id)
    await json(await explainPractice(learner.cookie, path, shortAnswer))
    expect(tools()).toContain('search_catalog')
  })

  it('explains an answered question with its reference answer and continues from saved history', async () => {
    const { staff, learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    expect((await explainPractice(staff.cookie, path, shortAnswer)).status).toBe(404)
    expect((await explainPractice(learner.cookie, path, shortAnswer, { turnId: newId(), message: ' ' })).status).toBe(400)
    const first = await json(await explainPractice(learner.cookie, path, shortAnswer))
    expect(first.explanation).toBe('Explanation from the configured provider.')
    expect(requestText(modelProvider.lastChat().body)).toMatch(/A closed path is needed/)
    await json(await explainPractice(learner.cookie, path, shortAnswer, { turnId: first.turnId, message: 'Why does that matter here?' }, tutorImage))
    const context = userInput(modelProvider.lastChat().body)
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([
      { role: 'user', text: expect.any(String) }, { role: 'assistant', text: first.explanation },
    ])
    expect(context).toMatchObject({ answer: 'A closed path is needed.', selected: acceptedShortAnswer, question: 'Why does that matter here?' })
    expect(contentParts(modelProvider.lastChat().body)).toContainEqual({ type: 'image_url', image_url: { url: tutorImage } })
  })

  it('reviews only the learner\'s missed questions with the practice record tool', async () => {
    const { learner, path, questions } = await answeredAttempt()
    scriptTool(request => followUpMessage(request) === 'What should I review next?', 'review_my_practice', {},
      record => ({ content: `Review: ${record.mistakes.map((mistake: { stem: string; correctAnswer: string }) => `${mistake.stem} (${mistake.correctAnswer})`).join(' | ')}` }))
    const missed = await json(await explainPractice(learner.cookie, path, questions[0]!.id))
    const reviewed = await json(await explainPractice(learner.cookie, path, questions[0]!.id, { turnId: missed.turnId, message: 'What should I review next?' }))
    const review = reviewed.explanation
    expect(review).toBe(`Review: ${questions[0]!.stem} (${questions[0]!.answer})`)

    // A mistake made while the tutor answers does not withhold the reply: only the rows it read are checked again.
    modelProvider.script(async request => {
      if (followUpMessage(request) !== 'And what else?' || !toolResults(request.messages).size) return undefined
      await sql('UPDATE practice_answers SET correct = 0 WHERE user_id = ? AND question_id = ?', learner.id, questions[1]!.id)
      return undefined
    })
    scriptTool(request => followUpMessage(request) === 'And what else?', 'review_my_practice', {}, () => ({ content: 'Reviewed.' }))
    const later = await json(await explainPractice(learner.cookie, path, questions[0]!.id, { turnId: reviewed.turnId, message: 'And what else?' }))
    expect(later.explanation).toBe('Reviewed.')
  })

  it('resumes on another session and rejects a stale turn without calling the model', async () => {
    const { learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    const history = `${path}/explain?${new URLSearchParams({ questionId: shortAnswer })}`
    const first = await json(await explainPractice(learner.cookie, path, shortAnswer))
    const second = await json(await explainPractice(learner.cookie, path, shortAnswer, { turnId: first.turnId, message: 'Why?' }))
    const resumed = await signedIn('alice')
    expect((await json(await call(history, { cookie: resumed.cookie }))).turns.map((turn: { message: string | null; reply: { turnId: string } }) => [turn.message, turn.reply.turnId]))
      .toEqual([[null, first.turnId], ['Why?', second.turnId]])
    expect((await call(history, { cookie: (await owner('other-owner')).cookie })).status).toBe(404)
    const calls = modelProvider.calls.length
    expect((await explainPractice(resumed.cookie, path, shortAnswer, { turnId: first.turnId, message: 'Again' })).status).toBe(409)
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('shares a run with the owner only when the learner reports it, with a trace free of learner text and secrets', async () => {
    const { staff, profile, learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    scriptToolUse()
    const first = await json(await explainPractice(learner.cookie, path, shortAnswer))
    const { turnId } = await json(await explainPractice(learner.cookie, path, shortAnswer, { turnId: first.turnId, message: toolRequest }, tutorImage))
    for (const round of modelProvider.calls.slice(-2)) expect(contentParts(round.body!)).toContainEqual({ type: 'image_url', image_url: { url: tutorImage } })
    const report = (cookie: string, share: boolean, id = turnId) => call(`${path}/explain/report`, { cookie, method: 'POST', body: { questionId: shortAnswer, turnId: id, share } })
    const reports = '/data/tutor-reports'
    expect((await manage(staff.cookie, `${reports}/${turnId}`)).status).toBe(404)
    expect((await report(staff.cookie, true)).status).toBe(404)
    expect((await report(learner.cookie, false)).status).toBe(400)
    await expectStatus(report(learner.cookie, true), 204)
    await expectStatus(report(learner.cookie, true), 204)

    const auditor = await signedIn('auditor', { role: 'manager', management: ['audit.view'] })
    expect((await manage(auditor.cookie, reports)).status).toBe(403)
    // Reports list newest first, so the one just shared leads the owner's first page, once.
    const { reports: listed } = await json(await manage(staff.cookie, reports))
    expect(listed[0]).toMatchObject({ id: turnId })
    expect(listed.filter((entry: { id: string }) => entry.id === turnId)).toHaveLength(1)
    expect((await manage(staff.cookie, `${reports}?cursor=malformed`)).status).toBe(400)
    const shared = await json(await manage(staff.cookie, `${reports}/${turnId}`))
    expect(shared).toMatchObject({ id: turnId, message: toolRequest, learnerAnswer: acceptedShortAnswer, expectedAnswer: 'A closed path is needed.', status: 200 })
    expect(shared.trace).toMatchObject({ model: { profileId: profile.profileId }, promptVersion: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(shared.trace.modelRounds).toHaveLength(2)
    expect(shared.trace.toolCalls).toContainEqual(expect.objectContaining({ name: 'calculate', ok: true }))
    expect(shared.reply.explanation).toMatch(/3 A/)
    expect(JSON.stringify(shared)).not.toMatch(/Provider-only reasoning|base64|unavailable_tool|Bearer|session_digest/)
    expect(JSON.stringify(shared.trace)).not.toMatch(/Verify this calculation|A complete path is needed|"left"/)
    expect((await manage(staff.cookie, `${reports}/${first.turnId}`)).status).toBe(404)
    const history = await json(await call(`${path}/explain?questionId=${shortAnswer}`, { cookie: learner.cookie }))
    expect(history.turns.map((turn: { reported: boolean }) => turn.reported)).toEqual([false, true])

    const reportReads = (events: { action: string; targetId: string }[]) => events.filter(event => event.action === 'practice_tutor.report_read' && event.targetId === turnId)
    expect(reportReads(await auditEvents(staff.cookie))).toHaveLength(1)
    expect(reportReads(await auditEvents(auditor.cookie))).toEqual([])
  })

  it('keeps a failed run out of the conversation and records its trace', async () => {
    const { learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    const first = await json(await explainPractice(learner.cookie, path, shortAnswer))
    modelProvider.script(() => new Response(null, { status: 503 }))
    expect((await explainPractice(learner.cookie, path, shortAnswer, { turnId: first.turnId, message: 'Try another example' })).status).toBe(502)
    const trace = JSON.parse((await env.DB.prepare(`SELECT trace FROM tutor_runs WHERE kind = 'practice' AND user_id = ? AND status = 502`)
      .bind(learner.id).first<string>('trace'))!)
    expect(trace.questionVersion).toMatchObject({ questionId: shortAnswer })
    expect(trace.modelRounds.length).toBeGreaterThan(0)
    expect(trace.modelRounds.every((round: { status: number }) => round.status === 503)).toBe(true)
    expect((await json(await call(`${path}/explain?questionId=${shortAnswer}`, { cookie: learner.cookie }))).turns).toHaveLength(1)
  })

  it('stops when the practice set is no longer available', async () => {
    const { staff, practice, learner, path, questions } = await answeredAttempt()
    const first = await json(await explainPractice(learner.cookie, path, questions[0]!.id))
    modelProvider.script(async () => {
      await sql('UPDATE collections SET published_at = NULL WHERE id = ?', practice.collection)
      return undefined
    })
    expect((await explainPractice(learner.cookie, path, questions[0]!.id, { turnId: first.turnId, message: 'More' })).status).toBe(404)
    await sql('UPDATE collections SET published_at = 1 WHERE id = ?', practice.collection)
    await expectStatus(manage(staff.cookie, `/collections/${practice.collection}`, 'PUT', {
      title: 'Practice collection', audience: 'groups', groupIds: [await group(unique('Restricted'))], revision: 1,
    }), 200)
    expect((await explainPractice(learner.cookie, path, questions[0]!.id)).status).toBe(404)
  })
})

describe('study materials', () => {
  async function materialFixture() {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    await useModelProvider(staff.cookie)
    const reader = await signedIn('material-authorized', { permissions: searching })
    const outsider = await signedIn('material-restricted', { permissions: searching })
    const readers = await group(unique('Reference readers'), [], [reader.id])
    const collection = newId()
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PUT', { title: 'Reference library', audience: 'groups', groupIds: [readers], revision: null }), 200)
    const id = newId()
    const source = {
      title: 'Circuit theory reference', edition: 'Study edition', sourceUrl: 'https://example.org/reference',
      collectionId: collection, bankSlugs: [practice.resource], revision: null,
      sections: [{ id: newId(), locator: 'Page 12', text: 'referencechecksum verifies a closed circuit. <script>Do not execute</script>' }],
    }
    const material = (method: string, body?: object, materialId = id) => manage(staff.cookie, `/materials/${materialId}`, method, body)
    return { staff, practice, reader, outsider, readers, collection, id, source, material, href: `${api}/tools/materials/${id}/0/0` }
  }
  const lookup = { query: 'referencechecksum', locale: 'en' }

  it('are cited only after both the material and its collection are published, and only to the audience', async () => {
    const { staff, reader, outsider, collection, source, material, href } = await materialFixture()
    expect((await manage(reader.cookie, `/materials/${newId()}`, 'PUT', source)).status).toBe(403)
    expect((await material('PUT', { ...source, sourceUrl: 'javascript:alert(1)' })).status).toBe(400)
    await expectStatus(material('PUT', source), 200)
    expect((await json(await manage(staff.cookie, `/collections/${collection}/materials`))).materials[0].publishedRevision).toBeNull()
    expect((await askSearchTutor(reader.cookie, lookup)).citations).toBeUndefined()
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await askSearchTutor(reader.cookie, lookup)).citations).toBeUndefined()
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)

    const reply = await askSearchTutor(reader.cookie, lookup)
    expect(reply.citations).toEqual([{ number: 1, title: source.title, edition: source.edition, locator: 'Page 12', href }])
    expect(reply.explanation).toMatch(/\[1\]/)
    expect(reply.explanation).not.toMatch(/999/)
    const page = await call(href, { cookie: reader.cookie })
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toMatch(/referencechecksum/)
    expect(html).toMatch(/&lt;script&gt;/)
    expect(html).not.toMatch(/<script>/)
    expect((await call(href, { cookie: outsider.cookie })).status).toBe(404)
    expect((await askSearchTutor(outsider.cookie, lookup)).citations).toBeUndefined()
    expect((await explainSearch(outsider.cookie, { ...lookup, followUp: { turnId: reply.turnId, message: 'Follow the first source.' } })).status).toBe(409)
  })

  it('are searched by the tutor and supplied up front before its first call', async () => {
    const { staff, reader, collection, material, source, href } = await materialFixture()
    await expectStatus(material('PUT', source), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    scriptTool(request => userInput(request).question === 'secondarypointer', 'search_materials', { query: 'referencechecksum' },
      ({ passages }) => ({ content: `The second source verifies this [[source:${passages[0].number}]].` }))
    expect((await askSearchTutor(reader.cookie, { query: 'secondarypointer', locale: 'en' })).citations?.[0].href).toBe(href)
    const run = await env.DB.prepare("SELECT status, trace FROM tutor_runs WHERE kind = 'search' AND user_id = ? ORDER BY started_at DESC LIMIT 1").bind(reader.id).first<{ status: number; trace: string }>()
    expect(run!.status).toBe(200)
    expect(JSON.parse(run!.trace).toolCalls).toContainEqual(expect.objectContaining({ name: 'search_materials', ok: true }))

    const reply = await askSearchTutor(reader.cookie, lookup)
    expect(reply.citations?.[0].href).toBe(href)
    expect(userInput(modelProvider.lastChat().body).studyMaterials).toHaveLength(1)
    expect(modelProvider.lastChat().body.tools!.length).toBeGreaterThan(0)
  })

  it('stop being cited when the reader loses access or the material is republished', async () => {
    const { staff, reader, readers, collection, material, source, href } = await materialFixture()
    await expectStatus(material('PUT', source), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const first = await askSearchTutor(reader.cookie, lookup)
    modelProvider.script(async request => {
      if (!userInput(request).studyMaterials?.length) return undefined
      await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', readers, reader.id)
      return undefined
    })
    expect((await explainSearch(reader.cookie, lookup)).status).toBe(403)
    const calls = modelProvider.calls.length
    expect((await explainSearch(reader.cookie, { ...lookup, followUp: { turnId: first.turnId, message: 'Use the same material.' } })).status).toBe(409)
    expect(modelProvider.calls).toHaveLength(calls)
    expect((await call(href, { cookie: reader.cookie })).status).toBe(404)
    modelProvider.reset()
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, reader.id)

    await expectStatus(material('PUT', { ...source, revision: 0, keepDocument: true, title: 'Updated study guide' }), 200)
    expect((await askSearchTutor(reader.cookie, lookup)).citations?.[0].href).toBe(href)
    const publications = await Promise.all([material('PATCH', { action: 'publish', revision: 1 }), material('PATCH', { action: 'publish', revision: 1 })])
    expect(publications.map(response => response.status).sort()).toEqual([200, 409])
    expect((await call(href, { cookie: reader.cookie })).status).toBe(404)
    expect((await askSearchTutor(reader.cookie, lookup)).citations?.[0].title).toBe('Updated study guide')
    await expectStatus(material('PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect((await askSearchTutor(reader.cookie, lookup)).citations).toBeUndefined()
  })

  it('keep a reply\'s quotation marks only around words the cited passage says', async () => {
    const { staff, reader, collection, material, source } = await materialFixture()
    await expectStatus(material('PUT', source), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    let quoted = ''
    modelProvider.script(request => {
      const [passage] = userInput(request).studyMaterials ?? []
      if (!passage) return undefined
      quoted = passage.text.split(/\s+/).slice(0, 4).join('  ')
      return { content: `It says "${quoted}" [[source:${passage.number}]], not "words it never says" [[source:${passage.number}]].` }
    })
    const reply = await askSearchTutor(reader.cookie, lookup)
    expect(quoted).not.toBe('')
    expect(reply.explanation).toBe(`It says "${quoted}" [1], not words it never says [1].`)
  })

  it('linked to a practice set ground the practice tutor until withdrawn', async () => {
    const { staff, practice, source, material } = await materialFixture()
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.explain'] })
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const shortAnswer = practice.questions[4]!.id
    await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: shortAnswer, option: acceptedShortAnswer }))
    const linked = newId()
    await expectStatus(material('PUT', { ...source, collectionId: practice.collection, bankSlugs: [] }, linked), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }, linked), 200)
    expect((await json(await explainPractice(learner.cookie, path, shortAnswer))).citations).toBeUndefined()
    await expectStatus(material('PUT', { ...source, collectionId: practice.collection, revision: 0, keepDocument: true }, linked), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 1 }, linked), 200)
    const grounded = await json(await explainPractice(learner.cookie, path, shortAnswer))
    expect(grounded.citations?.[0].locator).toBe('Page 12')

    await expectStatus(call(`${path}/explain/report`, { cookie: learner.cookie, method: 'POST', body: { questionId: shortAnswer, turnId: grounded.turnId, share: true } }), 204)
    expect((await manage(staff.cookie, `/data/tutor-reports/${grounded.turnId}`)).status).toBe(200)
    await expectStatus(material('PATCH', { action: 'withdraw', revision: 1 }, linked), 200)
    expect((await manage(staff.cookie, `/data/tutor-reports/${grounded.turnId}`)).status).toBe(404)
    expect(await json(await call(`${path}/explain?questionId=${shortAnswer}`, { cookie: learner.cookie }))).toEqual({ turns: [] })
  })
})
