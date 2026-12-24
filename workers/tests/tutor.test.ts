import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { newId, type Question } from '@testready/shared'
import { exampleSkills, keepSiteDefault, seedExampleSkills, seedModelProfile, useModelProvider } from './helpers/ai'
import { api, call, expectStatus, json, manage, openCitation } from './helpers/api'
import { saveMaterial, type MaterialInput } from './helpers/materials'
import { historyTurns, systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import { skillMarkdownField } from '../src/tutor/skill-file'
import {
  auditEvents, command, generation, group, mixedQuestions, owner, publishedPractice, question, reachShortAnswer, searching, signedIn, sql, startAttempt, unique, written, asQuestion, choiceItem,
} from './helpers/fixtures'
import { acceptedShortAnswer, defaultExplanation, modelProvider } from './helpers/model-provider'
import {
  askPracticeTutor, askSearchTutor, contentParts, conversationPath, explainPractice, explainSearch, followUpMessage, practiceConversation, practicePlace, reportTurn, requestText, scriptModelWithoutTools, scriptTool, scriptToolUse, searchQuestion, streamTutor, toolRequest, type TurnRef, tutorImage, tutorImageDataLimit,
} from './helpers/tutor'

/** A follow-up of the Search turn `after`. */
const followUp = (after: TurnRef, question = 'Why does that matter here?') => [{ question }, after] as const
/** A turn of a conversation the learner never had. */
const unknownTurn = (): TurnRef => ({ conversationId: newId(), index: 1 })
/** A search term only the current test's questions contain, since every test in the file shares the catalog. */
const searchTerm = () => `term${newId().replaceAll('-', '')}`

beforeAll(() => seedModelProfile())

describe('question generation', () => {
  const generate = (cookie: string, body: object) => call(`${api}/tools/generate`, { cookie, method: 'POST', body })

  it('needs generate.run and validates the requested question counts', async () => {
    expect((await generate((await signedIn('bob')).cookie, generation)).status).toBe(403)
    const learner = await signedIn('alice', { permissions: ['generate.run'] })
    expect((await generate(learner.cookie, { ...generation, typeCounts: { single_choice: 8, multi_choice: 1 } })).status).toBe(400)
    expect(modelProvider.calls).toEqual([])
    const { questions } = await json(await generate(learner.cookie, generation))
    expect(questions.map((question: Question) => question.item.prompt)).toEqual(['What is constant in a series circuit?'])
    expect(modelProvider.lastChat().body.tool_choice).toMatchObject({ type: 'function', function: { name: 'submit_result' } })
    // Questions come back as items in the form they are stored in: option ids by letter and no letter labels on their text.
    const typeCounts = { single_choice: 1, multi_choice: 1, true_false: 1, fill_blank: 1, short_answer: 1 }
    const mixed = (await json(await generate(learner.cookie, { ...generation, typeCounts }))).questions
    expect(mixed.map(({ item }: Question) => item.interaction)).toEqual(mixedQuestions().map(({ item }) => item.interaction))
    // A result whose options carry letter labels is refused, never rewritten.
    modelProvider.script(() => ({ tool_calls: [toolCall('result', 'submit_result', { questions: [{ format: 'single_choice', item: {
      prompt: 'Which is constant?', interaction: { kind: 'choice', multiple: false, options: [{ text: 'A. Current', correct: true }, { text: '(B) Power', correct: false }] },
    } }] })] }))
    const refused = await generate(learner.cookie, generation)
    expect(refused.status).not.toBe(200)
    expect(await refused.json()).toEqual({ error: expect.stringMatching(/^ai_/) })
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
    expect((await explainSearch(learner.cookie, { locale: 'xx' })).status).toBe(400)
    // The reply is written in the learner's interface language, which the prompt names.
    modelProvider.script(request => ({ content: systemPrompt(request).match(/^You tutor one learner in ([^;]+);/)?.[1] }))
    const reply = await askSearchTutor(learner.cookie)
    expect(reply.turnId).toEqual(expect.any(String))
    expect(reply.explanation).toBe('English')
    expect((await askSearchTutor(learner.cookie, { locale: 'zh' })).explanation).toBe('Simplified Chinese')
  })

  it('offers tutor skills that the model loads on demand and the run trace records', async () => {
    await keepSiteDefault()
    await useModelProvider((await owner()).cookie)
    await seedExampleSkills()
    const learner = await signedIn('alice', { permissions: searching })
    const asks = (query: string) => (request: { messages: { content: unknown }[] }) => JSON.stringify(request.messages[1]?.content).includes(query)
    const review = skillMarkdownField.parse(exampleSkills.find(skill => skill.folder === 'study-review')!.markdown)
    scriptTool(asks('What matters most in series circuits?'), 'use_skill', { name: 'study-review' },
      result => ({ content: result.instructions === review.instructions ? 'Loaded the review skill.' : 'Missing instructions.' }))
    const reply = await askSearchTutor(learner.cookie, { question: 'What matters most in series circuits?' })
    expect(reply.explanation).toBe('Loaded the review skill.')
    const first = modelProvider.calls.find(call => call.body?.tools?.some(tool => tool.function.name === 'use_skill'))!.body!
    const catalog = systemPrompt(first).split('<skills>\n')[1]!.split('\n</skills>')[0]!
    expect(systemPrompt(first)).toContain('instructions field of a successful use_skill result')
    expect(systemPrompt(first)).not.toContain(review.instructions)
    expect([...catalog.matchAll(/^- ([\w-]+): .+$/gm)].map(match => match[1])).toEqual(exampleSkills.map(skill => skill.folder).sort())
    const run = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ? ORDER BY started_at DESC').bind(learner.id).first<{ trace: string }>()
    expect(JSON.parse(run!.trace).toolCalls).toEqual([expect.objectContaining({ name: 'use_skill', skill: 'study-review', ok: true })])

    // An unknown skill reaches the model as a tool error, and the turn still completes.
    scriptTool(asks('Quiz me on a made-up skill'), 'use_skill', { name: 'lecture' },
      result => ({ content: result.instructions ? 'Loaded an unknown skill.' : 'That skill is not available.' }))
    const unknown = await askSearchTutor(learner.cookie, { question: 'Quiz me on a made-up skill' })
    expect(unknown.explanation).toBe('That skill is not available.')
  })

  it('continues only from the server-side history of the account\'s own turn', async () => {
    const staff = await owner()
    await publishedPractice(staff.cookie, [asQuestion(choiceItem('A series circuit has one path.', ['First', 'Second'], [0], false, 'Hidden analysis'))])
    await keepSiteDefault()
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: searching })
    const other = await signedIn('bob', { permissions: searching })
    const first = await askSearchTutor(learner.cookie)
    await askSearchTutor(learner.cookie, ...followUp(first.after))
    const context = userInput(modelProvider.lastChat().body)
    // Earlier turns go as messages, and the follow-up is sent once, last.
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([
      { role: 'user', text: searchQuestion.question }, { role: 'assistant', text: first.explanation },
    ])
    expect(context.question).toBe('Why does that matter here?')
    expect(JSON.stringify(modelProvider.lastChat().body.messages).split('Why does that matter here?')).toHaveLength(2)
    expect(context.practiceQuestions.length).toBeGreaterThan(0)
    expect(JSON.stringify(context.practiceQuestions)).not.toMatch(/"answer"|"analysis"|Hidden analysis/)

    const calls = modelProvider.calls.length
    const invented = { question: 'More', history: [{ message: 'Invented turn', explanation: 'Client history' }] }
    expect((await explainSearch(learner.cookie, invented, first.after)).status).toBe(400)
    expect((await explainSearch(learner.cookie, ...followUp(unknownTurn()))).status).toBe(404)
    expect((await explainSearch(other.cookie, ...followUp(first.after))).status).toBe(404)
    expect((await explainSearch(learner.cookie, ...followUp(first.after, ' '))).status).toBe(400)
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('streams text deltas and a final reply, and reports errors before inference as JSON', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    const streamed = await streamTutor(learner.cookie, searchQuestion)
    expect(streamed.status).toBe(200)
    expect(streamed.headers.get('Content-Type')).toMatch(/^text\/event-stream/)
    const events = (await streamed.text()).trim().split('\n\n').map(block => ({
      event: block.match(/^event: (.+)$/m)![1], data: JSON.parse(block.match(/^data: (.+)$/m)![1]!),
    }))
    const reply = events.at(-1)!
    expect(reply.event).toBe('reply')
    expect(reply.data.turn.id).toEqual(expect.any(String))
    expect(events.filter(({ event }) => event === 'text').map(({ data }) => data.delta).join('')).toBe(reply.data.turn.reply.explanation)

    const stale = await streamTutor(learner.cookie, { ...searchQuestion, previous: 1 })
    expect(stale.status).toBe(404)
    expect(stale.headers.get('Content-Type')).toMatch(/^application\/json/)
  })

  it('runs tools for the model and returns only the final answer', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, mixedQuestions(), { title: `Practice collection ${term}` })
    await keepSiteDefault()
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: [...searching, 'practice.view'] })
    scriptToolUse({ searchFor: term })
    const { after } = await askSearchTutor(learner.cookie, { question: 'nonmatchinganchor' })
    const reply = await askSearchTutor(learner.cookie, { question: toolRequest }, after)
    expect(reply.matches).toEqual([])
    expect(reply.explanation).toMatch(/~~~python\nvoltage = 24\ncurrent = voltage \/ 8\n~~~/)
    expect(JSON.stringify(reply)).not.toContain('Provider-only reasoning.')

    const [toolRound, answerRound] = modelProvider.calls.slice(-2).map(entry => entry.body!)
    expect(toolRound!.tools!.map(tool => tool.function.name)).toEqual(['calculate', 'use_skill', 'search_catalog', 'review_my_mistakes'])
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
    const practice = await publishedPractice(staff.cookie, mixedQuestions(), { title: `Practice collection ${term}` })
    await keepSiteDefault()
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: searching })
    scriptToolUse({ searchFor: term, beforeAnswer: () => sql('UPDATE collections SET published_at = NULL WHERE id = ?', practice.collection) })
    const { after } = await askSearchTutor(learner.cookie, { question: 'nonmatchinganchor' })
    expect(await json(await explainSearch(learner.cookie, { question: toolRequest }, after), 409)).toEqual({ error: 'tutor_context_changed' })
  })

  it('surfaces a provider failure after a tool round', async () => {
    await keepSiteDefault()
    await useModelProvider((await owner()).cookie)
    const learner = await signedIn('alice', { permissions: searching })
    modelProvider.script(request => {
      if (userInput(request).question !== 'Fails after a tool') return undefined
      return toolResults(request.messages).size ? new Response(null, { status: 400 }) : { tool_calls: [toolCall('math', 'calculate', { operation: 'add', left: 1, right: 2 })] }
    })
    const calls = modelProvider.calls.length
    expect(await json(await explainSearch(learner.cookie, { question: 'Fails after a tool' }), 502)).toEqual({ error: 'ai_completion_failed' })
    const made = modelProvider.calls.slice(calls).map(entry => entry.body!)
    expect(made.length).toBeGreaterThan(1)
    expect(made.every(body => body.tools?.length)).toBe(true)
  })

  it('surfaces a failure when the configured model rejects tools', async () => {
    const staff = await owner()
    await keepSiteDefault()
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: searching })
    scriptModelWithoutTools()
    const { after } = await askSearchTutor(learner.cookie)
    const calls = modelProvider.calls.length
    await json(await explainSearch(learner.cookie, ...followUp(after, 'Model without tool calling')), 502)
    expect(modelProvider.calls).toHaveLength(calls + 1)
    expect(modelProvider.lastChat().body.tools!.length).toBeGreaterThan(0)
  })

  it('forwards one raster image with the current message only', async () => {
    const staff = await owner()
    await keepSiteDefault()
    await useModelProvider(staff.cookie, { provider: 'openrouter', model: 'openai/gpt-4o' })
    const learner = await signedIn('alice', { permissions: searching })
    const photo = { question: 'Attached circuit photo' }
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
    expect(userInput(modelProvider.lastChat().body).question).toBe(photo.question)
    expect(await env.DB.prepare('SELECT reply FROM tutor_turns WHERE id = ?').bind(attached.turnId).first<string>('reply')).not.toMatch(/data:image/)

    await askSearchTutor(learner.cookie, { question: 'Can you expand on that?' }, attached.after)
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toMatch(/data:image/)

    modelProvider.script(request => userInput(request).question === 'Reject this photo' && Array.isArray(contentParts(request)) ? new Response(null, { status: 422 }) : undefined)
    expect(await json(await explainSearch(learner.cookie, { question: 'Reject this photo', image: tutorImage }), 502)).toEqual({ error: 'ai_completion_failed' })
  })
})

// Each AI result is rechecked after inference; the access tests cover the states that decide it.
describe('AI results are reauthorized after inference', () => {
  const aiLearner = () => signedIn('ai-race', { permissions: ['generate.run', ...searching] })

  it('generated questions are withheld after the learner loses the grant', async () => {
    const learner = await aiLearner()
    modelProvider.duringNextInference(() => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'generate.run'", learner.id))
    expect(await json(await call(`${api}/tools/generate`, { cookie: learner.cookie, method: 'POST', body: generation }), 403)).toEqual({ error: 'not_allowed' })
  })

  it('a follow-up is withheld after the learner loses the grant', async () => {
    const learner = await aiLearner()
    const { after } = await askSearchTutor(learner.cookie)
    modelProvider.duringNextInference(() => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'search.explain'", learner.id))
    expect((await explainSearch(learner.cookie, ...followUp(after))).status).toBe(403)
  })

  // A release's questions never change, so a turn rests on the questions its searches returned while they stay visible.
  it('an explanation of a matched question is withheld when its collection is unpublished', async () => {
    const change = (collection: string) => sql('UPDATE collections SET published_at = NULL WHERE id = ?', collection)
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, [question(`Corrected question ${term}`)])
    const learner = await aiLearner()
    const query = { question: term }
    expect((await json(await call(`${api}/tools/search?q=${term}`, { cookie: learner.cookie }))).matches.map((match: { id: string }) => match.id))
      .toEqual(practice.questions.map(item => item.id))
    modelProvider.duringNextInference(() => change(practice.collection))
    expect(await json(await explainSearch(learner.cookie, query), 409)).toEqual({ error: 'tutor_context_changed' })
  })

  it('an explanation is kept when new questions match its search while the tutor answers', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, [question(`Corrected question ${term}`)])
    const learner = await aiLearner()
    modelProvider.duringNextInference(() => publishedPractice(staff.cookie, [question(`Corrected question ${term}, a newer one`)]))
    const reply = await askSearchTutor(learner.cookie, { question: term })
    expect(reply.matches.map((match: { id: string }) => match.id)).toEqual(practice.questions.map(item => item.id))
  })

  it('a staff explanation drops matches the manager can no longer read', async () => {
    const staff = await owner()
    const term = searchTerm()
    const practice = await publishedPractice(staff.cookie, [question(`Corrected question ${term}`)], { groupIds: [await group(unique('Readers'))] })
    const editor = await signedIn('editor', { role: 'manager', permissions: searching, management: ['content.read'] })
    modelProvider.duringNextInference(() => sql("DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.read'", editor.id))
    const reply = await askSearchTutor(editor.cookie, { question: term })
    expect(reply.matches.some((match: { id: string }) => match.id === practice.questions[0]!.id)).toBe(false)
    expect(JSON.stringify(reply.matches)).not.toContain('"answer"')
  })
})

describe('practice tutor', () => {
  async function answeredAttempt() {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    await keepSiteDefault()
    const { profile } = await useModelProvider(staff.cookie, { provider: 'openrouter', model: 'openai/gpt-4o' })
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.answers', 'practice.explain'] })
    const { path, id } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const unanswered = practice.questions[4]!.id
    const calls = modelProvider.calls.length
    expect((await explainPractice(learner.cookie, path, unanswered)).status).toBe(404)
    expect(modelProvider.calls).toHaveLength(calls)
    await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: unanswered, response: written(acceptedShortAnswer) }))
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
    expect((await explainPractice(learner.cookie, path, shortAnswer, { after: unknownTurn(), question: ' ' })).status).toBe(400)
    const first = await askPracticeTutor(learner.cookie, path, shortAnswer)
    expect(first.explanation).toBe(defaultExplanation)
    expect(first.turn.question).toBeNull()
    expect(first.conversation).toMatchObject({ place: { kind: 'practice', ...practicePlace(path, shortAnswer) } })
    expect(requestText(modelProvider.lastChat().body)).toMatch(/A closed path is needed/)
    await json(await explainPractice(learner.cookie, path, shortAnswer, { after: first.after, question: 'Why does that matter here?' }, tutorImage))
    const context = userInput(modelProvider.lastChat().body)
    // The first explanation answered a request made on the learner's behalf.
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([
      { role: 'user', text: 'Explain my answer to this question.' }, { role: 'assistant', text: first.explanation },
    ])
    expect(context).toMatchObject({ correctAnswer: 'A closed path is needed.', learnerAnswer: acceptedShortAnswer, question: 'Why does that matter here?' })
    expect(contentParts(modelProvider.lastChat().body)).toContainEqual({ type: 'image_url', image_url: { url: tutorImage } })
  })

  // Which mistakes the tool reads is the mistakes' own test (mistakes.test.ts); here, how its reply rests on them.
  it('withholds a mistakes review only when a mistake it read closes while the tutor answers', async () => {
    const { learner, path, questions } = await answeredAttempt()
    const missed = await askPracticeTutor(learner.cookie, path, questions[0]!.id)

    // A mistake made while the tutor answers does not withhold the reply: only the rows it read are checked again. (The
    // most recently added script runs first, so the change runs before the scripted answer.)
    scriptTool(request => followUpMessage(request) === 'And what else?', 'review_my_mistakes', {}, () => ({ content: 'Reviewed.' }))
    modelProvider.script(async request => {
      if (followUpMessage(request) !== 'And what else?' || !toolResults(request.messages).size) return undefined
      await sql(`UPDATE attempt_answers SET correct = 0 WHERE user_id = ?1 AND (attempt_id, position) IN
        (SELECT attempt_id, position FROM attempt_items WHERE user_id = ?1 AND question_id = ?2)`, learner.id, questions[1]!.id)
      return undefined
    })
    const later = await askPracticeTutor(learner.cookie, path, questions[0]!.id, { after: missed.after, question: 'And what else?' })
    expect(later.explanation).toBe('Reviewed.')

    // A mistake the tutor read that closes while it answers withholds the reply: what the reply rests on must still hold.
    scriptTool(request => followUpMessage(request) === 'Anything else?', 'review_my_mistakes', {}, () => ({ content: 'Reviewed.' }))
    modelProvider.script(async request => {
      if (followUpMessage(request) !== 'Anything else?' || !toolResults(request.messages).size) return undefined
      await sql(`UPDATE attempt_answers SET correct = 1 WHERE user_id = ?1 AND (attempt_id, position) IN
        (SELECT attempt_id, position FROM attempt_items WHERE user_id = ?1 AND question_id = ?2)`, learner.id, questions[0]!.id)
      return undefined
    })
    expect(await json(await explainPractice(learner.cookie, path, questions[0]!.id, { after: later.after, question: 'Anything else?' }), 409))
      .toEqual({ error: 'tutor_context_changed' })
  })

  it('shares a run with the owner only when the learner reports it, with a trace free of learner text and secrets', async () => {
    const { staff, profile, learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    scriptToolUse()
    const first = await askPracticeTutor(learner.cookie, path, shortAnswer)
    const { turnId } = await askPracticeTutor(learner.cookie, path, shortAnswer, { after: first.after, question: toolRequest }, tutorImage)
    for (const round of modelProvider.calls.slice(-2)) expect(contentParts(round.body!)).toContainEqual({ type: 'image_url', image_url: { url: tutorImage } })
    const reports = '/data/tutor-reports'
    expect((await manage(staff.cookie, `${reports}/${turnId}`)).status).toBe(404)
    expect((await reportTurn(staff.cookie, turnId)).status).toBe(404)
    expect((await call(`${api}/tutor/turns/${turnId}/report`, { cookie: learner.cookie, method: 'POST', body: { share: false } })).status).toBe(400)
    await expectStatus(reportTurn(learner.cookie, turnId), 204)
    await expectStatus(reportTurn(learner.cookie, turnId), 204)

    const auditor = await signedIn('auditor', { role: 'manager', management: ['audit.view'] })
    expect((await manage(auditor.cookie, reports)).status).toBe(403)
    // Reports list newest first, so the one just shared leads the owner's first page, once.
    const { reports: listed } = await json(await manage(staff.cookie, reports))
    expect(listed[0]).toMatchObject({ id: turnId, kind: 'practice', locale: 'en' })
    expect(listed.filter((entry: { id: string }) => entry.id === turnId)).toHaveLength(1)
    expect((await manage(staff.cookie, `${reports}?cursor=malformed`)).status).toBe(400)
    const shared = await json(await manage(staff.cookie, `${reports}/${turnId}`))
    expect(shared).toMatchObject({
      id: turnId, kind: 'practice', question: toolRequest, status: 200,
      context: { kind: 'practice', item: { prompt: 'Why must a circuit be closed?', interaction: { kind: 'extendedText' } }, response: written(acceptedShortAnswer) },
    })
    expect(shared.trace).toMatchObject({ model: { profileId: profile.profileId }, promptVersion: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(shared.trace.modelRounds).toHaveLength(2)
    expect(shared.trace.toolCalls).toContainEqual(expect.objectContaining({ name: 'calculate', ok: true }))
    expect(shared.reply.explanation).toMatch(/3 A/)
    expect(JSON.stringify(shared)).not.toMatch(/Provider-only reasoning|base64|unavailable_tool|Bearer|session_digest/)
    expect(JSON.stringify(shared.trace)).not.toMatch(/Verify this calculation|A complete path is needed|"left"/)
    expect((await manage(staff.cookie, `${reports}/${first.turnId}`)).status).toBe(404)
    const history = await practiceConversation(learner.cookie, path, shortAnswer)
    expect(history.turns.map((turn: { reported: boolean }) => turn.reported)).toEqual([false, true])

    const reportReads = (events: { action: string; targetId: string }[]) => events.filter(event => event.action === 'tutor.report_read' && event.targetId === turnId)
    expect(reportReads(await auditEvents(staff.cookie))).toHaveLength(1)
    expect(reportReads(await auditEvents(auditor.cookie))).toEqual([])
  })

  it('keeps a failed run out of the conversation and records its trace', async () => {
    const { learner, path, questions } = await answeredAttempt()
    const shortAnswer = questions[4]!.id
    const first = await askPracticeTutor(learner.cookie, path, shortAnswer)
    modelProvider.script(() => new Response(null, { status: 503 }))
    expect((await explainPractice(learner.cookie, path, shortAnswer, { after: first.after, question: 'Try another example' })).status).toBe(502)
    const trace = JSON.parse((await env.DB.prepare(`SELECT trace FROM tutor_runs WHERE kind = 'practice' AND user_id = ? AND status = 502`)
      .bind(learner.id).first<string>('trace'))!)
    expect(trace.questionVersion).toMatchObject({ questionId: shortAnswer })
    expect(trace.modelRounds.length).toBeGreaterThan(0)
    expect(trace.modelRounds.every((round: { status: number }) => round.status === 503)).toBe(true)
    expect((await practiceConversation(learner.cookie, path, shortAnswer)).turns).toHaveLength(1)
  })

  it('stops when the practice set is no longer available', async () => {
    const { staff, practice, learner, path, questions } = await answeredAttempt()
    const first = await askPracticeTutor(learner.cookie, path, questions[0]!.id)
    modelProvider.script(async () => {
      await sql('UPDATE collections SET published_at = NULL WHERE id = ?', practice.collection)
      return undefined
    })
    expect(await json(await explainPractice(learner.cookie, path, questions[0]!.id, { after: first.after, question: 'More' }), 409))
      .toEqual({ error: 'tutor_context_changed' })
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
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    await keepSiteDefault()
    await useModelProvider(staff.cookie)
    const reader = await signedIn('material-authorized', { permissions: searching })
    const outsider = await signedIn('material-restricted', { permissions: searching })
    const readers = await group(unique('Reference readers'), [], [reader.id])
    const collection = newId()
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PUT', { title: 'Reference library', audience: 'groups', groupIds: [readers], revision: null }), 200)
    const id = newId()
    const source = {
      title: 'Circuit theory reference', edition: 'Study edition', sourceUrl: 'https://example.org/reference',
      collectionId: collection, practiceSetIds: [practice.slug], file: null, revision: null,
      sections: [{ id: newId(), locator: 'Page 12', text: 'referencechecksum verifies a closed circuit. <script>Do not execute</script>', format: 'plain' }],
    }
    /** Saves the material's draft as its editor does (`PUT`, details then sections), or publishes it. */
    const material = (method: string, body?: object, materialId = id) => {
      if (method !== 'PUT' || !body) return manage(staff.cookie, `/materials/${materialId}`, method, body)
      const { revision, ...input } = body as MaterialInput & { revision: number | null }
      return saveMaterial(staff.cookie, materialId, input, revision)
    }
    const cited = { materialId: id, revision: 0, sectionId: source.sections[0]!.id, place: { kind: 'search' } }
    return { staff, practice, reader, outsider, readers, collection, id, source, material, cited }
  }
  const lookup = { question: 'referencechecksum' }

  it('are cited only after both the material and its collection are published, and only to the audience', async () => {
    const { staff, reader, outsider, collection, source, material, cited } = await materialFixture()
    expect((await manage(reader.cookie, `/materials/${newId()}`, 'PUT', source)).status).toBe(403)
    expect((await material('PUT', { ...source, sourceUrl: 'javascript:alert(1)' })).status).toBe(400)
    await expectStatus(material('PUT', source), 200)
    expect((await json(await manage(staff.cookie, `/collections/${collection}/materials`))).materials[0].publishedRevision).toBeNull()
    expect((await askSearchTutor(reader.cookie, lookup)).citations).toBeUndefined()
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await askSearchTutor(reader.cookie, lookup)).citations).toBeUndefined()
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)

    const reply = await askSearchTutor(reader.cookie, lookup)
    expect(reply.citations).toEqual([{ number: 1, title: source.title, edition: source.edition, locator: 'Page 12', source: cited }])
    expect(reply.explanation).toMatch(/\[1\]/)
    expect(reply.explanation).not.toMatch(/999/)
    // The section is data for the citation sheet, which renders its text in its format.
    expect((await json(await openCitation(reader.cookie, cited))).section).toEqual({
      title: source.title, edition: source.edition, locator: 'Page 12', text: source.sections[0]!.text, format: 'plain', sourceUrl: source.sourceUrl, own: false,
    })
    expect((await openCitation(outsider.cookie, cited)).status).toBe(404)
    // The place is reauthorized: a learning the reader cannot study does not open the section, and a malformed source is refused.
    expect((await openCitation(reader.cookie, { ...cited, place: { kind: 'learning', learningId: newId(), lectureId: null } })).status).toBe(404)
    expect((await openCitation(reader.cookie, { ...cited, revision: 1 })).status).toBe(404)
    expect((await openCitation(reader.cookie, { ...cited, href: '/elsewhere' })).status).toBe(400)
    expect((await openCitation(reader.cookie, { ...cited, place: { kind: 'practice', attemptId: newId() } })).status).toBe(400)
    expect((await askSearchTutor(outsider.cookie, lookup)).citations).toBeUndefined()
    expect((await explainSearch(outsider.cookie, { question: 'Follow the first source.' }, reply.after)).status).toBe(404)
  })

  it('are searched by the tutor and supplied up front before its first call', async () => {
    const { staff, reader, collection, material, source, cited } = await materialFixture()
    await expectStatus(material('PUT', source), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    scriptTool(request => userInput(request).question === 'secondarypointer', 'search_materials', { query: 'referencechecksum' },
      ({ passages }) => ({ content: `The second source verifies this [[source:${passages[0].number}]].` }))
    expect((await askSearchTutor(reader.cookie, { question: 'secondarypointer' })).citations?.[0].source).toEqual(cited)
    const run = await env.DB.prepare("SELECT status, trace FROM tutor_runs WHERE kind = 'search' AND user_id = ? ORDER BY started_at DESC LIMIT 1").bind(reader.id).first<{ status: number; trace: string }>()
    expect(run!.status).toBe(200)
    expect(JSON.parse(run!.trace).toolCalls).toContainEqual(expect.objectContaining({ name: 'search_materials', ok: true }))

    const reply = await askSearchTutor(reader.cookie, lookup)
    expect(reply.citations?.[0].source).toEqual(cited)
    expect(userInput(modelProvider.lastChat().body).studyMaterials).toHaveLength(1)
    expect(modelProvider.lastChat().body.tools!.length).toBeGreaterThan(0)
  })

  it('stop being cited when the reader loses access or the material is republished', async () => {
    const { staff, reader, readers, collection, material, source, cited } = await materialFixture()
    await expectStatus(material('PUT', source), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const first = await askSearchTutor(reader.cookie, lookup)
    modelProvider.script(async request => {
      if (!userInput(request).studyMaterials?.length) return undefined
      await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', readers, reader.id)
      return undefined
    })
    expect(await json(await explainSearch(reader.cookie, lookup), 409)).toEqual({ error: 'tutor_context_changed' })
    // A turn whose material is out of the reader's reach is neither shown nor continued from.
    await json(await explainSearch(reader.cookie, { question: 'Use the same material.' }, first.after))
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([])
    const reopened = await json(await call(conversationPath(first.after.conversationId), { cookie: reader.cookie }))
    expect(reopened.turns.map((turn: { reply: object | null }) => turn.reply)).toEqual([null, expect.any(Object)])
    expect((await openCitation(reader.cookie, cited)).status).toBe(404)
    modelProvider.reset()
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, reader.id)

    await expectStatus(material('PUT', { ...source, revision: 0, title: 'Updated study guide' }), 200)
    expect((await askSearchTutor(reader.cookie, lookup)).citations?.[0].source).toEqual(cited)
    const publications = await Promise.all([material('PATCH', { action: 'publish', revision: 1 }), material('PATCH', { action: 'publish', revision: 1 })])
    expect(publications.map(response => response.status).sort()).toEqual([200, 409])
    expect((await openCitation(reader.cookie, cited)).status).toBe(404)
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
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.answers', 'practice.explain'] })
    const { path, id: attemptId } = await startAttempt(learner.cookie, { slug: practice.slug, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const shortAnswer = practice.questions[4]!.id
    await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: shortAnswer, response: written(acceptedShortAnswer) }))
    const linked = newId()
    await expectStatus(material('PUT', { ...source, collectionId: practice.collection, practiceSetIds: [] }, linked), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 0 }, linked), 200)
    expect((await askPracticeTutor(learner.cookie, path, shortAnswer)).citations).toBeUndefined()
    await expectStatus(material('PUT', { ...source, collectionId: practice.collection, revision: 0 }, linked), 200)
    await expectStatus(material('PATCH', { action: 'publish', revision: 1 }, linked), 200)
    const grounded = await askPracticeTutor(learner.cookie, path, shortAnswer)
    expect(grounded.citations?.[0].locator).toBe('Page 12')
    const place = { kind: 'practice', attemptId, questionId: shortAnswer }
    expect(grounded.citations?.[0].source).toEqual({ materialId: linked, revision: 1, sectionId: source.sections[0]!.id, place })
    expect((await json(await openCitation(learner.cookie, grounded.citations![0].source))).section.locator).toBe('Page 12')
    // Another learner does not open the attempt's citations, nor does the learner for a question the attempt does not hold.
    const other = await signedIn('alice-peer', { permissions: ['practice.view', 'practice.submit', 'practice.answers', 'practice.explain'] })
    expect((await openCitation(other.cookie, grounded.citations![0].source)).status).toBe(404)
    expect((await openCitation(learner.cookie, { ...grounded.citations![0].source, place: { ...place, questionId: newId() } })).status).toBe(404)

    await expectStatus(reportTurn(learner.cookie, grounded.turnId), 204)
    expect((await manage(staff.cookie, `/data/tutor-reports/${grounded.turnId}`)).status).toBe(200)
    await expectStatus(material('PATCH', { action: 'withdraw', revision: 1 }, linked), 200)
    expect((await manage(staff.cookie, `/data/tutor-reports/${grounded.turnId}`)).status).toBe(404)
    // The grounded conversation stays, without the reply that rests on the withdrawn material.
    expect((await practiceConversation(learner.cookie, path, shortAnswer)).turns.map((turn: { reply: object | null }) => turn.reply)).toEqual([null])
  })
})
