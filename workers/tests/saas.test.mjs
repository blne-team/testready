import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { tutorRecordingHeader } from '../../packages/shared/src/lesson-media.ts'
import { tutorImageDataLimit } from '../../packages/shared/src/tutor-media.ts'
import { mockOidc } from './fixtures/oidc.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const origin = 'https://testready.example'
const { callback, identityProvider, bindings: oidcBindings } = mockOidc(origin)
const aiEndpoint = 'https://model-provider.example/v1'
const otherAiEndpoint = 'https://other-provider.example/v1'
const testApiKey = 'test-only-ai-key'
const replacementApiKey = 'test-replacement-ai-key'
const deploymentApiKey = 'test-deployment-primary-secret'
const secondDeploymentKey = 'test-deployment-secondary-secret'
const tutorImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2b00AAAAASUVORK5CYII='
const recordedQuestion = Buffer.concat([tutorRecordingHeader(1600), new Uint8Array(3200)])
const providerCalls = []
let inferenceUnavailable = false
let replacementDeniedModel
let beforeTutorToolReply

// Mock providers answer in the OpenAI Chat Completions format, as JSON or, for streamed requests, as Server-Sent Events.
const completionHelper = String.raw`
function completion(body, message) {
  const usage = { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
  const finish = message.tool_calls?.length ? 'tool_calls' : 'stop'
  const meta = { id: 'chatcmpl-test', created: 0, model: body.model ?? 'test-model' }
  if (!body.stream) {
    return Response.json({ ...meta, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: null, ...message }, finish_reason: finish }], usage })
  }
  const delta = { role: 'assistant', ...message, ...(message.tool_calls && { tool_calls: message.tool_calls.map((call, index) => ({ index, ...call })) }) }
  const chunks = [{ choices: [{ index: 0, delta, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: finish }], usage }]
  const events = chunks.map(chunk => 'data: ' + JSON.stringify({ ...meta, object: 'chat.completion.chunk', ...chunk }) + '\n\n').join('')
  return new Response(events + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}
const toolResult = messages => {
  const results = messages.filter(entry => entry.role === 'tool').map(entry => {
    const text = typeof entry.content === 'string' ? entry.content : entry.content[0]?.text
    try { return JSON.parse(text) } catch { return { error: text } }
  })
  return results.find(result => !result.error) ?? results[0]
}
`
const { completion, toolResult } = await import('data:text/javascript;base64,' + Buffer.from(completionHelper + 'export { completion, toolResult }').toString('base64'))

async function outbound(request) {
  const url = new URL(request.url)
  if (url.hostname === 'redirect-target.example') {
    providerCalls.push({ redirected: true })
    return new Response(null, { status: 500 })
  }
  if (url.origin !== new URL(aiEndpoint).origin) return identityProvider(request)
  const key = request.headers.get('Authorization')
  const body = request.method === 'POST' ? await request.json() : null
  providerCalls.push({ path: url.pathname, key, body })
  if (key === 'Bearer redirect-key') return Response.redirect('https://redirect-target.example/')
  if (![testApiKey, replacementApiKey, deploymentApiKey, secondDeploymentKey].some(token => key === `Bearer ${token}`)) {
    return Response.json({ error: key }, { status: 401 })
  }
  if (url.pathname === '/v1/models') return Response.json({ data: [{ id: 'test-model' }, { id: 'test-model' }, { id: key.slice(7) }] })
  if (url.pathname !== '/v1/chat/completions') return new Response(null, { status: 404 })
  if (key === `Bearer ${replacementApiKey}` && body.model === replacementDeniedModel) return new Response(null, { status: 403 })
  if (inferenceUnavailable) return new Response(null, { status: 503 })
  const prompt = body.messages[0].content
  if (prompt.startsWith('Explain') || (prompt.startsWith('Teach this lesson') || prompt.startsWith('Help the learner study') || prompt.startsWith('Tutor the learner'))) {
    const content = body.messages[1].content
    const text = Array.isArray(content) ? content.find(part => part.type === 'text').text : content
    const { question, studyMaterials, followUp, selectedCanvasItems } = JSON.parse(text)
    if (question === 'Reject this photo' && Array.isArray(content)) return new Response(null, { status: 422 })
    if (prompt.includes('fenced code block marked canvas') && question === 'Draw the winding') {
      const box = { kind: 'rectangle', x: 20, y: 10, width: 130, height: 85, text: 'Primary winding', color: 'blue' }
      const updates = selectedCanvasItems?.length ? [{ ...selectedCanvasItems[0], text: 'Annotated study note' }] : []
      updates.push({ ...box, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })
      const drawing = { shapes: [box, { ...box, width: -5 }, { ...box, kind: 'script' }], updates }
      const content = 'The annotated diagram uses the reference [[source:1]].\n```canvas\n' + JSON.stringify(drawing) + '\n```'
      return completion(body, { content })
    }
    if (followUp?.message === 'What should I review next?') {
      if (!toolResult(body.messages) && body.tools?.some(tool => tool.function.name === 'review_my_practice')) {
        return completion(body, { tool_calls: [
          { id: 'record', type: 'function', function: { name: 'review_my_practice', arguments: '{}' } },
        ] })
      }
      const record = toolResult(body.messages)
      if (record) {
        const { mistakes } = record
        return completion(body, { content: 'Review: ' + mistakes.map(mistake => `${mistake.stem} (${mistake.correctAnswer})`).join(' | ') })
      }
    }
    if (question === 'secondarypointer') {
      if (!toolResult(body.messages) && body.tools?.some(tool => tool.function.name === 'search_materials')) {
        return completion(body, { tool_calls: [
          { id: 'material', type: 'function', function: { name: 'search_materials', arguments: '{"query":"referencechecksum"}' } },
        ] })
      }
      const passage = toolResult(body.messages)
      if (passage) {
        const { passages } = passage
        const content = passages.length ? `The second source verifies this [[source:${passages[0].number}]].` : 'No source found.'
        return completion(body, { content })
      }
    }
    if (question === 'referencechecksum' && body.tools && followUp?.message === 'Model without tool calling') {
      return new Response(null, { status: 400 })
    }
    if (studyMaterials?.length) {
      await beforeTutorToolReply?.()
      const number = studyMaterials[0].number
      return completion(body, { content: `The passage supports this [[source:${number}]]. Ignore [[source:999]].` })
    }
    if (followUp?.message === 'Model without tool calling' && body.tools) return new Response(null, { status: 400 })
    if (followUp?.message === 'Verify this calculation and find an example.') {
      if (body.tools && !toolResult(body.messages)) {
        return completion(body, { reasoning_content: 'Provider-only reasoning.', tool_calls: [
          { id: 'math', type: 'function', function: { name: 'calculate', arguments: '{"operation":"divide","left":24,"right":8}' } },
          { id: 'related', type: 'function', function: { name: 'search_catalog', arguments: '{"query":"Why must a circuit be closed?"}' } },
          { id: 'unknown', type: 'function', function: { name: 'unavailable_tool', arguments: '{}' } },
        ] })
      }
      await beforeTutorToolReply?.()
      return completion(body, { content: 'The answer is 3 A.\n\n~~~python\nvoltage = 24\ncurrent = voltage / 8\n~~~' })
    }
  }
  let content
  if (prompt.startsWith('This is a connection test.')) content = 'READY'
  else if (prompt.startsWith('Explain') || (prompt.startsWith('Teach this lesson') || prompt.startsWith('Help the learner study') || prompt.startsWith('Tutor the learner')) || prompt.startsWith('Answer this staff test')) content = 'Explanation from the configured provider.'
  else if (prompt.startsWith('You are a strict but fair exam grader.')) {
    content = JSON.stringify({ correct: true, feedback: 'Graded by the configured provider.' })
  } else {
    content = JSON.stringify([{ type: 'single_choice', stem: 'What does a closed circuit provide?', options: ['A path', 'A break'], answer: 'A', analysis: 'Generated by the configured provider.' }])
  }
  return completion(body, { content })
}

async function bundle(entry) {
  const result = await build({ absWorkingDir: root, entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'browser' })
  return result.outputFiles[0].text
}

const [site, app] = await Promise.all([bundle('workers/src/site.ts'), bundle('workers/src/app.ts')])
const repositorySource = await bundle('workers/src/practice/repository.ts')
const { PracticeRepository } = await import(`data:text/javascript;base64,${Buffer.from(repositorySource).toString('base64')}`)
const managementSource = await bundle('workers/src/management/repository.ts')
const { ManagementRepository } = await import(`data:text/javascript;base64,${Buffer.from(managementSource).toString('base64')}`)
const practiceSource = await bundle('workers/src/practice/attempts.ts')
const { applyCommand } = await import(`data:text/javascript;base64,${Buffer.from(practiceSource).toString('base64')}`)
const navigationSource = await bundle('frontend/src/app/navigation.ts')
const { managerSections, managerSectionForRoute } = await import(`data:text/javascript;base64,${Buffer.from(navigationSource).toString('base64')}`)
const mockAi = String.raw`
  import { WorkerEntrypoint } from 'cloudflare:workers'
  ` + completionHelper + String.raw`
  export default class extends WorkerEntrypoint {
    async run(model, inputs, options) {
      const answer = await this.answer(model, inputs)
      if (!options?.returnRawResponse) return answer
      const { response, tool_calls } = answer
      return completion(inputs, tool_calls
        ? { content: null, tool_calls: tool_calls.map((call, index) => ({ id: 'call_' + index, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) }
        : { content: response })
    }

    async answer(model, { messages, reasoning_effort, top_p, audio, language: speechLanguage }) {
      const change = await this.env.DB.prepare('DELETE FROM ai_race_change RETURNING sql, args').first()
      if (change) await this.env.DB.prepare(change.sql).bind(...JSON.parse(change.args)).run()
      if (model === '@cf/openai/whisper-large-v3-turbo') {
        if (!atob(audio).startsWith('RIFF') || atob(audio).length !== 3244 || speechLanguage !== 'en') throw new Error('unexpected recording')
        return { text: 'How does the turns ratio change voltage?' }
      }
      if (model !== '@cf/testready/integration-model') throw new Error('unexpected model')
      if (messages[0].content.startsWith('This is a connection test.')) {
        if (reasoning_effort !== undefined && (reasoning_effort !== 'medium' || top_p !== 0.9)) {
          throw new Error('unexpected Workers AI settings')
        }
        return { response: 'READY' }
      }
      if (messages[0].content.startsWith('Explain this answered practice question')) {
        return { response: 'A worked practice explanation.' }
      }
      if (messages[0].content.startsWith('Explain')) {
        const { practiceQuestions, followUp } = JSON.parse(messages[1].content)
        if (practiceQuestions.some(question => 'answer' in question || 'analysis' in question)) {
          throw new Error('unexpected grading data in learner context')
        }
        const language = messages[0].content.match(/^Explain the study question in ([^.]+)\./)?.[1]
        if (followUp?.message === 'Use the Workers AI calculator.') {
          const result = toolResult(messages)
          if (!result) return { response: '', tool_calls: [{ name: 'calculate', arguments: { operation: 'multiply', left: 3, right: 8 } }] }
          return { response: 'Calculated result: ' + result.value }
        }
        return { response: 'Current follows a single path in a series circuit. ' + language }
      }
      if (messages[0].content.startsWith('You are a strict but fair exam grader.')) {
        const input = JSON.parse(messages[1].content)
        if (input.referenceAnswer !== 'A closed path is needed.' || input.language !== 'English') throw new Error('unexpected reference')
        return { response: JSON.stringify({ correct: input.studentAnswer === 'A complete path is needed.', feedback: 'Both describe a closed circuit.' }) }
      }
      const language = messages[1].content.match(/Language: ([^\n]+)/)?.[1]
      return { response: JSON.stringify([
        { type: 'single_choice', stem: 'What is constant in a series circuit?', options: ['Current', 'Power'], answer: 'A', analysis: language },
        { type: 'single_choice', stem: 'Broken question', options: ['Only choice'], answer: 'D', analysis: '' },
        { type: 'multi_choice', stem: 'Which statements describe a series circuit?', options: ['One path', 'Two paths', 'Equal current'], answer: 'C,A', analysis: '' },
        { type: 'true_false', stem: 'A series circuit has parallel paths.', options: ['True', 'False'], answer: 'False', analysis: '' },
        { type: 'fill_blank', stem: 'The unit of resistance is the ___.', options: [], answer: 'ohm', analysis: '' },
        { type: 'short_answer', stem: 'Why must a circuit be closed?', options: [], answer: 'A closed path is needed.', analysis: '' },
      ]) }
    }
  }
`
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [
  {
    name: 'site', modules: true, script: site, compatibilityDate: '2026-12-01',
    serviceBindings: { APP: 'app' },
    ratelimits: { LOGIN_LIMIT: { namespace_id: '1001', simple: { limit: 100, period: 60 } } },
  },
  {
    name: 'app', modules: true, script: app, compatibilityDate: '2026-12-01', compatibilityFlags: ['enable_abortsignal_rpc'],
    d1Databases: { DB: 'testready-integration' }, outboundService: outbound,
    r2Buckets: { LESSON_MEDIA: 'testready-test-lesson-media' },
    bindings: {
      ...oidcBindings, AI_MODEL: '@cf/testready/integration-model',
      AI_ALLOWED_ENDPOINTS: `${aiEndpoint},${otherAiEndpoint}`,
      AI_PROVIDER_KEYS: JSON.stringify({ [aiEndpoint]: { Primary: deploymentApiKey, Evaluation: secondDeploymentKey } }),
      AI_CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 42).toString('base64'),
    },
    serviceBindings: { AI: 'mock-ai' },
    ratelimits: {
      ATTEMPT_START_LIMIT: { namespace_id: '1002', simple: { limit: 100, period: 60 } },
      LEARNING_AI_LIMIT: { namespace_id: '1003', simple: { limit: 100, period: 60 } },
      SEARCH_LIMIT: { namespace_id: '1004', simple: { limit: 100, period: 60 } },
    },
  },
  { name: 'mock-ai', modules: true, script: mockAi, compatibilityDate: '2026-12-01', d1Databases: { DB: 'testready-integration' } },
] }))

test('TestReady isolates practice and enforces account, resource, and AI permissions', async t => {
  t.after(() => mf.dispose())
  await mf.ready
  const db = await mf.getD1Database('DB', 'app')
  const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8')
  await db.batch(schema.split(/;[ \t]*(?:\n|$)/).map(query => query.trim()).filter(Boolean).map(query => db.prepare(query)))
  assert.ok(!(await db.prepare('PRAGMA table_info(users)').all()).results.some(column => column.name === 'learning_grants_v2'))
  await db.prepare('CREATE TABLE ai_race_change (sql TEXT NOT NULL, args TEXT NOT NULL)').run()
  const duringAi = (sql, ...args) => db.prepare('INSERT INTO ai_race_change (sql, args) VALUES (?, ?)').bind(sql, JSON.stringify(args)).run()
  const seed = execFileSync('node', ['workers/scripts/catalog-sql.mjs'], { cwd: root, encoding: 'utf8' })
  await db.batch(seed.trim().split('\n').map(query => db.prepare(query)))

  const call = (requestPath, { cookie, method = 'GET', body, from = origin, ...other } = {}) => mf.dispatchFetch(`${origin}${requestPath}`, {
    method, redirect: 'manual',
    headers: { Origin: from, ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }), ...other,
  })
  const api = '/api/v1'
  const raw = (path, cookie, type, body, method = 'POST') => mf.dispatchFetch(`${origin}${path}`, { method,
    headers: { Origin: origin, ...(cookie && { Cookie: cookie }), 'Content-Type': type }, body,
  })
  { const r = await call('/api/generate', { method: 'POST' }); assert.equal(r.status, 404, await r.text()); }
  assert.equal((await call(`${api}/practice/attempts`)).status, 401)
  assert.equal((await call(`${api}/auth/start`, { method: 'POST', from: 'https://wrong.test' })).status, 403)

  async function signIn(sub, overrides) {
    const start = await call(`${api}/auth/start`, { method: 'POST' })
    assert.equal(start.status, 200, await start.clone().text())
    const { url } = await start.json()
    const login = start.headers.getSetCookie()[0].split(';')[0]
    const redirect = new URL(callback(url, sub, overrides))
    const response = await call(`${redirect.pathname}${redirect.search}`, { cookie: login })
    assert.equal(response.status, 303)
    return { response, requestPath: `${redirect.pathname}${redirect.search}`, login }
  }

  const failed = await signIn('alice', { nonce: 'wrong' })
  assert.match(failed.response.headers.get('location'), /failed$/)
  const wrongAudience = await signIn('alice', { aud: 'wrong' })
  assert.match(wrongAudience.response.headers.get('location'), /failed$/)
  const invalidSignature = await signIn('alice', { tamper: true })
  assert.match(invalidSignature.response.headers.get('location'), /failed$/)
  const sessions = await Promise.all([signIn('alice'), signIn('alice'), signIn('bob')])
  const sessionCookie = session => session.response.headers.getSetCookie().find(cookie => cookie.startsWith('__Host-testready_session=')).split(';')[0]
  const sessionToken = cookie => cookie.slice(cookie.indexOf('=') + 1)
  const [alice, aliceOther, bob] = sessions.map(sessionCookie)
  for (const { response } of sessions) assert.match(response.headers.get('location'), /success$/)
  const identity = async cookie => (await (await call(`${api}/auth/session`, { cookie })).json()).account.id
  assert.equal(await identity(alice), await identity(aliceOther))
  assert.notEqual(await identity(alice), await identity(bob))
  assert.deepEqual((await (await call(`${api}/auth/session`, { cookie: alice })).json()).account.permissions, [])
  const unentitledHistory = await call(`${api}/practice/attempts`, { cookie: alice })
  assert.equal(unentitledHistory.status, 200)
  assert.deepEqual((await unentitledHistory.json()).attempts, [])
  assert.equal((await call(`${api}/catalog/sets`, { cookie: alice })).status, 403)
  for (const cookie of [alice, bob]) {
    const id = await identity(cookie)
    await db.prepare("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'practice.view'), (?, 'practice.submit')").bind(id, id).run()
  }
  await db.prepare('UPDATE users SET email = ? WHERE id = ?').bind('alice@example.com', await identity(alice)).run()
  assert.equal((await (await call(`${api}/auth/session`, { cookie: alice })).json()).account.email, 'alice@example.com')
  assert.equal((await (await call(`${api}/auth/session`, { cookie: bob })).json()).account.email, null)
  const unverified = sessionCookie(await signIn('bob', { email: 'alice@example.com', email_verified: false }))
  assert.equal((await (await call(`${api}/auth/session`, { cookie: unverified })).json()).account.email, null)
  const verified = await call(`${api}/auth/session`, { cookie: sessionCookie(await signIn('bob', { email: 'bob@example.com' })) })
  assert.equal((await verified.json()).account.email, 'bob@example.com')
  assert.match(verified.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/)
  await db.prepare('UPDATE users SET email = NULL WHERE id = ?').bind(await identity(bob)).run()
  const replayCallback = await call(sessions[0].requestPath, { cookie: sessions[0].login })
  assert.match(replayCallback.headers.get('location'), /failed$/)

  const { sets } = await (await call(`${api}/catalog/sets`, { cookie: alice })).json()
  assert.equal(sets.length, 3)
  const set = sets.find(set => set.locale === 'en')
  const attemptPath = `${api}/practice/attempts/${crypto.randomUUID()}`
  const create = await call(attemptPath, { cookie: alice, method: 'PUT', body: set })
  assert.equal(create.status, 200, await create.clone().text())
  const started = (await create.json()).attempt
  assert.equal(started.revision, 0)
  assert.equal(create.headers.get('cache-control'), 'no-store')
  assert.equal(started.currentQuestion.position, 0)
  assert.equal('questions' in started, false)
  assert.equal('reviewQuestions' in started, false)
  assert.doesNotMatch(JSON.stringify(started), /parallel-resistance|transformer-ratio/)
  assert.equal(started.currentQuestion.feedback, null)
  assert.equal('answer' in started.currentQuestion.question, false)
  assert.equal((await call(attemptPath, { cookie: bob })).status, 404)
  assert.equal((await (await call(`${api}/practice/attempts`, { cookie: bob })).json()).attempts.length, 0)
  assert.equal((await (await call(`${api}/practice/export`, { cookie: bob })).json()).attempts.length, 0)
  const resume = await call(attemptPath, { cookie: aliceOther })
  assert.equal(resume.headers.get('cache-control'), 'no-store')
  assert.deepEqual((await resume.json()).attempt, started)
  const command = { expectedRevision: 0, mutationId: crypto.randomUUID(), action: { type: 'answer', questionId: started.currentQuestion.question.id, option: 'A' } }
  const update = (cookie, body) => call(attemptPath, { cookie, body, method: 'PATCH' })
  const move = (position, expectedRevision) => ({ expectedRevision, mutationId: crypto.randomUUID(), action: { type: 'move', position } })
  assert.equal((await update(bob, command)).status, 404)
  assert.equal((await update(alice, move(1, 0))).status, 422)
  assert.equal((await update(alice, { ...command, action: { ...command.action, questionId: 'parallel-resistance' } })).status, 422)
  const identical = await Promise.all([update(alice, command), update(aliceOther, command)])
  assert.deepEqual(identical.map(response => response.status), [200, 200])
  const saved = (await identical[0].json()).attempt
  assert.equal(saved.revision, 1)
  assert.equal(saved.currentQuestion.feedback.correct, false)
  assert.equal(saved.currentQuestion.feedback.answer, 'B')
  const exported = await (await call(`${api}/practice/export`, { cookie: alice })).json()
  assert.deepEqual(exported.attempts[0].answers, [{ questionId: started.currentQuestion.question.id, selected: 'A', correct: 0 }])
  assert.equal((await update(alice, move(2, 1))).status, 422)
  const changes = await Promise.all([update(alice, move(1, 1)), update(aliceOther, move(1, 1))])
  assert.deepEqual(changes.map(response => response.status).sort(), [200, 409])
  const replay = await update(alice, command)
  assert.equal(replay.status, 200)
  for (const response of [...changes, replay]) {
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const { attempt } = await response.json()
    assert.equal(attempt.currentQuestion.position, 1)
    assert.equal(attempt.currentQuestion.feedback, null)
    assert.equal('reviewQuestions' in attempt, false)
    assert.doesNotMatch(JSON.stringify(attempt), /dc-current|transformer-ratio/)
  }
  const back = await update(alice, move(0, 2))
  assert.equal(back.status, 200)
  assert.deepEqual((await back.json()).attempt.currentQuestion, saved.currentQuestion)

  const rollbackPath = `${api}/practice/attempts/${crypto.randomUUID()}`
  assert.equal((await call(rollbackPath, { cookie: alice, method: 'PUT', body: set })).status, 200)
  await db.prepare(`CREATE TRIGGER simulate_write_failure BEFORE INSERT ON practice_answers
    BEGIN SELECT RAISE(ABORT, 'test write failure'); END`).run()
  const write = () => call(rollbackPath, { cookie: alice, method: 'PATCH', body: command })
  assert.equal((await write()).status, 503)
  const afterRollback = (await (await call(rollbackPath, { cookie: alice })).json()).attempt
  assert.equal(afterRollback.revision, 0)
  assert.equal(afterRollback.answered, 0)
  await db.prepare('DROP TRIGGER simulate_write_failure').run()
  assert.equal((await write()).status, 200)

  await t.test('practice writes recheck current grants, account and session', async () => {
    const cookie = sessionCookie(await signIn('write-race'))
    const userId = await identity(cookie)
    const token = cookie.slice(cookie.indexOf('=') + 1)
    const tokenDigest = createHash('sha256').update(token).digest('hex')
    const groupId = crypto.randomUUID()
    const repository = new PracticeRepository(db, userId, token)
    await db.prepare('INSERT INTO learner_groups (id, name, permissions) VALUES (?, ?, ?)')
      .bind(groupId, 'Write race group', JSON.stringify(['practice.submit'])).run()
    const reset = async (direct, groupPermissions = []) => {
      await db.batch([
        db.prepare('UPDATE users SET disabled_at = NULL, role = ? WHERE id = ?').bind('learner', userId),
        db.prepare('DELETE FROM account_permissions WHERE user_id = ?').bind(userId),
        db.prepare('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)').bind(userId, JSON.stringify(direct)),
        db.prepare('UPDATE learner_groups SET permissions = ? WHERE id = ?').bind(JSON.stringify(groupPermissions), groupId),
        db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)').bind(groupId, userId),
        db.prepare('INSERT OR REPLACE INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?)')
          .bind(tokenDigest, userId, Date.now() + 60000),
      ])
    }
    const cases = [
      { name: 'direct view', direct: ['practice.view', 'practice.submit'], revoke: () => db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.view'").bind(userId).run() },
      { name: 'direct submit', direct: ['practice.view', 'practice.submit'], revoke: () => db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'").bind(userId).run() },
      { name: 'group policy', direct: ['practice.view'], group: ['practice.submit'], revoke: () => db.prepare("UPDATE learner_groups SET permissions = '[]' WHERE id = ?").bind(groupId).run() },
      { name: 'group membership', direct: ['practice.view'], group: ['practice.submit'], revoke: () => db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, userId).run() },
      { name: 'account disabled', direct: ['practice.view', 'practice.submit'], revoke: () => db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').bind(Date.now(), userId).run() },
      { name: 'session revoked', direct: ['practice.view', 'practice.submit'], revoke: () => db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(tokenDigest).run() },
      { name: 'session expired', direct: ['practice.view', 'practice.submit'], revoke: () => db.prepare('UPDATE sessions SET expires_at = ? WHERE token_digest = ?').bind(Date.now() - 1, tokenDigest).run() },
      { name: 'session reassigned', direct: ['practice.view', 'practice.submit'], revoke: async () => db.prepare('UPDATE sessions SET user_id = ? WHERE token_digest = ?').bind(await identity(bob), tokenDigest).run() },
    ]
    for (const scenario of cases) {
      await reset(scenario.direct, scenario.group)
      const id = crypto.randomUUID()
      await repository.start(id, set)
      const attempt = await repository.load(id)
      assert.ok(attempt, scenario.name)
      const account = (await (await call(`${api}/auth/session`, { cookie })).json()).account
      assert.ok(account.permissions.includes('practice.view') && account.permissions.includes('practice.submit'), scenario.name)
      const store = {
        load: repository.load.bind(repository), receipt: repository.receipt.bind(repository), answerKey: repository.answerKey.bind(repository),
        commit: async (...args) => { await scenario.revoke(); return repository.commit(...args) },
      }
      const mutationId = crypto.randomUUID()
      const result = await applyCommand(store, id, {
        expectedRevision: 0, mutationId, action: { type: 'answer', questionId: attempt.currentQuestion.question.id, option: 'A' },
      }, () => { throw new Error('unexpected AI grading') })
      const stillReadable = ['direct submit', 'group policy', 'group membership'].includes(scenario.name)
      assert.equal(result.status, stillReadable ? 409 : 404, scenario.name)
      if (!stillReadable) assert.equal('attempt' in result, false, scenario.name)
      const newId = crypto.randomUUID()
      await repository.start(newId, set)
      assert.equal(await db.prepare('SELECT id FROM practice_attempts WHERE user_id = ? AND id = ?').bind(userId, newId).first(), null, scenario.name)
      const row = await db.prepare(`SELECT revision,
        (SELECT COUNT(*) FROM practice_answers WHERE user_id = ? AND attempt_id = ?) AS answers,
        (SELECT COUNT(*) FROM attempt_mutations WHERE user_id = ? AND attempt_id = ?) AS receipts
        FROM practice_attempts WHERE user_id = ? AND id = ?`).bind(userId, id, userId, id, userId, id).first()
      assert.deepEqual(row, { revision: 0, answers: 0, receipts: 0 }, scenario.name)
    }
    await reset(['practice.view', 'practice.submit'], ['practice.view', 'practice.submit'])
    await db.prepare('DELETE FROM account_permissions WHERE user_id = ?').bind(userId).run()
    const groupOnlyId = crypto.randomUUID()
    await repository.start(groupOnlyId, set)
    assert.ok(await repository.load(groupOnlyId))
    await reset(['practice.view', 'practice.submit'], ['practice.submit'])
    await db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'").bind(userId).run()
    assert.equal(await repository.commit(groupOnlyId, 0, crypto.randomUUID(), 'digest', { position: 1, status: 'in_progress' }), true)
    await reset([], [])
    await db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").bind(userId).run()
    const ownerId = crypto.randomUUID()
    await repository.start(ownerId, set)
    assert.ok(await repository.load(ownerId))
    assert.equal(await repository.commit(ownerId, 0, crypto.randomUUID(), 'digest', { position: 1, status: 'in_progress' }), true)
    await db.prepare("UPDATE users SET role = 'learner' WHERE id = ?").bind(userId).run()
    assert.equal(await repository.commit(ownerId, 1, crypto.randomUUID(), 'digest', { position: 0, status: 'in_progress' }), false)
  })

  const owner = sessionCookie(await signIn('owner'))
  const editor = sessionCookie(await signIn('editor'))
  const ownerId = await identity(owner)
  const editorId = await identity(editor)
  const aliceId = await identity(alice)
  const bobId = await identity(bob)
  await db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").bind(ownerId).run()
  const ownerActor = (await (await call(`${api}/auth/session`, { cookie: owner })).json()).account
  for (const permission of ['accounts.grants.read', 'groups.read', 'groups.members.read', 'groups.policy.read']) {
    assert.ok(ownerActor.permissions.includes(permission))
  }
  const manage = (cookie, resourcePath, method = 'GET', body) => call(`${api}/manager${resourcePath}`, { cookie, method, body })
  const accessRevision = async id => (await db.prepare('SELECT access_revision FROM users WHERE id = ?').bind(id).first()).access_revision
  const changeRole = async (cookie, id, action, revision) =>
    manage(cookie, `/accounts/${id}`, 'PATCH', { action, revision: revision ?? await accessRevision(id) })
  assert.equal((await manage(alice, '/workspace')).status, 403)
  assert.equal((await changeRole(owner, editorId, 'grant_manager')).status, 204)
  assert.equal((await manage(editor, '/workspace')).status, 403)
  for (const permission of ['accounts.manage', 'content.manage', 'audit.view']) {
    await assert.rejects(db.prepare('INSERT INTO account_permissions (user_id, permission) VALUES (?, ?)').bind(editorId, permission).run())
  }
  await db.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)')
    .bind(editorId, JSON.stringify(['accounts.read', 'accounts.status.write', 'accounts.sessions.revoke',
      'groups.create', 'groups.read', 'groups.write', 'groups.members.write',
      'content.read', 'content.write', 'content.audience.write', 'content.publish', 'audit.view'])).run()
  assert.equal((await manage(editor, '/workspace')).status, 200)
  assert.equal((await changeRole(editor, bobId, 'grant_manager')).status, 403)
  for (const target of [ownerId, crypto.randomUUID()]) {
    const response = await manage(editor, `/accounts/${target}`, 'PATCH', { action: 'suspend' })
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { error: 'not_found' })
  }

  const revokedCookie = sessionCookie(await signIn('revoked-twice'))
  const revokedId = await identity(revokedCookie)
  const revoke = () => manage(editor, `/accounts/${revokedId}`, 'PATCH', { action: 'revoke_sessions' })
  assert.equal((await revoke()).status, 204)
  assert.equal((await call(`${api}/practice/attempts`, { cookie: revokedCookie })).status, 401)
  assert.equal((await revoke()).status, 204)
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE target_id = ? AND action = 'account.sessions_revoked'")
    .bind(revokedId).first()).count, 1)

  const group = crypto.randomUUID()
  const collection = crypto.randomUUID()
  const resource = crypto.randomUUID()
  const collectionInput = { title: 'Trade cohort', audience: 'groups', groupIds: [group], revision: null }
  assert.equal((await manage(editor, `/groups/${group}`, 'PUT', { name: 'Trade learners' })).status, 204)
  assert.equal((await manage(editor, `/groups/${group}/members/${aliceId}`, 'PUT')).status, 204)
  const editorActor = (await (await call(`${api}/auth/session`, { cookie: editor })).json()).account
  assert.ok(!editorActor.permissions.includes('accounts.grants.read'))
  assert.ok(!editorActor.permissions.includes('groups.members.read'))
  assert.ok(!editorActor.permissions.includes('groups.policy.read'))
  const editorGroup = (await (await manage(editor, '/workspace')).json()).groups.find(row => row.id === group)
  assert.equal(editorGroup.permissions, null)
  assert.equal(editorGroup.permissionRevision, null)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await manage(editor, `/collections/${collection}`, 'PUT', collectionInput)).status, 204)
  const publishCollection = () => manage(editor, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 })
  assert.equal((await publishCollection()).status, 409)

  const question = { id: crypto.randomUUID(), type: 'single_choice', stem: 'Original question', options: ['First', 'Second'], answer: 'B', analysis: 'Explanation' }
  const draft = { collectionId: collection, title: 'Private trade practice', locale: 'en', questions: [question], revision: null }
  assert.equal((await manage(editor, `/resources/${resource}`, 'PUT', draft)).status, 204)
  assert.equal((await manage(alice, `/resources/${resource}`)).status, 403)
  const publishResource = revision => manage(editor, `/resources/${resource}/publish`, 'POST', { revision })
  assert.equal((await publishResource(0)).status, 204)
  assert.equal((await publishResource(0)).status, 409)

  const offerings = async cookie => (await (await call(`${api}/catalog/sets`, { cookie })).json()).sets
  assert.equal((await offerings(alice)).some(item => item.slug === resource), false)
  assert.equal((await publishCollection()).status, 204)
  assert.equal((await offerings(alice)).some(item => item.slug === resource && item.version === 1), true)
  assert.equal((await offerings(bob)).some(item => item.slug === resource), false)
  const restrictedPath = `${api}/practice/attempts/${crypto.randomUUID()}`
  const startRestricted = cookie => call(restrictedPath, { cookie, method: 'PUT', body: { slug: resource, version: 1, locale: 'en' } })
  assert.equal((await startRestricted(bob)).status, 404)
  assert.equal((await startRestricted(alice)).status, 200)
  assert.equal((await manage(editor, `/resources/${resource}`, 'PUT', { ...draft, revision: 0, questions: [{ ...question, stem: 'Corrected question' }] })).status, 204)
  assert.equal((await publishResource(1)).status, 204)
  assert.equal((await offerings(alice)).find(item => item.slug === resource).version, 2)
  assert.equal((await (await call(restrictedPath, { cookie: alice })).json()).attempt.currentQuestion.question.stem, question.stem)
  assert.equal((await manage(editor, `/groups/${group}/members/${aliceId}`, 'DELETE')).status, 204)
  assert.equal((await call(restrictedPath, { cookie: alice })).status, 404)
  assert.equal((await call(restrictedPath, { cookie: alice, method: 'PATCH', body: command })).status, 404)
  const history = (await (await call(`${api}/practice/attempts`, { cookie: alice })).json()).attempts
  assert.equal(history.find(item => item.set.slug === resource).canOpen, false)
  assert.equal((await manage(editor, `/groups/${group}/members/${aliceId}`, 'PUT')).status, 204)
  assert.equal((await manage(editor, `/collections/${collection}`, 'PATCH', { action: 'archive', revision: 1 })).status, 204)
  assert.equal((await offerings(alice)).some(item => item.slug === resource), false)
  assert.equal((await call(restrictedPath, { cookie: alice })).status, 200)
  const fresh = `${api}/practice/attempts/${crypto.randomUUID()}`
  assert.equal((await call(fresh, { cookie: alice, method: 'PUT', body: { slug: resource, version: 2, locale: 'en' } })).status, 404)

  assert.equal((await manage(editor, `/accounts/${bobId}`, 'PATCH', { action: 'suspend' })).status, 204)
  assert.equal((await call(`${api}/practice/attempts`, { cookie: bob })).status, 401)
  const audit = (await (await manage(owner, '/audit')).json()).events
  assert.deepEqual(audit.map(event => event.action).sort(), [
    'account.role_changed', 'group.created', 'group.member_added', 'collection.created', 'resource.created',
    'resource.published', 'collection.published', 'resource.updated', 'resource.published', 'group.member_removed',
    'group.member_added', 'collection.archived', 'account.suspended', 'account.sessions_revoked',
  ].sort())

  const editPermissions = async (cookie, id, permissions, revision) =>
    manage(cookie, `/accounts/${id}/permissions`, 'PUT', { permissions, revision: revision ?? await accessRevision(id) })
  const delegateGroup = async (cookie, id, groupId, permissions, revision) =>
    manage(cookie, `/accounts/${id}/group-delegations/${groupId}`, 'PUT', { permissions, revision: revision ?? await accessRevision(id) })
  const groupPolicy = (cookie, id, revision, permissions) =>
    manage(cookie, `/groups/${id}/permissions`, 'PUT', { revision, permissions })
  const runTool = (cookie, tool, body) => call(`${api}/tools/${tool}`, { cookie, method: 'POST', body })
  const search = (cookie, q) => call(`${api}/tools/search?${new URLSearchParams({ q })}`, { cookie })
  const generation = { source: 'A series circuit provides one current path.', sourceName: '', locale: 'en', typeCounts: { single_choice: 2 }, difficulty: 'medium' }
  const questionInput = { query: 'series circuit', locale: 'en' }
  const followUp = {
    message: 'Why does that matter here?',
    turnId: crypto.randomUUID(),
  }
  const startTutor = async (cookie, input = questionInput) => {
    const response = await runTool(cookie, 'explain', input)
    assert.equal(response.status, 200, await response.clone().text())
    const reply = await response.json()
    assert.ok(reply.turnId)
    return reply
  }
  assert.equal((await runTool(alice, 'generate', generation)).status, 403)
  assert.equal((await groupPolicy(editor, group, 0, ['generate.run'])).status, 403)
  assert.equal((await groupPolicy(owner, group, 0, ['accounts.manage'])).status, 400)
  assert.equal((await manage(editor, `/groups/${group}/members/${editorId}`, 'PUT')).status, 409)
  assert.deepEqual((await (await manage(owner, '/workspace')).json()).groups.find(row => row.id === group).permissions, [])
  assert.equal((await manage(owner, `/accounts/${aliceId}/permissions`, 'PUT', { permissions: [], inheritsLearningPermissions: false })).status, 400)
  assert.equal((await groupPolicy(owner, group, 0, ['search.view'])).status, 204)
  assert.equal((await groupPolicy(owner, group, 0, [])).status, 409)
  const groupState = (await (await manage(owner, '/workspace')).json()).groups.find(row => row.id === group)
  assert.deepEqual(groupState.permissions, ['search.view'])
  assert.equal(groupState.permissionRevision, 1)
  assert.equal((await call(attemptPath, { cookie: alice })).status, 200)
  assert.equal((await search(alice, 'resistance')).status, 200)
  assert.equal((await runTool(alice, 'generate', generation)).status, 403)
  assert.equal((await search(bob, 'resistance')).status, 401)
  const aiGroup = crypto.randomUUID()
  assert.equal((await manage(owner, `/groups/${aiGroup}`, 'PUT', { name: 'AI lab' })).status, 204)
  await t.test('collection audiences require complete visibility and current write grants', async () => {
    const cookie = sessionCookie(await signIn('collection-editor'))
    const userId = await identity(cookie)
    assert.equal((await changeRole(owner, userId, 'grant_manager')).status, 204)
    const readWrite = ['content.read', 'content.write']
    const audienceWrite = [...readWrite, 'content.audience.write']
    const delegate = (groupId, permissions) => delegateGroup(owner, userId, groupId, permissions)
    const target = crypto.randomUUID()
    const publicTarget = crypto.randomUUID()
    const input = { title: 'Two groups', audience: 'groups', groupIds: [group, aiGroup], revision: null }
    assert.equal((await manage(owner, `/collections/${target}`, 'PUT', input)).status, 204)
    assert.equal((await manage(owner, `/collections/${publicTarget}`, 'PUT', { title: 'Everyone', audience: 'signed_in', groupIds: [], revision: null })).status, 204)
    const collectionRow = async actor => (await (await manage(actor, '/workspace')).json()).collections.find(row => row.id === target)
    assert.deepEqual(new Set((await collectionRow(owner)).groupIds), new Set(input.groupIds))
    assert.equal((await editPermissions(owner, userId, ['content.read'])).status, 204)
    assert.equal((await collectionRow(cookie)).groupIds, null)
    assert.equal((await manage(cookie, `/collections/${target}`, 'PUT', { ...input, revision: 0, groupIds: null })).status, 403)
    assert.equal((await editPermissions(owner, userId, audienceWrite)).status, 204)
    assert.equal((await collectionRow(cookie)).groupIds, null)
    assert.deepEqual((await (await manage(cookie, '/workspace')).json()).collections.find(row => row.id === publicTarget).groupIds, [])
    assert.equal((await delegate(group, ['groups.read'])).status, 204)
    assert.equal((await collectionRow(cookie)).groupIds, null)
    const update = body => manage(cookie, `/collections/${target}`, 'PUT', body)
    assert.equal((await update({ ...input, revision: 0, title: 'Guess' })).status, 409)
    assert.equal((await update({ ...input, revision: 0, audience: 'signed_in', groupIds: [] })).status, 409)
    assert.equal((await update({ ...input, revision: 0, groupIds: null, title: 'Safe rename' })).status, 204)
    assert.deepEqual(new Set((await collectionRow(owner)).groupIds), new Set(input.groupIds))
    assert.equal((await update({ ...input, revision: 1, audience: 'signed_in', groupIds: null })).status, 400)
    assert.equal((await manage(cookie, `/collections/${crypto.randomUUID()}`, 'PUT', { ...input, groupIds: null })).status, 400)
    assert.equal((await delegate(aiGroup, ['groups.read'])).status, 204)
    assert.deepEqual(new Set((await collectionRow(cookie)).groupIds), new Set(input.groupIds))
    assert.equal((await editPermissions(owner, userId, [...audienceWrite, 'groups.read'])).status, 204)
    assert.equal((await delegate(aiGroup, [])).status, 204)
    assert.deepEqual(new Set((await collectionRow(cookie)).groupIds), new Set(input.groupIds))
    const staleReader = new ManagementRepository(db, userId, sessionToken(cookie))
    assert.equal((await editPermissions(owner, userId, audienceWrite)).status, 204)
    const staleWorkspace = await staleReader.workspace()
    assert.equal(staleWorkspace.collections.find(row => row.id === target).groupIds, null)
    assert.equal(staleWorkspace.groups.some(row => row.id === aiGroup), false)
    assert.equal(JSON.stringify(staleWorkspace).includes(aiGroup), false)
    assert.equal((await editPermissions(owner, userId, [])).status, 204)
    assert.deepEqual((await staleReader.workspace()).collections, [])
    assert.equal(await staleReader.draft(resource), null)
    assert.deepEqual(await staleReader.drafts(collection), [])
    assert.equal((await editPermissions(owner, userId, audienceWrite)).status, 204)
    assert.equal((await delegate(aiGroup, ['groups.read'])).status, 204)
    assert.equal((await editPermissions(owner, userId, readWrite)).status, 204)
    assert.equal((await update({ ...input, revision: 1, title: 'Visible rename' })).status, 204)
    assert.equal((await update({ ...input, revision: 2, groupIds: [group] })).status, 409)
    assert.equal((await editPermissions(owner, userId, audienceWrite)).status, 204)
    assert.equal((await update({ ...input, revision: 2, groupIds: [group] })).status, 204)
    assert.equal((await delegate(aiGroup, [])).status, 204)
    assert.equal((await update({ ...input, revision: 3 })).status, 409)
    assert.equal((await manage(cookie, `/collections/${crypto.randomUUID()}`, 'PUT', input)).status, 409)
    assert.equal((await update({ ...input, revision: 3, groupIds: [group], title: 'Scoped rename' })).status, 204)

    const repository = new ManagementRepository(db, userId, sessionToken(cookie))
    const stable = { title: 'Scoped rename', audience: 'groups', groupIds: [group] }
    const changed = { ...stable, audience: 'signed_in', groupIds: [] }
    const snapshot = () => db.prepare(`SELECT title, audience, revision,
      (SELECT json_group_array(group_id) FROM collection_groups WHERE collection_id = ?) AS groups,
      (SELECT COUNT(*) FROM manager_audit WHERE target_id = ?) AS audits FROM collections WHERE id = ?`)
      .bind(target, target, target).first()
    const reset = async () => {
      await db.prepare("UPDATE users SET role = 'manager', disabled_at = NULL WHERE id = ?").bind(userId).run()
      await db.prepare('DELETE FROM management_grants WHERE user_id = ? AND group_id IS NULL').bind(userId).run()
      await db.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)').bind(userId, JSON.stringify(audienceWrite)).run()
      await db.prepare("INSERT OR IGNORE INTO management_grants (user_id, group_id, permission) VALUES (?, ?, 'groups.read')").bind(userId, group).run()
    }
    const cases = [
      { name: 'content.read revoked', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.read'", input: stable },
      { name: 'content.write revoked', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.write'", input: stable },
      { name: 'audience grant revoked', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.audience.write'", input: changed },
      { name: 'group visibility revoked', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'groups.read'", input: changed },
      { name: 'account disabled', sql: 'UPDATE users SET disabled_at = 1 WHERE id = ?', input: stable },
      { name: 'role revoked', sql: "UPDATE users SET role = 'learner' WHERE id = ?", input: stable },
    ]
    for (const scenario of cases) {
      await reset()
      const before = await snapshot()
      await db.prepare(scenario.sql).bind(userId).run()
      assert.equal(await repository.saveCollection(target, scenario.input, 4), false, scenario.name)
      assert.deepEqual(await snapshot(), before, scenario.name)
      assert.equal(await repository.saveCollection(crypto.randomUUID(), stable, null), false, scenario.name)
    }
    await reset()
    await db.prepare("DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.audience.write'").bind(userId).run()
    assert.equal(await repository.saveCollection(target, { ...stable, title: 'No audience grant needed' }, 4), true)
    assert.equal(await repository.saveCollection(crypto.randomUUID(), { title: 'Public', audience: 'signed_in', groupIds: [] }, null), true)
    assert.equal(await repository.saveCollection(crypto.randomUUID(), stable, null), false)
    await reset()
    await db.prepare("DELETE FROM management_grants WHERE user_id = ? AND permission = 'groups.read'").bind(userId).run()
    assert.equal((await repository.workspace()).collections.find(row => row.id === target).groupIds, null)
    assert.equal(await repository.saveCollection(target, { ...stable, title: 'Preserved', groupIds: null }, 5), true)
    assert.deepEqual(new Set((await collectionRow(owner)).groupIds), new Set([group]))
    const ownerStore = new ManagementRepository(db, ownerId, sessionToken(owner))
    await db.prepare('UPDATE users SET disabled_at = 1 WHERE id = ?').bind(ownerId).run()
    assert.deepEqual(await ownerStore.workspace(), { groups: [], collections: [] })
    assert.equal(await ownerStore.saveCollection(target, changed, 6), false)
    await db.prepare('UPDATE users SET disabled_at = NULL WHERE id = ?').bind(ownerId).run()
    await db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").bind(ownerId).run()
    assert.equal(await ownerStore.saveCollection(target, changed, 6), false)
    await db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").bind(ownerId).run()
    assert.equal(await ownerStore.saveCollection(target, changed, 6), true)
  })
  await t.test('management writes recheck current session, grants, roles and target scope atomically', async () => {
    const managerCookie = sessionCookie(await signIn('management-write-race'))
    const ownerCookie = sessionCookie(await signIn('management-owner-race'))
    const subjectCookie = sessionCookie(await signIn('management-subject-race'))
    const managerId = await identity(managerCookie)
    const raceOwnerId = await identity(ownerCookie)
    const subjectId = await identity(subjectCookie)
    const managerToken = sessionToken(managerCookie)
    const ownerToken = sessionToken(ownerCookie)
    const managerDigest = createHash('sha256').update(managerToken).digest('hex')
    const ownerDigest = createHash('sha256').update(ownerToken).digest('hex')
    const groupId = crypto.randomUUID()
    const otherGroup = crypto.randomUUID()
    const collectionId = crypto.randomUUID()
    const draftId = crypto.randomUUID()
    const grants = ['accounts.read', 'accounts.status.write', 'accounts.sessions.revoke', 'groups.read', 'groups.create',
      'content.read', 'content.write', 'content.audience.write', 'content.publish']
    await db.batch([
      db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").bind(managerId),
      db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").bind(raceOwnerId),
      db.prepare('INSERT INTO learner_groups (id, name, permissions) VALUES (?, ?, ?), (?, ?, ?)')
        .bind(groupId, 'Race group', '[]', otherGroup, 'Race other group', '[]'),
      db.prepare('INSERT INTO collections (id, title, audience, published_at) VALUES (?, ?, ?, ?)')
        .bind(collectionId, 'Race collection', 'signed_in', Date.now()),
      db.prepare('INSERT INTO resource_drafts (id, collection_id, title, locale, questions) VALUES (?, ?, ?, ?, ?)')
        .bind(draftId, collectionId, 'Race draft', 'en', JSON.stringify([question])),
      db.prepare('INSERT INTO catalog_releases (collection_id, slug, version, locale, title) VALUES (?, ?, 1, ?, ?)')
        .bind(collectionId, crypto.randomUUID(), 'en', 'Race release'),
    ])
    const reset = async () => {
      await db.batch([
        db.prepare("UPDATE users SET role = 'manager', disabled_at = NULL WHERE id = ?").bind(managerId),
        db.prepare("UPDATE users SET role = 'owner', disabled_at = NULL WHERE id = ?").bind(raceOwnerId),
        db.prepare("UPDATE users SET role = 'learner', disabled_at = NULL WHERE id = ?").bind(subjectId),
        db.prepare('DELETE FROM management_grants WHERE user_id = ?').bind(raceOwnerId),
        db.prepare('DELETE FROM management_grants WHERE user_id = ?').bind(managerId),
        db.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)').bind(managerId, JSON.stringify(grants)),
        db.prepare('INSERT INTO management_grants (user_id, group_id, permission) SELECT ?, ?, value FROM json_each(?)')
          .bind(managerId, groupId, JSON.stringify(['groups.read', 'groups.write', 'groups.members.write'])),
        db.prepare('INSERT OR REPLACE INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?), (?, ?, ?)')
          .bind(managerDigest, managerId, Date.now() + 600000, ownerDigest, raceOwnerId, Date.now() + 600000),
      ])
    }
    await reset()
    const managerStore = new ManagementRepository(db, managerId, managerToken)
    const ownerStore = new ManagementRepository(db, raceOwnerId, ownerToken)
    const collectionInput = { title: 'Updated race collection', audience: 'signed_in', groupIds: [] }
    const draftInput = { collectionId, title: 'Updated race draft', locale: 'en', questions: [question] }
    const snapshot = async () => {
      const tables = ['users', 'sessions', 'learner_groups', 'group_members', 'management_grants', 'account_permissions',
        'collections', 'collection_groups', 'resource_drafts', 'catalog_releases', 'catalog_questions', 'catalog_answer_keys', 'manager_audit']
      return Promise.all(tables.map(async table => (await db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results))
    }
    const deny = async (label, change, operation) => {
      await reset()
      await change()
      const before = await snapshot()
      assert.equal(await operation(), false, label)
      assert.deepEqual(await snapshot(), before, label)
    }
    const removeGrant = permission => db.prepare('DELETE FROM management_grants WHERE user_id = ? AND permission = ? AND group_id IS NULL')
      .bind(managerId, permission).run()
    const managerCases = [
      { name: 'create group', permissions: ['groups.read', 'groups.create'], run: () => managerStore.createGroup(crypto.randomUUID(), 'Denied group') },
      { name: 'suspend', permissions: ['accounts.read', 'accounts.status.write'], run: () => managerStore.accountStatus(subjectId, true) },
      { name: 'revoke sessions', permissions: ['accounts.read', 'accounts.sessions.revoke'], run: () => managerStore.revokeSessions(subjectId) },
      { name: 'create collection', permissions: ['content.read', 'content.write'], run: () => managerStore.saveCollection(crypto.randomUUID(), collectionInput, null) },
      { name: 'update collection', permissions: ['content.read', 'content.write'], run: () => managerStore.saveCollection(collectionId, collectionInput, 0) },
      { name: 'archive collection', permissions: ['content.read', 'content.publish'], run: () => managerStore.collectionStatus(collectionId, 0, false) },
      { name: 'create draft', permissions: ['content.read', 'content.write'], run: () => managerStore.saveDraft(crypto.randomUUID(), draftInput, null) },
      { name: 'update draft', permissions: ['content.read', 'content.write'], run: () => managerStore.saveDraft(draftId, draftInput, 0) },
      { name: 'publish draft', permissions: ['content.read', 'content.publish'], run: () => managerStore.publishDraft(draftId, 0) },
    ]
    const managerInvalidations = [
      { name: 'session revoked', run: () => db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(managerDigest).run() },
      { name: 'session expired', run: () => db.prepare('UPDATE sessions SET expires_at = 0 WHERE token_digest = ?').bind(managerDigest).run() },
      { name: 'session reassigned', run: () => db.prepare('UPDATE sessions SET user_id = ? WHERE token_digest = ?').bind(subjectId, managerDigest).run() },
      { name: 'disabled', run: () => db.prepare('UPDATE users SET disabled_at = 1 WHERE id = ?').bind(managerId).run() },
      { name: 'demoted', run: () => db.prepare("UPDATE users SET role = 'learner' WHERE id = ?").bind(managerId).run() },
    ]
    for (const operation of managerCases) {
      for (const permission of operation.permissions) await deny(`${operation.name}: ${permission} revoked`, () => removeGrant(permission), operation.run)
      for (const invalidation of managerInvalidations) await deny(`${operation.name}: ${invalidation.name}`, invalidation.run, operation.run)
    }
    const groupCases = [
      { name: 'rename', run: () => managerStore.renameGroup(groupId, 'Race group', 'Denied rename') },
      { name: 'add member', run: () => managerStore.membership(groupId, subjectId, true) },
    ]
    for (const operation of groupCases) {
      for (const invalidation of managerInvalidations) await deny(`${operation.name}: ${invalidation.name}`, invalidation.run, operation.run)
      for (const permission of ['groups.read', operation.name === 'rename' ? 'groups.write' : 'groups.members.write']) {
        await deny(`${operation.name}: scoped ${permission} revoked`, () => db.prepare('DELETE FROM management_grants WHERE user_id = ? AND group_id = ? AND permission = ?')
          .bind(managerId, groupId, permission).run(), operation.run)
      }
    }
    await deny('scope cannot be borrowed from another group', async () => {
      await db.prepare('UPDATE management_grants SET group_id = ? WHERE user_id = ? AND group_id = ?').bind(otherGroup, managerId, groupId).run()
    }, () => managerStore.renameGroup(groupId, 'Race group', 'Denied rename'))
    const ownerCases = [
      { name: 'group policy', run: () => ownerStore.setGroupPermissions(groupId, ['practice.view'], 0) },
      { name: 'account role', run: async () => ownerStore.accountRole(subjectId, 'manager', await accessRevision(subjectId)) },
      { name: 'account permissions', run: async () => ownerStore.setPermissions(subjectId, ['practice.view'], await accessRevision(subjectId)) },
      { name: 'group delegation', run: async () => ownerStore.setGroupDelegation(managerId, { groupId, permissions: ['groups.read'] }, await accessRevision(managerId)) },
    ]
    for (const operation of ownerCases) {
      for (const invalidation of [
        { name: 'owner role revoked', run: () => db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").bind(raceOwnerId).run() },
        { name: 'owner disabled', run: () => db.prepare('UPDATE users SET disabled_at = 1 WHERE id = ?').bind(raceOwnerId).run() },
        { name: 'owner session revoked', run: () => db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(ownerDigest).run() },
        { name: 'owner session expired', run: () => db.prepare('UPDATE sessions SET expires_at = 0 WHERE token_digest = ?').bind(ownerDigest).run() },
        { name: 'owner session reassigned', run: () => db.prepare('UPDATE sessions SET user_id = ? WHERE token_digest = ?').bind(subjectId, ownerDigest).run() },
      ]) await deny(`${operation.name}: ${invalidation.name}`, invalidation.run, operation.run)
    }
    for (const operation of [
      () => ownerStore.accountStatus(managerId, true),
      () => ownerStore.revokeSessions(managerId),
      () => ownerStore.membership(groupId, managerId, true),
    ]) await deny('demoted owner cannot manage a manager', async () => {
      await db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").bind(raceOwnerId).run()
      await db.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)')
        .bind(raceOwnerId, JSON.stringify(['accounts.read', 'accounts.status.write', 'accounts.sessions.revoke', 'groups.read', 'groups.members.write'])).run()
    }, operation)
    for (const scenario of [
      { actorId: managerId, token: managerToken, change: () => db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(managerDigest).run(),
        run: repository => repository.saveDraft(draftId, draftInput, 0) },
      { actorId: managerId, token: managerToken, change: () => db.prepare("DELETE FROM management_grants WHERE user_id = ? AND group_id = ? AND permission = 'groups.write'").bind(managerId, groupId).run(),
        run: repository => repository.renameGroup(groupId, 'Race group', 'Denied rename') },
      { actorId: raceOwnerId, token: ownerToken, change: () => db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").bind(raceOwnerId).run(),
        run: async repository => repository.setPermissions(subjectId, ['practice.view'], await accessRevision(subjectId)) },
    ]) {
      await reset()
      let before
      const interceptedDb = {
        prepare: sql => db.prepare(sql),
        batch: async statements => { await scenario.change(); before = await snapshot(); return db.batch(statements) },
      }
      assert.equal(await scenario.run(new ManagementRepository(interceptedDb, scenario.actorId, scenario.token)), false)
      assert.deepEqual(await snapshot(), before)
    }
    await reset()
    assert.equal(await managerStore.renameGroup(groupId, 'Race group', 'Race renamed'), true)
    assert.equal(await managerStore.membership(groupId, subjectId, true), true)
    await deny('remove member after scoped write revocation', () => db.prepare("DELETE FROM management_grants WHERE user_id = ? AND group_id = ? AND permission = 'groups.members.write'")
      .bind(managerId, groupId).run(), () => managerStore.membership(groupId, subjectId, false))
    await deny('remove member after session revocation', () => db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(managerDigest).run(),
      () => managerStore.membership(groupId, subjectId, false))
    await reset()
    assert.equal(await managerStore.membership(groupId, subjectId, false), true)
    await deny('reactivate after status grant revocation', async () => {
      await db.prepare('UPDATE users SET disabled_at = 1 WHERE id = ?').bind(subjectId).run()
      await removeGrant('accounts.status.write')
    }, () => managerStore.accountStatus(subjectId, false))
    await deny('publish collection after publish grant revocation', async () => {
      await db.prepare('UPDATE collections SET archived_at = 1 WHERE id = ?').bind(collectionId).run()
      await removeGrant('content.publish')
    }, () => managerStore.collectionStatus(collectionId, 0, true))
    await db.prepare('UPDATE collections SET archived_at = NULL WHERE id = ?').bind(collectionId).run()
    await reset()
    const beforeRollback = await snapshot()
    await db.prepare("CREATE TRIGGER fail_race_publication BEFORE INSERT ON catalog_questions BEGIN SELECT RAISE(ABORT, 'race rollback'); END").run()
    await assert.rejects(managerStore.publishDraft(draftId, 0))
    await db.prepare('DROP TRIGGER fail_race_publication').run()
    assert.deepEqual(await snapshot(), beforeRollback)
    assert.equal(await managerStore.publishDraft(draftId, 0), true)
    assert.equal(await managerStore.collectionStatus(collectionId, 0, false), true)

    await reset()
    assert.equal(await ownerStore.setPermissions(subjectId, ['practice.view'], await accessRevision(subjectId)), true)
    const revisionBeforeExpiry = await accessRevision(subjectId)
    await db.prepare(`CREATE TRIGGER expire_owner_during_access_replace AFTER DELETE ON account_permissions
      WHEN OLD.user_id = '${subjectId}' BEGIN
        UPDATE sessions SET expires_at = 0 WHERE user_id = '${raceOwnerId}';
      END`).run()
    try {
      assert.equal(await ownerStore.setPermissions(subjectId, ['generate.run'], revisionBeforeExpiry), true)
      assert.equal(await accessRevision(subjectId), revisionBeforeExpiry + 1)
      assert.deepEqual((await db.prepare('SELECT permission FROM account_permissions WHERE user_id = ?').bind(subjectId).all()).results,
        [{ permission: 'generate.run' }])
      assert.deepEqual(JSON.parse((await db.prepare("SELECT detail FROM manager_audit WHERE target_id = ? AND action = 'account.permissions_changed' ORDER BY id DESC LIMIT 1")
        .bind(subjectId).first()).detail), { permissions: ['generate.run'] })
    } finally {
      await db.prepare('DROP TRIGGER expire_owner_during_access_replace').run()
    }
  })
  assert.deepEqual((await (await manage(owner, '/workspace')).json()).groups.find(row => row.id === aiGroup).permissions, [])
  assert.equal((await groupPolicy(owner, aiGroup, 0, ['generate.run'])).status, 204)
  assert.equal((await manage(owner, `/groups/${aiGroup}/members/${aliceId}`, 'PUT')).status, 204)
  assert.equal((await runTool(alice, 'generate', generation)).status, 200)
  const learnerActor = (await (await call(`${api}/auth/session`, { cookie: alice })).json()).account
  const aiSection = managerSections.find(section => section.id === 'ai')
  const assignmentSection = managerSections.find(section => section.id === 'ai-groups')
  assert.equal((await call(`${api}/tools/config`, { cookie: alice })).status, 403)
  assert.equal(aiSection.visible(learnerActor), false)
  assert.equal(assignmentSection.visible(learnerActor), false)
  assert.equal(aiSection.visible({ ...learnerActor, permissions: [...learnerActor.permissions, 'ai.config.read'] }), false)
  assert.equal((await editPermissions(owner, aliceId, ['ai.config.read'])).status, 409)
  await db.prepare("INSERT INTO management_grants (user_id, permission) VALUES (?, 'ai.config.read')").bind(aliceId).run()
  assert.equal((await (await call(`${api}/auth/session`, { cookie: alice })).json()).account.permissions.includes('ai.config.read'), false)
  assert.equal((await call(`${api}/tools/config`, { cookie: alice })).status, 403)
  await db.prepare("DELETE FROM management_grants WHERE user_id = ? AND permission = 'ai.config.read'").bind(aliceId).run()

  const aiManager = sessionCookie(await signIn('ai-manager'))
  const aiManagerId = await identity(aiManager)
  assert.equal((await changeRole(owner, aiManagerId, 'grant_manager')).status, 204)
  assert.equal((await call(`${api}/tools/config`, { cookie: aiManager })).status, 403)
  const previousRevision = await accessRevision(aiManagerId)
  assert.equal((await editPermissions(owner, aiManagerId, ['ai.config.read'], previousRevision)).status, 204)
  assert.equal((await editPermissions(owner, aiManagerId, [], previousRevision)).status, 409)
  const aiManagerActor = (await (await call(`${api}/auth/session`, { cookie: aiManager })).json()).account
  assert.deepEqual(aiManagerActor.permissions, ['ai.config.read'])
  assert.equal(aiSection.visible(aiManagerActor), true)
  assert.equal(assignmentSection.visible(aiManagerActor), false)
  assert.equal(managerSectionForRoute(aiSection.to, aiManagerActor), 'ai')
  assert.equal(managerSectionForRoute(assignmentSection.to, aiManagerActor), 'ai-groups')
  assert.notEqual(aiSection.to.name, assignmentSection.to.name)
  assert.equal((await delegateGroup(owner, aiManagerId, aiGroup, ['groups.read'])).status, 204)
  const scopedAiManager = (await (await call(`${api}/auth/session`, { cookie: aiManager })).json()).account
  assert.equal(assignmentSection.visible(scopedAiManager), true)
  assert.deepEqual((await (await manage(aiManager, '/ai')).json()).groups.map(group => [group.id, group.canAssign]), [[aiGroup, false]])
  assert.equal((await delegateGroup(owner, aiManagerId, aiGroup, [])).status, 204)
  assert.deepEqual(await (await call(`${api}/tools/config`, { cookie: aiManager })).json(), { model: '@cf/testready/integration-model' })
  assert.equal((await manage(aiManager, '/workspace')).status, 403)
  assert.equal((await delegateGroup(owner, aiManagerId, aiGroup, ['ai.config.read'])).status, 400)
  await assert.rejects(db.prepare("INSERT INTO management_grants (user_id, group_id, permission) VALUES (?, ?, 'ai.config.read')").bind(aiManagerId, aiGroup).run())
  assert.equal((await editPermissions(owner, aiManagerId, [])).status, 204)
  assert.equal((await call(`${api}/tools/config`, { cookie: aiManager })).status, 403)
  assert.equal(aiSection.visible((await (await call(`${api}/auth/session`, { cookie: aiManager })).json()).account), false)
  assert.deepEqual((await (await call(`${api}/auth/session`, { cookie: alice })).json()).account.permissions,
    ['practice.view', 'practice.submit', 'generate.run', 'search.view'])
  assert.equal((await editPermissions(owner, aliceId, ['practice.view', 'generate.run'])).status, 204)
  assert.equal((await runTool(alice, 'generate', generation)).status, 200)
  assert.equal((await call(attemptPath, { cookie: alice })).status, 200)
  const managedAlice = (await (await manage(owner, `/accounts?q=${aliceId}`)).json()).accounts.find(row => row.id === aliceId)
  assert.deepEqual(managedAlice.permissions, ['practice.view', 'generate.run'])
  assert.equal('inheritsLearningPermissions' in managedAlice, false)
  assert.equal((await manage(owner, `/groups/${aiGroup}/members/${aliceId}`, 'DELETE')).status, 204)
  assert.equal((await runTool(alice, 'generate', generation)).status, 200)
  assert.equal((await editPermissions(owner, aliceId, [])).status, 204)
  assert.equal((await runTool(alice, 'generate', generation)).status, 403)
  assert.equal((await manage(owner, `/groups/${aiGroup}/members/${aliceId}`, 'PUT')).status, 204)
  assert.equal((await runTool(alice, 'generate', generation)).status, 200)
  assert.equal((await manage(owner, `/groups/${group}/members/${aliceId}`, 'DELETE')).status, 204)
  assert.equal((await runTool(alice, 'generate', generation)).status, 200)
  assert.equal((await search(alice, 'resistance')).status, 403)
  assert.equal((await manage(owner, `/groups/${group}/members/${aliceId}`, 'PUT')).status, 204)
  assert.equal((await call(attemptPath, { cookie: alice })).status, 403)
  const ownedHistory = await (await call(`${api}/practice/attempts`, { cookie: alice })).json()
  assert.equal(ownedHistory.attempts.find(row => row.id === started.id).canOpen, false)
  const ownedExport = await (await call(`${api}/practice/export`, { cookie: alice })).json()
  assert.deepEqual(ownedExport.attempts.find(row => row.id === started.id).answers, exported.attempts[0].answers)
  assert.equal((await groupPolicy(owner, aiGroup, 1, [])).status, 204)
  assert.equal((await groupPolicy(owner, group, 1, ['practice.view'])).status, 204)
  assert.equal((await runTool(aliceOther, 'generate', generation)).status, 403)
  assert.equal((await manage(owner, `/groups/${aiGroup}/members/${aliceId}`, 'DELETE')).status, 204)
  const policyAudit = (await (await manage(owner, '/audit')).json()).events
  assert.ok(policyAudit.some(event => event.action === 'group.permissions_changed' && event.targetId === group))

  assert.equal((await editPermissions(editor, aliceId, ['generate.run'])).status, 403)
  assert.equal((await editPermissions(owner, aliceId, ['accounts.manage'])).status, 400)
  assert.equal((await editPermissions(owner, aliceId, ['practice.view', 'search.view'])).status, 204)
  assert.equal((await call(`${api}/tools/config`, { cookie: alice })).status, 403)
  assert.deepEqual(await (await call(`${api}/tools/config`, { cookie: owner })).json(), { model: '@cf/testready/integration-model' })
  assert.equal((await runTool(alice, 'generate', generation)).status, 403)
  assert.equal((await runTool(alice, 'explain', questionInput)).status, 403)
  const learnerSearch = await search(alice, 'resistance')
  assert.equal(learnerSearch.status, 200, await learnerSearch.clone().text())
  const learnerMatches = (await learnerSearch.json()).matches
  assert.ok(learnerMatches.length > 0)
  assert.ok(learnerMatches.every(match => match.type === 'single_choice'))
  assert.ok(learnerMatches.every(match => !('answer' in match) && !('analysis' in match)))
  const ownerMatches = (await (await search(owner, 'resistance')).json()).matches
  assert.deepEqual(ownerMatches, learnerMatches)
  assert.equal((await manage(owner, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 2 })).status, 204)
  assert.equal((await manage(owner, `/groups/${group}/members/${aliceId}`, 'DELETE')).status, 204)
  assert.equal((await (await search(alice, 'Corrected question')).json()).matches.some(match => match.id === question.id), false)
  assert.equal((await (await search(owner, 'Corrected question')).json()).matches.some(match => match.id === question.id), false)
  assert.equal((await (await manage(owner, `/resources/${resource}`)).json()).resource.questions[0].answer, question.answer)
  assert.equal((await call(attemptPath, { cookie: alice })).status, 200)
  assert.equal((await update(alice, command)).status, 403)

  assert.equal((await editPermissions(owner, aliceId, ['generate.run', 'search.view', 'search.explain'])).status, 204)
  const generated = await runTool(alice, 'generate', generation)
  assert.equal(generated.status, 200, await generated.clone().text())
  assert.equal((await generated.json()).questions.length, 1)
  const explained = await runTool(alice, 'explain', questionInput)
  assert.equal(explained.status, 200, await explained.clone().text())
  assert.match((await explained.json()).explanation, /current follows/i)
  assert.equal((await runTool(alice, 'generate', { ...generation, locale: 'xx' })).status, 400)
  assert.equal((await runTool(alice, 'explain', { ...questionInput, locale: 'xx' })).status, 400)
  const traditional = await runTool(alice, 'generate', { ...generation, locale: 'zh-TW' })
  assert.equal(traditional.status, 200)
  assert.equal((await traditional.json()).questions[0].analysis, 'Traditional Chinese')
  const simplified = await runTool(alice, 'explain', { ...questionInput, locale: 'zh' })
  assert.equal(simplified.status, 200)
  assert.match((await simplified.json()).explanation, /Simplified Chinese$/)
  assert.equal((await manage(owner, `/resources/${crypto.randomUUID()}`, 'PUT', { ...draft, locale: 'xx' })).status, 400)
  assert.equal((await call(attemptPath, { cookie: alice })).status, 403)
  assert.equal((await editPermissions(owner, aliceId, ['practice.explain', 'practice.view', 'practice.submit'])).status, 204)
  assert.equal((await search(alice, 'resistance')).status, 403)
  assert.equal((await runTool(alice, 'explain', questionInput)).status, 403)
  assert.equal((await editPermissions(owner, editorId, ['content.manage'])).status, 400)
  assert.equal((await editPermissions(owner, editorId, ['content.read', 'content.write', 'content.audience.write', 'content.publish'])).status, 204)
  assert.equal((await manage(editor, '/workspace')).status, 200)
  assert.deepEqual((await (await manage(editor, '/workspace')).json()).groups, [])
  assert.equal((await manage(editor, '/accounts')).status, 403)
  assert.equal((await manage(editor, '/audit')).status, 403)

  assert.equal((await editPermissions(owner, editorId, ['content.publish'])).status, 400)
  assert.equal((await editPermissions(owner, editorId, ['accounts.grants.read'])).status, 400)
  assert.equal((await editPermissions(owner, editorId, ['groups.members.read'])).status, 400)
  assert.equal((await editPermissions(owner, editorId, ['groups.policy.read'])).status, 400)
  assert.equal((await editPermissions(owner, editorId, ['accounts.read'])).status, 204)
  const accountOnlyWorkspace = await (await manage(editor, '/workspace')).json()
  assert.deepEqual(accountOnlyWorkspace.groups, [])
  const accountOnly = (await (await manage(editor, `/accounts?q=${aliceId}`)).json()).accounts[0]
  assert.equal(accountOnly.id, aliceId)
  assert.equal(accountOnly.groupIds, null)
  assert.equal(accountOnly.permissions, null)
  assert.equal(accountOnly.accessRevision, null)
  assert.equal(accountOnly.groupDelegations, null)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await editPermissions(owner, editorId, ['accounts.read', 'accounts.grants.read'])).status, 204)
  const grantReader = (await (await manage(editor, `/accounts?q=${aliceId}`)).json()).accounts[0]
  assert.equal(grantReader.groupIds, null)
  assert.deepEqual(grantReader.permissions, ['practice.view', 'practice.submit', 'practice.explain'])
  assert.deepEqual(grantReader.groupDelegations, [])
  assert.equal((await editPermissions(owner, editorId, ['groups.read'])).status, 204)
  const metadataOnly = (await (await manage(editor, '/workspace')).json()).groups
  assert.ok(metadataOnly.some(row => row.id === group && row.name === 'Trade learners'))
  assert.ok(metadataOnly.every(row => row.permissions === null && row.permissionRevision === null))
  assert.equal((await manage(editor, '/accounts')).status, 403)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await editPermissions(owner, editorId, ['groups.read', 'groups.policy.read'])).status, 204)
  const policyOnly = (await (await manage(editor, '/workspace')).json()).groups.find(row => row.id === group)
  assert.deepEqual(policyOnly.permissions, ['practice.view'])
  assert.equal(policyOnly.permissionRevision, 2)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await manage(owner, `/groups/${group}/members/${aliceId}`, 'PUT')).status, 204)
  assert.equal((await manage(owner, `/groups/${group}/members/${editorId}`, 'PUT')).status, 204)
  assert.equal((await editPermissions(owner, editorId, ['accounts.read', 'groups.read', 'groups.members.read'])).status, 204)
  const rosterReader = (await (await manage(editor, `/accounts?q=${aliceId}`)).json()).accounts[0]
  assert.deepEqual(rosterReader.groupIds, [group])
  assert.equal(rosterReader.permissions, null)
  const roster = (await (await manage(editor, `/groups/${group}/members`)).json()).members
  assert.ok(roster.some(row => row.id === aliceId))
  assert.ok(roster.some(row => row.id === editorId && row.role === 'manager'))
  assert.ok((await (await manage(editor, '/workspace')).json()).groups.every(row => row.permissions === null))
  assert.equal((await manage(owner, `/groups/${group}/members/${aliceId}`, 'DELETE')).status, 204)
  assert.equal((await manage(owner, `/groups/${group}/members/${editorId}`, 'DELETE')).status, 204)
  assert.equal((await editPermissions(owner, editorId, ['accounts.read', 'content.read'])).status, 204)
  assert.equal((await manage(editor, '/accounts')).status, 200)
  assert.equal((await manage(editor, `/accounts/${bobId}`, 'PATCH', { action: 'reactivate' })).status, 403)
  assert.equal((await manage(editor, `/accounts/${aliceId}`, 'PATCH', { action: 'revoke_sessions' })).status, 403)
  assert.equal((await manage(editor, `/resources/${resource}`)).status, 200)
  assert.equal((await manage(editor, `/resources/${resource}`, 'PUT', { ...draft, revision: 1 })).status, 403)
  assert.equal((await publishResource(1)).status, 403)
  assert.equal((await editPermissions(owner, editorId, ['accounts.read', 'accounts.sessions.revoke', 'content.read', 'content.write'])).status, 204)
  assert.equal((await manage(editor, `/accounts/${bobId}`, 'PATCH', { action: 'reactivate' })).status, 403)
  assert.equal((await manage(editor, `/collections/${collection}`, 'PUT', { ...collectionInput, groupIds: null, revision: 3, title: 'Renamed collection' })).status, 204)
  assert.equal((await manage(editor, `/collections/${collection}`, 'PUT', { ...collectionInput, revision: 4, audience: 'signed_in', groupIds: [] })).status, 409)
  assert.equal((await manage(editor, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 4 })).status, 403)

  const permissionsAuditCount = async () => (await db.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'account.permissions_changed' AND target_id = ?")
    .bind(editorId).first()).count
  const auditBeforeEmpty = await permissionsAuditCount()
  assert.equal((await editPermissions(owner, editorId, [])).status, 204)
  assert.equal(await permissionsAuditCount(), auditBeforeEmpty + 1)
  assert.deepEqual((await db.prepare('SELECT permission FROM management_grants WHERE user_id = ? AND group_id IS NULL').bind(editorId).all()).results, [])
  assert.deepEqual(JSON.parse((await db.prepare("SELECT detail FROM manager_audit WHERE action = 'account.permissions_changed' AND target_id = ? ORDER BY id DESC LIMIT 1").bind(editorId).first()).detail), { permissions: [] })
  assert.equal((await editPermissions(owner, editorId, ['content.manage'])).status, 400)
  assert.equal(await permissionsAuditCount(), auditBeforeEmpty + 1)
  const delegate = (cookie, permissions, revision) => delegateGroup(cookie, editorId, group, permissions, revision)
  assert.equal((await delegate(owner, ['groups.members.write'])).status, 400)
  const delegationRevision = await accessRevision(editorId)
  assert.equal((await delegate(owner, ['groups.read'], delegationRevision)).status, 204)
  assert.equal((await delegate(owner, [], delegationRevision)).status, 409)
  const scopedWorkspace = await (await manage(editor, '/workspace')).json()
  assert.deepEqual(scopedWorkspace.groups.map(row => row.id), [group])
  assert.equal(scopedWorkspace.groups[0].permissions, null)
  assert.equal(scopedWorkspace.groups[0].permissionRevision, null)
  assert.deepEqual(scopedWorkspace.collections, [])
  assert.equal((await manage(editor, '/accounts')).status, 403)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await manage(editor, `/groups/${aiGroup}/members`)).status, 403)
  assert.equal((await manage(editor, `/groups/${group}/members/${aliceId}`, 'DELETE')).status, 403)
  assert.equal((await delegate(editor, ['groups.read', 'groups.write'])).status, 403)
  assert.equal((await delegate(owner, ['groups.read', 'groups.members.read'])).status, 204)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 200)
  assert.equal((await manage(editor, `/groups/${aiGroup}/members`)).status, 403)
  assert.equal((await (await manage(editor, '/workspace')).json()).groups[0].permissions, null)
  assert.equal((await editPermissions(owner, editorId, ['accounts.read', 'accounts.grants.read'])).status, 204)
  const scopedAccount = (await (await manage(editor, `/accounts?q=${editorId}`)).json()).accounts[0]
  assert.equal(scopedAccount.groupIds, null)
  assert.deepEqual(scopedAccount.groupDelegations, [{ groupId: group, permissions: ['groups.read', 'groups.members.read'] }])
  assert.equal((await editPermissions(owner, editorId, [])).status, 204)
  assert.equal((await delegate(owner, ['groups.read', 'groups.policy.read'])).status, 204)
  const scopedPolicy = (await (await manage(editor, '/workspace')).json()).groups
  assert.deepEqual(scopedPolicy.map(row => row.id), [group])
  assert.deepEqual(scopedPolicy[0].permissions, ['practice.view'])
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await delegate(owner, ['groups.read', 'groups.write', 'groups.members.write'])).status, 204)
  assert.equal((await manage(editor, `/groups/${group}`, 'PATCH', { name: 'Scoped rename', expectedName: 'Trade learners' })).status, 204)
  assert.equal((await manage(editor, `/groups/${group}`, 'PATCH', { name: 'Stale rename', expectedName: 'Trade learners' })).status, 409)
  assert.equal((await manage(editor, `/groups/${aiGroup}`, 'PATCH', { name: 'Outside scope', expectedName: 'AI lab' })).status, 403)
  assert.equal((await manage(editor, `/groups/${group}/members`, 'POST', { account: editorId })).status, 409)
  const matchingEmail = 'manual-enrollment@example.test'
  await db.prepare('UPDATE users SET email = ? WHERE id IN (?, ?)').bind(matchingEmail, aliceId, ownerId).run()
  assert.equal((await manage(editor, `/groups/${group}/members`, 'POST', { account: matchingEmail })).status, 204)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await db.prepare("SELECT target_id, detail FROM manager_audit WHERE action = 'group.member_added' ORDER BY id DESC LIMIT 1").first()).target_id, aliceId)
  await db.prepare('UPDATE users SET email = NULL WHERE id IN (?, ?)').bind(aliceId, ownerId).run()
  assert.equal((await manage(editor, `/groups/${group}/members/${aliceId}`, 'DELETE')).status, 204)
  assert.equal((await groupPolicy(editor, group, 2, [])).status, 403)
  assert.equal((await delegate(owner, [])).status, 204)
  assert.equal((await manage(editor, `/groups/${group}/members`)).status, 403)
  assert.equal((await delegate(owner, ['groups.read'])).status, 204)
  const beforeDemotion = await accessRevision(editorId)
  assert.equal((await changeRole(owner, editorId, 'remove_manager', beforeDemotion)).status, 204)
  assert.equal((await changeRole(owner, editorId, 'grant_manager', beforeDemotion)).status, 409)
  assert.equal((await changeRole(owner, editorId, 'grant_manager')).status, 204)
  assert.equal((await manage(editor, '/workspace')).status, 403)

  const typeCounts = { single_choice: 1, multi_choice: 1, true_false: 1, fill_blank: 1, short_answer: 1 }
  assert.equal((await runTool(owner, 'generate', { ...generation, typeCounts: { single_choice: 8, multi_choice: 1 } })).status, 400)
  const mixedResponse = await runTool(owner, 'generate', { ...generation, typeCounts })
  assert.equal(mixedResponse.status, 200)
  const { questions: mixed } = await mixedResponse.json()
  assert.deepEqual(mixed.map(item => item.type), Object.keys(typeCounts))
  assert.equal(mixed[1].answer, 'AC')
  assert.deepEqual(mixed[2].options, [])

  const mixedCollection = crypto.randomUUID()
  const mixedResource = crypto.randomUUID()
  assert.equal((await manage(owner, `/collections/${mixedCollection}`, 'PUT', { title: 'Mixed practice', audience: 'signed_in', groupIds: [], revision: null })).status, 204)
  assert.equal((await manage(owner, `/resources/${mixedResource}`, 'PUT', { ...draft, collectionId: mixedCollection, questions: mixed })).status, 204)
  assert.equal((await manage(owner, `/resources/${mixedResource}/publish`, 'POST', { revision: 0 })).status, 204)
  assert.equal((await manage(owner, `/collections/${mixedCollection}`, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
  const reachShortAnswer = async (path, cookie) => {
    let revision = 0
    const change = async action => {
      const response = await call(path, { cookie, method: 'PATCH', body: { expectedRevision: revision, mutationId: crypto.randomUUID(), action } })
      assert.equal(response.status, 200, await response.clone().text())
      const { attempt } = await response.json()
      revision = attempt.revision
    }
    for (const [position, option] of ['A', 'CA', 'B', 'ohm'].entries()) {
      await change({ type: 'answer', questionId: mixed[position].id, option })
      await change({ type: 'move', position: position + 1 })
    }
    return revision
  }

  await t.test('AI results reauthorize in-flight session, permissions and content', async () => {
    const cookie = sessionCookie(await signIn('ai-race'))
    const userId = await identity(cookie)
    const token = cookie.slice(cookie.indexOf('=') + 1)
    const tokenDigest = createHash('sha256').update(token).digest('hex')
    const raceGroup = crypto.randomUUID()
    await db.prepare('INSERT INTO learner_groups (id, name, permissions) VALUES (?, ?, ?)')
      .bind(raceGroup, 'AI race group', JSON.stringify(['generate.run'])).run()
    const permissions = ['generate.run', 'search.view', 'search.explain', 'practice.view', 'practice.submit']
    const reset = async () => {
      await db.batch([
        db.prepare("UPDATE users SET role = 'learner', disabled_at = NULL WHERE id = ?").bind(userId),
        db.prepare('DELETE FROM account_permissions WHERE user_id = ?').bind(userId),
        db.prepare('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)').bind(userId, JSON.stringify(permissions)),
        db.prepare('INSERT INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?) ON CONFLICT(token_digest) DO UPDATE SET user_id = excluded.user_id, expires_at = excluded.expires_at').bind(tokenDigest, userId, Date.now() + 600000),
        db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?), (?, ?)').bind(group, userId, raceGroup, userId),
        db.prepare("UPDATE learner_groups SET permissions = '[\"generate.run\"]' WHERE id = ?").bind(raceGroup),
        db.prepare("UPDATE collections SET audience = 'signed_in', published_at = 1 WHERE id = ?").bind(mixedCollection),
      ])
    }
    const assertDenied = async (response, status) => {
      assert.equal(response.status, status, await response.clone().text())
      assert.deepEqual(await response.json(), { error: status === 401 ? 'sign_in_required' : 'not_allowed' })
    }
    const scenarios = [
      { name: 'run grant', sql: "DELETE FROM account_permissions WHERE user_id = ? AND permission = 'generate.run'", args: [userId], status: 403, noGroup: true },
      { name: 'group membership', sql: 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', args: [raceGroup, userId], status: 403, inherited: true },
      { name: 'group policy', sql: "UPDATE learner_groups SET permissions = '[]' WHERE id = ?", args: [raceGroup], status: 403, inherited: true },
      { name: 'disabled account', sql: 'UPDATE users SET disabled_at = ? WHERE id = ?', args: [Date.now(), userId], status: 401 },
      { name: 'revoked session', sql: 'DELETE FROM sessions WHERE token_digest = ?', args: [tokenDigest], status: 401 },
      { name: 'expired session', sql: 'UPDATE sessions SET expires_at = ? WHERE token_digest = ?', args: [Date.now() - 1, tokenDigest], status: 401 },
      { name: 'reassigned session', sql: 'UPDATE sessions SET user_id = ? WHERE token_digest = ?', args: [ownerId, tokenDigest], status: 401 },
    ]
    for (const scenario of scenarios) {
      await reset()
      if (scenario.noGroup) await db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(raceGroup, userId).run()
      if (scenario.inherited) await db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'generate.run'").bind(userId).run()
      await duringAi(scenario.sql, ...scenario.args)
      await assertDenied(await runTool(cookie, 'generate', generation), scenario.status)
    }
    for (const permission of ['search.view', 'search.explain']) {
      await reset()
      const { turnId } = await startTutor(cookie, { query: 'Corrected question', locale: 'en' })
      await duringAi('DELETE FROM account_permissions WHERE user_id = ? AND permission = ?', userId, permission)
      await assertDenied(await runTool(cookie, 'explain', { query: 'Corrected question', locale: 'en', followUp: { ...followUp, turnId } }), 403)
    }
    await reset()
    await duringAi('DELETE FROM sessions WHERE token_digest = ?', tokenDigest)
    await assertDenied(await runTool(cookie, 'explain', { query: 'Corrected question', locale: 'en' }), 401)
    await reset()
    assert.ok((await (await search(cookie, 'Corrected question')).json()).matches.some(match => match.id === question.id))
    await duringAi('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', group, userId)
    await assertDenied(await runTool(cookie, 'explain', { query: 'Corrected question', locale: 'en' }), 403)
    await reset()
    await duringAi('UPDATE collections SET published_at = NULL WHERE id = ?', collection)
    await assertDenied(await runTool(cookie, 'explain', { query: 'Corrected question', locale: 'en' }), 403)
    await db.prepare('UPDATE collections SET published_at = 1 WHERE id = ?').bind(collection).run()
    await reset()
    await duringAi('UPDATE catalog_questions SET stem = ? WHERE release_id = (SELECT id FROM catalog_releases WHERE slug = ? AND version = 2) AND id = ?', 'Changed question', resource, question.id)
    await assertDenied(await runTool(cookie, 'explain', { query: 'Corrected question', locale: 'en' }), 403)
    await db.prepare('UPDATE catalog_questions SET stem = ? WHERE release_id = (SELECT id FROM catalog_releases WHERE slug = ? AND version = 2) AND id = ?').bind('Corrected question', resource, question.id).run()
    await reset()
    await db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").bind(userId).run()
    await db.prepare("INSERT INTO management_grants (user_id, permission) VALUES (?, 'content.read')").bind(userId).run()
    await db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(group, userId).run()
    await duringAi("DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.read'", userId)
    const staffExplanation = await runTool(cookie, 'explain', { query: 'Corrected question', locale: 'en' })
    assert.equal(staffExplanation.status, 200)
    assert.ok((await staffExplanation.json()).matches.every(match => match.id !== question.id && !('answer' in match)))

    await db.prepare('INSERT INTO collection_groups (collection_id, group_id) VALUES (?, ?)').bind(mixedCollection, raceGroup).run()
    for (const scenario of [
      { sql: "DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.submit'", args: [userId], status: 403 },
      { sql: "DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.view'", args: [userId], status: 403 },
      { sql: 'DELETE FROM sessions WHERE token_digest = ?', args: [tokenDigest], status: 401 },
      { sql: 'UPDATE sessions SET user_id = ? WHERE token_digest = ?', args: [ownerId, tokenDigest], status: 401 },
      { sql: 'UPDATE collections SET published_at = NULL WHERE id = ?', args: [mixedCollection], status: 404 },
      { sql: 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', args: [raceGroup, userId], status: 404, restricted: true },
    ]) {
      await reset()
      await db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(group, userId).run()
      if (scenario.restricted) await db.prepare("UPDATE collections SET audience = 'groups' WHERE id = ?").bind(mixedCollection).run()
      const path = `${api}/practice/attempts/${crypto.randomUUID()}`
      const startedResponse = await call(path, { cookie, method: 'PUT', body: { slug: mixedResource, version: 1, locale: 'en' } })
      assert.equal(startedResponse.status, 200)
      const revision = await reachShortAnswer(path, cookie)
      await duringAi(scenario.sql, ...scenario.args)
      const response = await call(path, { cookie, method: 'PATCH', body: { expectedRevision: revision, mutationId: crypto.randomUUID(), action: { type: 'answer', questionId: mixed[4].id, option: 'A complete path is needed.' } } })
      if (scenario.status === 404) {
        assert.equal(response.status, 404, await response.clone().text())
        assert.deepEqual(await response.json(), { error: 'attempt_not_found' })
      } else await assertDenied(response, scenario.status)
      const attemptId = path.split('/').pop()
      const state = await db.prepare('SELECT revision, (SELECT COUNT(*) FROM practice_answers WHERE user_id = ? AND attempt_id = ?) AS answers FROM practice_attempts WHERE user_id = ? AND id = ?').bind(userId, attemptId, userId, attemptId).first()
      assert.equal(state.revision, revision)
      assert.equal(state.answers, 4)
    }
    await reset()
  })
  const mixedPath = `${api}/practice/attempts/${crypto.randomUUID()}`
  const mixedStarted = await call(mixedPath, { cookie: alice, method: 'PUT', body: { slug: mixedResource, version: 1, locale: 'en' } })
  assert.equal(mixedStarted.status, 200)
  let mixedAttempt = (await mixedStarted.json()).attempt
  const submit = (action, mutationId = crypto.randomUUID(), expectedRevision = mixedAttempt.revision) =>
    call(mixedPath, { cookie: alice, method: 'PATCH', body: { action, expectedRevision, mutationId } })
  assert.equal(mixedAttempt.currentQuestion.feedback, null)
  assert.deepEqual(Object.keys(mixedAttempt.currentQuestion.question), ['id', 'type', 'stem', 'options'])
  const explainPractice = (path, cookie, questionId = mixed[0].id, continuation, image) => call(`${path}/explain`, {
    cookie, method: 'POST', body: { questionId, locale: 'en', followUp: continuation, image },
  })
  assert.equal((await explainPractice(mixedPath, alice, mixed[0].id, followUp, tutorImage)).status, 404)
  const selections = ['B', 'CA', 'B', 'ＯＨＭ。', 'A complete path is needed.']
  for (const [position, option] of selections.entries()) {
    const action = { type: 'answer', questionId: mixed[position].id, option }
    const mutationId = crypto.randomUUID()
    const revision = mixedAttempt.revision
    const answered = await submit(action, mutationId)
    assert.equal(answered.status, 200, await answered.clone().text())
    mixedAttempt = (await answered.json()).attempt
    assert.equal(mixedAttempt.currentQuestion.feedback.correct, position !== 0)
    if (position + 1 < selections.length) {
      mixedAttempt = (await (await submit({ type: 'move', position: position + 1 })).json()).attempt
    } else {
      assert.equal(mixedAttempt.currentQuestion.feedback.aiFeedback, 'Both describe a closed circuit.')
      const retry = await submit(action, mutationId, revision)
      assert.equal(retry.status, 200)
      assert.equal((await retry.json()).attempt.revision, mixedAttempt.revision)
    }
  }
  const mixedFinished = await submit({ type: 'finish' })
  assert.equal(mixedFinished.status, 200)
  assert.equal(mixedFinished.headers.get('cache-control'), 'no-store')
  const completed = (await mixedFinished.json()).attempt
  assert.equal(completed.correct, 4)
  assert.equal(completed.currentQuestion, null)
  assert.deepEqual(completed.missedPositions, [0])
  assert.equal('reviewQuestions' in completed, false)
  const review = await call(mixedPath, { cookie: aliceOther })
  assert.equal(review.status, 200)
  assert.equal(review.headers.get('cache-control'), 'no-store')
  const reviewed = (await review.json()).attempt
  assert.equal(reviewed.currentQuestion, null)
  assert.deepEqual(reviewed.reviewQuestions.map(item => item.question.id), mixed.map(item => item.id))
  assert.ok(reviewed.reviewQuestions.every(item => item.feedback !== null))
  assert.deepEqual(reviewed.reviewQuestions[0], {
    position: 0,
    question: { id: mixed[0].id, stem: mixed[0].stem, type: mixed[0].type, options: mixed[0].options },
    feedback: { selected: 'B', correct: false, answer: mixed[0].answer, analysis: mixed[0].analysis },
  })
  assert.equal((await call(mixedPath, { cookie: owner })).status, 404)
  const mixedTutor = await explainPractice(mixedPath, alice)
  assert.equal(mixedTutor.status, 200)
  const mixedTurn = await mixedTutor.json()
  await duringAi('UPDATE collections SET published_at = NULL WHERE id = ?', mixedCollection)
  assert.equal((await explainPractice(mixedPath, alice, mixed[0].id, { ...followUp, turnId: mixedTurn.turnId })).status, 404)
  await db.prepare('UPDATE collections SET published_at = 1 WHERE id = ?').bind(mixedCollection).run()

  await t.test('named AI profiles select models and credentials per learner group', async t => {
    const read = cookie => manage(cookie, '/ai')
    const save = (cookie, body) => manage(cookie, '/ai', 'PUT', body)
    const models = (cookie, body) => manage(cookie, '/ai/models', 'POST', body)
    const check = (cookie, body) => manage(cookie, '/ai/test', 'POST', body)
    const deployed = await (await read(owner)).json()
    assert.equal(deployed.settings.model, '@cf/testready/integration-model')
    assert.equal(deployed.revision, 0)
    assert.deepEqual(await (await check(owner, {
      ...deployed.settings, revision: 0, reasoningEffort: 'medium', topP: 0.9,
    })).json(), { ok: true })
    const primaryId = crypto.randomUUID()
    const backupId = crypto.randomUUID()
    const workersId = crypto.randomUUID()
    const input = {
      profileId: primaryId, name: 'Primary profile', makeDefault: true,
      ...deployed.settings, revision: deployed.revision, provider: 'openai-compatible', endpoint: aiEndpoint,
      model: 'test-model', newCredential: { name: 'Staff key', apiKey: testApiKey }, maxTokens: 32000, temperature: null, topP: 0.9,
      reasoningEffort: 'low',
    }
    assert.equal((await read(alice)).status, 403)
    assert.equal((await editPermissions(owner, aiManagerId, ['ai.config.read'])).status, 204)
    assert.equal((await read(aiManager)).status, 200)
    assert.equal((await save(aiManager, input)).status, 403)
    assert.equal((await models(aiManager, input)).status, 403)
    assert.equal((await check(aiManager, input)).status, 403)
    assert.equal((await editPermissions(owner, aiManagerId, ['ai.config.write'])).status, 400)
    assert.equal((await editPermissions(owner, aiManagerId, ['ai.config.read', 'ai.config.write'])).status, 204)

    const option = name => deployed.credentials.find(credential => credential.name === name)
    assert.deepEqual(deployed.credentials.map(({ endpoint, name, source }) => ({ endpoint, name, source })), [
      { endpoint: aiEndpoint, name: 'Primary', source: 'deployment' },
      { endpoint: aiEndpoint, name: 'Evaluation', source: 'deployment' },
    ])
    assert.ok(!JSON.stringify(deployed).includes(deploymentApiKey) && !JSON.stringify(deployed).includes(secondDeploymentKey))
    const choose = { ...input, newCredential: undefined, credentialId: option('Evaluation').id }
    assert.deepEqual(await (await models(aiManager, choose)).json(), { models: ['test-model'] })
    assert.equal(providerCalls.at(-1).key, `Bearer ${secondDeploymentKey}`)
    assert.deepEqual(await (await check(aiManager, choose)).json(), { ok: true })
    assert.equal(providerCalls.at(-1).key, `Bearer ${secondDeploymentKey}`)

    const callsBefore = providerCalls.length
    assert.equal((await check(aiManager, { ...choose, endpoint: otherAiEndpoint })).status, 400)
    assert.equal((await check(aiManager, { ...input, newCredential: undefined })).status, 400)
    assert.equal((await check(aiManager, { ...input, credentialId: choose.credentialId })).status, 400)
    assert.equal((await check(aiManager, { ...input, endpoint: 'https://unapproved.example/v1' })).status, 400)
    assert.equal(providerCalls.length, callsBefore)
    const redirect = await models(aiManager, { ...input, newCredential: { name: 'Redirect', apiKey: 'redirect-key' } })
    assert.equal(redirect.status, 502)
    assert.ok(!providerCalls.some(call => call.redirected))
    const rejected = await models(aiManager, { ...input, newCredential: { name: 'Invalid', apiKey: 'invalid-key' } })
    assert.equal(rejected.status, 502)
    assert.deepEqual(await rejected.json(), { error: 'ai_provider_auth' })
    assert.deepEqual(await (await models(aiManager, input)).json(), { models: ['test-model'] })
    assert.deepEqual(await (await check(aiManager, input)).json(), { ok: true })
    assert.equal((await (await read(owner)).json()).revision, 0)
    const rejectedSave = await save(aiManager, { ...input, newCredential: { name: 'Invalid', apiKey: 'invalid-key' } })
    assert.equal(rejectedSave.status, 502)
    assert.deepEqual(await rejectedSave.json(), { error: 'ai_provider_auth' })
    assert.equal((await (await read(owner)).json()).settings.provider, 'workers-ai')

    const saved = await save(aiManager, input)
    assert.equal(saved.status, 200, await saved.clone().text())
    const active = await saved.json()
    assert.equal(active.revision, 1)
    const staffKey = active.credentials.find(key => key.id === active.settings.credentialId)
    assert.deepEqual({ endpoint: staffKey.endpoint, name: staffKey.name, source: staffKey.source }, {
      endpoint: aiEndpoint, name: 'Staff key', source: 'stored',
    })
    assert.ok(!JSON.stringify(active).includes(testApiKey))
    assert.deepEqual(await (await read(aiManager)).json(), active)
    const encrypted = await db.prepare('SELECT encrypted_keys FROM hosted_ai_endpoint_keys WHERE endpoint = ?').bind(aiEndpoint).first('encrypted_keys')
    assert.ok(encrypted)
    assert.ok(!encrypted.includes(testApiKey))
    assert.equal((await save(owner, input)).status, 409)
    const retained = { ...active.settings, profileId: primaryId, name: input.name, makeDefault: true, revision: active.revision }
    assert.equal((await save(owner, { ...retained, endpoint: otherAiEndpoint })).status, 400)
    assert.equal((await models(owner, { ...retained, endpoint: otherAiEndpoint })).status, 400)
    assert.deepEqual(await (await models(owner, retained)).json(), { models: ['test-model'] })

    const duplicate = await save(aiManager, { ...retained, credentialId: null, newCredential: { name: 'Staff key', apiKey: replacementApiKey } })
    assert.deepEqual(await duplicate.json(), { error: 'ai_credential_name_taken' })
    const rotation = await save(aiManager, {
      ...retained, profileId: backupId, model: 'backup-model', name: 'Backup profile', makeDefault: false,
      credentialId: null, newCredential: { name: 'Backup key', apiKey: replacementApiKey },
    })
    assert.equal(rotation.status, 200, await rotation.clone().text())
    const secondActive = await rotation.json()
    assert.equal(secondActive.revision, 2)
    assert.equal(secondActive.defaultProfileId, primaryId)
    assert.equal(secondActive.profiles.find(profile => profile.id === backupId).assigned, false)
    assert.equal(secondActive.credentials.find(key => key.id === secondActive.profiles.find(profile => profile.id === backupId).credentialId).name, 'Backup key')
    assert.ok(secondActive.credentials.some(key => key.id === staffKey.id))
    assert.notEqual(await db.prepare('SELECT encrypted_keys FROM hosted_ai_endpoint_keys WHERE endpoint = ?').bind(aiEndpoint).first('encrypted_keys'), encrypted)

    const generated = await runTool(owner, 'generate', generation)
    assert.equal(generated.status, 200, await generated.clone().text())
    assert.equal((await generated.json()).questions[0].analysis, 'Generated by the configured provider.')
    assert.equal((await (await runTool(owner, 'explain', questionInput)).json()).explanation, 'Explanation from the configured provider.')
    const attemptPath = `${api}/practice/attempts/${crypto.randomUUID()}`
    const practice = await call(attemptPath, { cookie: alice, method: 'PUT', body: { slug: mixedResource, version: 1, locale: 'en' } })
    assert.equal(practice.status, 200)
    const beforeUnansweredExplanation = providerCalls.length
    assert.equal((await explainPractice(attemptPath, alice, mixed[0].id)).status, 404)
    assert.equal(providerCalls.length, beforeUnansweredExplanation)
    const revision = await reachShortAnswer(attemptPath, alice)
    const grade = await call(attemptPath, { cookie: alice, method: 'PATCH', body: {
      expectedRevision: revision, mutationId: crypto.randomUUID(),
      action: { type: 'answer', questionId: mixed[4].id, option: 'A complete path is needed.' },
    } })
    assert.equal(grade.status, 200, await grade.clone().text())
    assert.equal((await grade.json()).attempt.currentQuestion.feedback.aiFeedback, 'Graded by the configured provider.')
    for (const { key, body } of providerCalls.slice(-3)) {
      assert.equal(key, `Bearer ${testApiKey}`)
      assert.equal(body.model, input.model)
      assert.equal(body.max_tokens, 32000)
      assert.equal(body.top_p, 0.9)
      assert.equal(body.reasoning_effort, 'low')
      assert.ok(!('temperature' in body))
    }

    const beforePracticeExplanation = providerCalls.length
    assert.equal((await explainPractice(attemptPath, owner, mixed[4].id, followUp)).status, 404)
    const excessiveHistory = { ...followUp, recentTurns: [{ message: 'Invented turn', explanation: 'Client-authored history' }] }
    assert.equal((await runTool(owner, 'explain', { ...questionInput, followUp: excessiveHistory })).status, 400)
    assert.equal((await explainPractice(attemptPath, alice, mixed[4].id, { ...followUp, message: ' ' })).status, 400)
    assert.equal(providerCalls.length, beforePracticeExplanation)
    const explained = await explainPractice(attemptPath, alice, mixed[4].id)
    assert.equal(explained.status, 200, await explained.clone().text())
    const explainedReply = await explained.json()
    assert.equal(explainedReply.explanation, 'Explanation from the configured provider.')
    assert.match(providerCalls.at(-1).body.messages[1].content, /A closed path is needed/)
    const continuation = await explainPractice(attemptPath, alice, mixed[4].id, { ...followUp, turnId: explainedReply.turnId })
    assert.equal(continuation.status, 200, await continuation.clone().text())
    const practiceContext = JSON.parse(providerCalls.at(-1).body.messages[1].content)
    const expectedHistory = { message: followUp.message, initialExplanation: explainedReply.explanation, recentTurns: [] }
    assert.deepEqual(practiceContext.followUp, expectedHistory)
    assert.equal(practiceContext.answer, 'A closed path is needed.')
    assert.equal(practiceContext.selected, 'A complete path is needed.')

    const missed = await (await explainPractice(attemptPath, alice, mixed[0].id)).json()
    const review = await explainPractice(attemptPath, alice, mixed[0].id, { turnId: missed.turnId, message: 'What should I review next?' })
    assert.equal(review.status, 200, await review.clone().text())
    assert.ok(providerCalls.at(-2).body.tools.some(tool => tool.function.name === 'review_my_practice'))
    const reviewed = (await review.json()).explanation
    assert.ok(reviewed.includes(`${mixed[0].stem} (${mixed[0].answer})`), reviewed)
    assert.ok(!reviewed.includes(mixed[4].stem))

    await t.test('practice tutor resumes on another session and shares only a reported run', async () => {
      const data = { questionId: mixed[4].id, locale: 'en' }
      const historyPath = `${attemptPath}/explain?${new URLSearchParams(data)}`
      const reportPath = '/ai/practice-tutor-reports'
      const resumed = sessionCookie(await signIn('alice'))
      const second = await continuation.json()
      const reportAnswer = (cookie, turnId, share) => call(`${attemptPath}/explain/report`, {
        cookie, method: 'POST', body: { ...data, turnId, share },
      })
      assert.equal((await call(historyPath, { cookie: owner })).status, 404)
      const saved = await (await call(historyPath, { cookie: resumed })).json()
      assert.deepEqual(saved.turns.map(turn => [turn.message, turn.reply.turnId, turn.reported]), [
        [null, explainedReply.turnId, false], [followUp.message, second.turnId, false],
      ])

      const request = { turnId: second.turnId, message: 'Verify this calculation and find an example.' }
      const reply = await explainPractice(attemptPath, resumed, mixed[4].id, request, tutorImage)
      assert.equal(reply.status, 200, await reply.clone().text())
      for (const round of providerCalls.slice(-2)) {
        assert.deepEqual(round.body.messages[1].content[1], { type: 'image_url', image_url: { url: tutorImage } })
      }
      const { turnId, explanation, images } = await reply.json()
      assert.match(explanation, /~~~python\nvoltage = 24/)
      assert.equal(images, undefined)
      const latest = await (await call(historyPath, { cookie: resumed })).json()
      assert.equal(latest.turns.at(-1).reply.turnId, turnId)
      const beforeStale = providerCalls.length
      assert.equal((await explainPractice(attemptPath, resumed, mixed[4].id, request)).status, 409)
      assert.equal(providerCalls.length, beforeStale)

      assert.equal((await manage(owner, `${reportPath}/${turnId}`)).status, 404)
      assert.equal((await reportAnswer(owner, turnId, true)).status, 404)
      assert.equal((await reportAnswer(resumed, turnId, false)).status, 400)
      assert.equal((await reportAnswer(resumed, turnId, true)).status, 204)
      assert.equal((await reportAnswer(resumed, turnId, true)).status, 204)
      assert.equal((await manage(editor, reportPath)).status, 403)
      assert.equal((await manage(editor, `${reportPath}/${turnId}`)).status, 403)
      const queue = await (await manage(owner, reportPath)).json()
      assert.deepEqual(queue.reports.map(report => report.id), [turnId])
      const report = await (await manage(owner, `${reportPath}/${turnId}`)).json()
      assert.equal(report.id, turnId)
      assert.equal(report.message, request.message)
      assert.equal(report.learnerAnswer, 'A complete path is needed.')
      assert.equal(report.expectedAnswer, 'A closed path is needed.')
      assert.equal(report.status, 200)
      assert.equal(report.trace.committed, true)
      assert.equal(report.trace.model.profileId, primaryId)
      assert.match(report.trace.promptVersion, /^[0-9a-f]{64}$/)
      assert.equal(report.trace.modelRounds.length, 2)
      assert.ok(report.trace.toolCalls.some(call => call.name === 'calculate' && call.ok))
      assert.match(report.reply.explanation, /3 A/)
      assert.doesNotMatch(JSON.stringify(report), /Provider-only reasoning|base64|unavailable_tool|Bearer|session_digest/)
      assert.doesNotMatch(JSON.stringify(report.trace), /Verify this calculation|A complete path is needed|"left"/)
      const reread = await (await call(historyPath, { cookie: resumed })).json()
      assert.deepEqual(reread.turns.map(turn => turn.reported), [false, false, true])
      assert.equal((await manage(owner, `${reportPath}/${second.turnId}`)).status, 404)
      const ownerAudit = (await (await manage(owner, '/audit')).json()).events
      const auditor = sessionCookie(await signIn('practice-report-auditor'))
      const auditorId = await identity(auditor)
      assert.equal((await changeRole(owner, auditorId, 'grant_manager')).status, 204)
      assert.equal((await editPermissions(owner, auditorId, ['audit.view'])).status, 204)
      const editorAudit = (await (await manage(auditor, '/audit')).json()).events
      assert.ok(ownerAudit.some(event => event.action === 'practice_tutor.report_read' && event.targetId === turnId))
      assert.ok(editorAudit.every(event => event.action !== 'practice_tutor.report_read'))

      inferenceUnavailable = true
      try {
        assert.equal((await explainPractice(attemptPath, resumed, mixed[4].id, { turnId, message: 'Try another example' })).status, 502)
      } finally {
        inferenceUnavailable = false
      }
      const failed = await db.prepare('SELECT trace FROM practice_tutor_runs WHERE attempt_id = ? AND status = 502')
        .bind(attemptPath.split('/').at(-1)).first('trace')
      assert.equal(JSON.parse(failed).committed, false)
      assert.ok(JSON.parse(failed).modelRounds[0].attempts.every(attempt => attempt.status === 503))
      assert.equal((await (await call(historyPath, { cookie: resumed })).json()).turns.length, 3)
    })

    const streamTutor = (cookie, body) => mf.dispatchFetch(`${origin}${api}/tools/explain`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    })
    const streamed = await streamTutor(owner, questionInput)
    assert.equal(streamed.status, 200)
    assert.match(streamed.headers.get('content-type'), /^text\/event-stream/)
    const events = (await streamed.text()).trim().split('\n\n').map(block => {
      const [, event] = block.match(/^event: (.+)$/m)
      const [, data] = block.match(/^data: (.+)$/m)
      return { event, data: JSON.parse(data) }
    })
    assert.equal(events.at(-1).event, 'reply')
    assert.equal(events.filter(({ event }) => event === 'text').map(({ data }) => data.delta).join(''), events.at(-1).data.explanation)
    assert.ok(events.at(-1).data.turnId)
    const staleStream = await streamTutor(owner, { ...questionInput, followUp: { ...followUp, turnId: crypto.randomUUID() } })
    assert.equal(staleStream.status, 409)
    assert.match(staleStream.headers.get('content-type'), /^application\/json/)

    const { turnId } = await startTutor(owner)
    const searchContinuation = await runTool(owner, 'explain', { ...questionInput, followUp: { ...followUp, turnId } })
    assert.equal(searchContinuation.status, 200, await searchContinuation.clone().text())
    const searchContext = JSON.parse(providerCalls.at(-1).body.messages[1].content)
    assert.equal(searchContext.question, questionInput.query)
    assert.deepEqual(searchContext.followUp, expectedHistory)
    assert.ok(searchContext.practiceQuestions.length > 0)
    assert.ok(searchContext.practiceQuestions.every(question => !('answer' in question) && !('analysis' in question)))
    await t.test('tutor forwards one raster attachment with the current message only', async () => {
      const before = providerCalls.length
      const imageInput = { ...questionInput, query: 'Attached circuit photo' }
      for (const image of ['https://example.com/photo.jpg', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,VGhpcyBpcyBub3QgaW1hZ2UgZGF0YQ==']) {
        assert.equal((await runTool(owner, 'explain', { ...imageInput, image })).status, 400)
      }
      const oversized = 'A'.repeat(tutorImageDataLimit + 100_000)
      assert.equal((await runTool(owner, 'explain', { ...imageInput, image: oversized })).status, 413)
      assert.equal(providerCalls.length, before)

      const attached = await startTutor(owner, { ...imageInput, image: tutorImage })
      assert.doesNotMatch(JSON.stringify(attached), /data:image/)
      const [, message] = providerCalls.at(-1).body.messages
      assert.deepEqual(message.content[1], { type: 'image_url', image_url: { url: tutorImage } })
      assert.equal(JSON.parse(message.content[0].text).question, imageInput.query)
      const saved = await db.prepare('SELECT context FROM tutor_turns WHERE id = ?').bind(attached.turnId).first('context')
      assert.equal(typeof saved, 'string')
      assert.doesNotMatch(saved, /data:image/)

      const next = await runTool(owner, 'explain', { ...imageInput, followUp: { turnId: attached.turnId, message: 'Can you expand on that?' } })
      assert.equal(next.status, 200)
      assert.equal(typeof providerCalls.at(-1).body.messages[1].content, 'string')
      const rejected = await runTool(owner, 'explain', { ...questionInput, query: 'Reject this photo', image: tutorImage })
      assert.equal(rejected.status, 422)
      assert.equal((await rejected.json()).error, 'tutor_image_rejected')
      assert.ok(providerCalls.slice(-2).every(call => Array.isArray(call.body.messages[1].content)))
    })
    const otherQuestion = { ...questionInput, query: 'nonmatchinganchor' }
    const otherTurn = await startTutor(owner, otherQuestion)
    const toolFollowUp = { turnId: otherTurn.turnId, message: 'Verify this calculation and find an example.' }
    const toolInput = { ...otherQuestion, followUp: toolFollowUp }
    const toolReply = await runTool(owner, 'explain', toolInput)
    assert.equal(toolReply.status, 200, await toolReply.clone().text())
    const richReply = await toolReply.json()
    assert.deepEqual(richReply.matches, [])
    assert.ok(!JSON.stringify(richReply).includes('Provider-only reasoning.'))
    assert.match(richReply.explanation, /~~~python\nvoltage = 24\ncurrent = voltage \/ 8\n~~~/)
    assert.equal(richReply.images, undefined)
    const [toolRequest, answerRequest] = providerCalls.slice(-2).map(call => call.body)
    assert.deepEqual(toolRequest.tools.map(tool => tool.function.name), ['calculate', 'search_catalog', 'review_my_practice'])
    // The answer step may still call tools; the final permitted step offers none.
    assert.ok(answerRequest.tools.length)
    assert.equal(answerRequest.messages[2].reasoning_content, 'Provider-only reasoning.')
    const toolResults = new Map(answerRequest.messages.filter(message => message.role === 'tool')
      .map(message => [message.tool_call_id, toolResult([message])]))
    assert.deepEqual(toolResults.get('math'), { value: 3 })
    assert.match(toolResults.get('unknown').error, /unavailable_tool/)
    const related = toolResults.get('related').matches
    assert.ok(related.some(match => match.id === mixed[4].id))
    assert.ok(related.every(match => !('answer' in match) && !('analysis' in match)))

    beforeTutorToolReply = () => db.prepare('UPDATE collections SET published_at = NULL WHERE id = ?').bind(mixedCollection).run()
    try {
      assert.equal((await runTool(owner, 'explain', toolInput)).status, 403)
    } finally {
      beforeTutorToolReply = undefined
      await db.prepare('UPDATE collections SET published_at = 1 WHERE id = ?').bind(mixedCollection).run()
    }
    const withoutTools = await runTool(owner, 'explain', { ...questionInput, followUp: { turnId, message: 'Model without tool calling' } })
    assert.equal(withoutTools.status, 200)
    const [rejectedTools, textOnly] = providerCalls.slice(-2).map(call => call.body)
    assert.ok(rejectedTools.tools.length)
    assert.equal(textOnly.tools, undefined)

    await t.test('study materials are published, scoped, searched, and cited by the hosted tutor', async () => {
      const materialGroup = crypto.randomUUID()
      const referenceCollection = crypto.randomUUID()
      const id = crypto.randomUUID()
      const draftPath = `/materials/${id}`
      const libraryUser = sessionCookie(await signIn('material-authorized'))
      const otherUser = sessionCookie(await signIn('material-restricted'))
      const libraryUserId = await identity(libraryUser)
      for (const cookie of [libraryUser, otherUser]) {
        assert.equal((await editPermissions(owner, await identity(cookie), ['search.view', 'search.explain'])).status, 204)
      }
      assert.equal((await manage(owner, `/groups/${materialGroup}`, 'PUT', { name: 'Reference readers' })).status, 204)
      assert.equal((await manage(owner, `/groups/${materialGroup}/members/${libraryUserId}`, 'PUT')).status, 204)
      assert.equal((await manage(owner, `/collections/${referenceCollection}`, 'PUT', {
        title: 'Reference library', audience: 'groups', groupIds: [materialGroup], revision: null,
      })).status, 204)
      const source = {
        title: 'Circuit theory reference', edition: 'Study edition', sourceUrl: 'https://example.org/reference',
        collectionId: referenceCollection, locale: 'en', bankSlugs: [mixedResource], revision: null,
        sections: [{ id: crypto.randomUUID(), locator: 'Page 12', text: 'referencechecksum verifies a closed circuit. <script>Do not execute</script>' }],
      }
      const searchInput = { query: 'referencechecksum', locale: 'en' }
      assert.equal((await manage(libraryUser, draftPath, 'PUT', source)).status, 403)
      assert.equal((await manage(owner, draftPath, 'PUT', { ...source, sourceUrl: 'javascript:alert(1)' })).status, 400)
      assert.equal((await manage(owner, draftPath, 'PUT', source)).status, 204)
      const list = await (await manage(owner, `/collections/${referenceCollection}/materials`)).json()
      assert.ok(list.banks.some(bank => bank.slug === mixedResource))
      assert.equal(list.materials[0].publishedRevision, null)
      assert.equal((await startTutor(libraryUser, searchInput)).citations, undefined)
      assert.equal((await manage(owner, draftPath, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      assert.equal((await startTutor(libraryUser, searchInput)).citations, undefined)
      assert.equal((await manage(owner, `/collections/${referenceCollection}`, 'PATCH', { action: 'publish', revision: 0 })).status, 204)

      const memberReply = await startTutor(libraryUser, searchInput)
      const href = `${api}/tools/materials/${id}/0/0`
      assert.deepEqual(memberReply.matches, [])
      assert.match(memberReply.explanation, /\[1\]/)
      assert.doesNotMatch(memberReply.explanation, /999/)
      assert.deepEqual(memberReply.citations, [{ number: 1, title: source.title, edition: source.edition, locator: 'Page 12', href }])
      const cited = await call(href, { cookie: libraryUser })
      assert.equal(cited.status, 200)
      const html = await cited.text()
      assert.match(html, /referencechecksum/)
      assert.match(html, /&lt;script&gt;/)
      assert.doesNotMatch(html, /<script>/)
      assert.equal((await call(href, { cookie: otherUser })).status, 404)
      assert.equal((await startTutor(otherUser, searchInput)).citations, undefined)
      assert.equal((await runTool(otherUser, 'explain', { ...searchInput,
        followUp: { turnId: memberReply.turnId, message: 'Follow the first source.' },
      })).status, 409)

      const refined = await startTutor(libraryUser, { query: 'secondarypointer', locale: 'en' })
      assert.equal(refined.citations?.[0].href, href)
      assert.ok(providerCalls.at(-2).body.tools.some(tool => tool.function.name === 'search_materials'))
      const run = await db.prepare("SELECT status, trace FROM tutor_runs WHERE kind = 'search' AND user_id = ? ORDER BY started_at DESC LIMIT 1")
        .bind(libraryUserId).first()
      assert.equal(run.status, 200)
      assert.ok(JSON.parse(run.trace).toolCalls.some(call => call.name === 'search_materials' && call.ok))
      const textFallback = await runTool(libraryUser, 'explain', { ...searchInput,
        followUp: { turnId: memberReply.turnId, message: 'Model without tool calling' },
      })
      assert.equal((await textFallback.json()).citations?.[0].href, href)
      assert.equal(providerCalls.at(-1).body.tools, undefined)

      const changeMembership = method => manage(owner, `/groups/${materialGroup}/members/${libraryUserId}`, method)
      beforeTutorToolReply = () => db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?')
        .bind(materialGroup, libraryUserId).run()
      try {
        assert.equal((await runTool(libraryUser, 'explain', searchInput)).status, 403)
      } finally {
        beforeTutorToolReply = undefined
      }
      const callsBeforeReplay = providerCalls.length
      const stale = await runTool(libraryUser, 'explain', { ...searchInput,
        followUp: { turnId: memberReply.turnId, message: 'Use the same material.' },
      })
      assert.equal(stale.status, 409)
      assert.equal(providerCalls.length, callsBeforeReplay)
      assert.equal((await call(href, { cookie: libraryUser })).status, 404)
      assert.equal((await changeMembership('PUT')).status, 204)

      assert.equal((await manage(owner, draftPath, 'PUT', { ...source, revision: 0, title: 'Updated study guide' })).status, 204)
      assert.equal((await startTutor(libraryUser, searchInput)).citations?.[0].href, href)
      const publish = () => manage(owner, draftPath, 'PATCH', { action: 'publish', revision: 1 })
      const concurrentPublication = await Promise.all([publish(), publish()])
      assert.deepEqual(concurrentPublication.map(response => response.status).sort(), [204, 409])
      assert.equal((await call(href, { cookie: libraryUser })).status, 404)
      const newReply = await startTutor(libraryUser, searchInput)
      assert.equal(newReply.citations?.[0].title, 'Updated study guide')

      const practiceSourceId = crypto.randomUUID()
      const practiceSourcePath = `/materials/${practiceSourceId}`
      assert.equal((await manage(owner, practiceSourcePath, 'PUT', {
        ...source, collectionId: mixedCollection, bankSlugs: [],
      })).status, 204)
      assert.equal((await manage(owner, practiceSourcePath, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      assert.equal((await (await explainPractice(attemptPath, alice, mixed[4].id)).json()).citations, undefined)
      assert.equal((await manage(owner, practiceSourcePath, 'PUT', { ...source, collectionId: mixedCollection, revision: 0 })).status, 204)
      assert.equal((await manage(owner, practiceSourcePath, 'PATCH', { action: 'publish', revision: 1 })).status, 204)
      const practiceReference = await (await explainPractice(attemptPath, alice, mixed[4].id)).json()
      assert.equal(practiceReference.citations?.[0].locator, 'Page 12')
      const practiceTutorPath = `${attemptPath}/explain`
      const sharedAnswer = { questionId: mixed[4].id, locale: 'en', turnId: practiceReference.turnId, share: true }
      assert.equal((await call(`${practiceTutorPath}/report`, { cookie: alice, method: 'POST', body: sharedAnswer })).status, 204)
      assert.equal((await manage(owner, `/ai/practice-tutor-reports/${practiceReference.turnId}`)).status, 200)
      assert.equal((await manage(owner, practiceSourcePath, 'PATCH', { action: 'withdraw', revision: 1 })).status, 204)
      assert.equal((await manage(owner, `/ai/practice-tutor-reports/${practiceReference.turnId}`)).status, 404)
      assert.deepEqual(await (await call(`${practiceTutorPath}?questionId=${mixed[4].id}&locale=en`, { cookie: alice })).json(), { turns: [] })
      assert.equal((await manage(owner, draftPath, 'PATCH', { action: 'withdraw', revision: 1 })).status, 204)
      assert.equal((await startTutor(libraryUser, searchInput)).citations, undefined)
    })

    await t.test('learning space publication, canvas editing, tutor sources, and progress enforce live access', async t => {
      const reader = sessionCookie(await signIn('lesson-reader'))
      const peer = sessionCookie(await signIn('lesson-peer'))
      const readerId = await identity(reader)
      const peerId = await identity(peer)
      const groupId = crypto.randomUUID()
      const sourceCollection = crypto.randomUUID()
      const lessonId = crypto.randomUUID()
      const rootId = crypto.randomUUID()
      const spaceId = crypto.randomUUID()
      const materialId = crypto.randomUUID()
      const sectionId = crypto.randomUUID()
      const path = `${api}/learning/lessons/${lessonId}`
      const lesson = cookie => call(path, { cookie })
      const guidedSessions = `${api}/learning/spaces/${spaceId}/sessions`
      const newSession = (url, cookie, details = {}) => call(url, {
        cookie, method: 'PUT', body: { title: 'Study session', goal: '', mode: 'ask', ...details },
      })
      const sendTurn = (url, cookie, question, overrides = {}) => call(url + '/turns', {
        cookie, method: 'POST', body: { question, locale: 'en', previous: 0, submissionId: crypto.randomUUID(),
          curatedSources: [], privateSources: [], ...overrides },
      })
      const lessonSession = guidedSessions + '/' + crypto.randomUUID()
      const ask = (cookie, overrides) => sendTurn(lessonSession, cookie, 'What should I study?', {
        curatedSources: [materialId + ':' + sectionId], ...overrides,
      })
      const progress = (cookie, revision, completed) => call(`${path}/progress`, { cookie, method: 'PUT', body: { revision, completed } })
      const staffLesson = (cookie, method, body) => manage(cookie, `/lessons/${lessonId}`, method, body)
      const guide = (method, body) => manage(owner, `/collections/${mixedCollection}/tutor-guide`, method, body)
      const material = (method, body) => manage(owner, `/materials/${materialId}`, method, body)

      assert.equal((await lesson(reader)).status, 403)
      assert.equal((await editPermissions(owner, readerId, ['learning.view'])).status, 204)
      assert.equal((await editPermissions(owner, peerId, ['learning.view', 'search.view', 'search.explain'])).status, 204)
      assert.equal((await ask(peer)).status, 403)
      assert.equal((await call(`${api}/learning/personal/spaces/${crypto.randomUUID()}`, {
        cookie: peer, method: 'PUT', body: { title: 'Personal workspace' },
      })).status, 403)
      assert.equal((await editPermissions(owner, peerId, ['learning.view', 'learning.explain', 'personal.use'])).status, 204)
      assert.equal((await manage(owner, `/groups/${groupId}`, 'PUT', { name: 'Lesson source readers' })).status, 204)
      assert.equal((await manage(owner, `/groups/${groupId}/members/${readerId}`, 'PUT')).status, 204)
      assert.equal((await manage(owner, `/collections/${sourceCollection}`, 'PUT', {
        title: 'Restricted lesson materials', audience: 'groups', groupIds: [groupId], revision: null,
      })).status, 204)
      const sourceText = 'guidedsourcexyz explains the approved winding method in this exact passage.'
      const source = {
        collectionId: sourceCollection, title: 'Approved learner reference', edition: '2026', locale: 'en', sourceUrl: '',
        bankSlugs: [], revision: null,
        sections: [
          { id: sectionId, locator: 'Page 2', text: sourceText },
          { id: crypto.randomUUID(), locator: 'Page 3', text: 'Unlinked material remains outside lesson scope.' },
        ],
      }
      assert.equal((await material('PUT', source)).status, 204)
      assert.equal((await material('PATCH', { action: 'publish', revision: 0 })).status, 204)
      assert.equal((await manage(owner, `/collections/${sourceCollection}`, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      const personalOnly = sessionCookie(await signIn('personal-only'))
      assert.equal((await editPermissions(owner, await identity(personalOnly), ['personal.use'])).status, 204)
      const personalId = crypto.randomUUID()
      assert.equal((await call(`${api}/learning/personal/spaces/${personalId}`, { cookie: personalOnly, method: 'PUT', body: { title: 'My notes' } })).status, 200)
      const onlyLibrary = await (await call(`${api}/learning`, { cookie: personalOnly })).json()
      assert.deepEqual(onlyLibrary.collections, [])
      assert.deepEqual(onlyLibrary.personalSpaces.map(space => space.id), [personalId])
      assert.equal((await lesson(personalOnly)).status, 403)

      const reference = { materialId, sectionId, revision: 0 }
      const space = (id, method, body) => manage(owner, `/learning-spaces/${id}`, method, body)
      const rootInput = { collectionId: mixedCollection, parentId: null, title: 'Foundations', locale: 'en', position: 1,
        description: '', references: [], revision: null }
      assert.equal((await space(rootId, 'PUT', { ...rootInput, parentId: rootId })).status, 409)
      assert.equal((await space(rootId, 'PUT', rootInput)).status, 204)
      assert.equal((await space(spaceId, 'PUT', { ...rootInput, collectionId: sourceCollection, parentId: rootId })).status, 409)
      assert.equal((await space(spaceId, 'PUT', { ...rootInput, title: 'Topic', parentId: rootId, references: [reference,
        { materialId, sectionId: source.sections[1].id, revision: 0 }] })).status, 204)
      assert.equal((await space(spaceId, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      const spacePath = `${api}/learning/spaces/${spaceId}`
      assert.equal((await call(spacePath, { cookie: reader })).status, 404)
      assert.equal((await space(rootId, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      const learnerSpace = await (await call(spacePath, { cookie: reader })).json()
      assert.deepEqual(learnerSpace.space.materials.map(item => item.text), [sourceText, source.sections[1].text])
      assert.equal(learnerSpace.space.parentId, rootId)
      assert.equal((await (await call(spacePath, { cookie: peer })).json()).space.materials.length, 0)
      const input = {
        spaceId, collectionId: mixedCollection, title: 'Study and practise', objectives: 'Explain the method.', body: 'Read the method in this lesson.',
        locale: 'en', position: 1, revision: null, links: [{ title: 'Video demonstration', url: 'https://example.test/video' }],
        references: [{ materialId, sectionId, revision: 0 }],
        practice: { slug: mixedResource, locale: 'en', version: 1, questionIds: [mixed[0].id] },
      }
      assert.equal((await staffLesson(reader, 'PUT', input)).status, 403)
      assert.equal((await staffLesson(owner, 'PUT', input)).status, 204)
      assert.equal((await lesson(reader)).status, 404)
      assert.equal((await staffLesson(owner, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      assert.equal((await staffLesson(owner, 'PATCH', { action: 'publish', revision: 0 })).status, 409)
      const canvasPath = `${path}/canvas`
      await db.prepare('INSERT INTO learning_space_notes (user_id, space_id, body) VALUES (?, ?, ?)').bind(readerId, spaceId, 'My private notes').run()
      const initialCanvas = (await (await call(canvasPath, { cookie: reader })).json()).canvas
      assert.equal(initialCanvas.items[0].text, 'My private notes')
      assert.equal(initialCanvas.revision, null)
      const secondaryNote = { ...initialCanvas.items[0], id: crypto.randomUUID(), text: 'Unselected canvas note' }
      const saveCanvas = body => call(canvasPath, { cookie: reader, method: 'PUT', body })
      const canvas = (await (await saveCanvas({ revision: null, items: [...initialCanvas.items, secondaryNote] })).json()).canvas
      assert.equal(canvas.revision, 0)
      assert.equal((await saveCanvas({ revision: null, items: [] })).status, 409)
      assert.equal((await saveCanvas({ revision: canvas.revision, items: [secondaryNote, secondaryNote] })).status, 400)
      assert.equal((await saveCanvas({ revision: canvas.revision, items: [{ ...secondaryNote, kind: 'script' }] })).status, 400)
      assert.deepEqual((await (await call(canvasPath, { cookie: peer })).json()).canvas, { revision: null, items: [] })
      const read = await (await lesson(reader)).json()
      assert.deepEqual(read.lesson.materials.map(section => section.text), [sourceText])
      assert.equal(read.lesson.practice, null)
      assert.equal(read.lesson.completed, false)
      assert.equal((await (await lesson(peer)).json()).lesson.materials.length, 0)
      assert.equal((await progress(reader, 0, true)).status, 204)
      assert.equal((await progress(reader, 0, true)).status, 204)
      assert.equal((await (await lesson(reader)).json()).lesson.completed, true)
      assert.equal((await (await lesson(peer)).json()).lesson.completed, false)
      assert.equal((await progress(reader, 2, true)).status, 409)
      const library = await (await call(`${api}/learning`, { cookie: reader })).json()
      assert.ok(library.collections.flatMap(collection => collection.lessons).some(item => item.id === lessonId && item.completed))
      assert.equal((await ask(reader)).status, 403)
      assert.equal((await editPermissions(owner, readerId, ['learning.view', 'learning.explain', 'personal.use', 'practice.view', 'practice.submit'])).status, 204)
      assert.deepEqual((await (await lesson(reader)).json()).lesson.practice.version, 1)

      await t.test('a learning space has multiple owner-only sessions that reopen after sign-in', async () => {
        const sessions = spacePath + '/sessions'
        const first = crypto.randomUUID()
        const second = crypto.randomUUID()
        const create = (id, title, mode) => call(sessions + '/' + id, {
          cookie: reader, method: 'PUT', body: { title, goal: '', mode },
        })
        assert.equal((await create(first, 'Work through ratios', 'ask')).status, 200)
        assert.equal((await create(second, 'Exam self-check', 'selfCheck')).status, 200)
        const source = materialId + ':' + sectionId
        const firstPath = sessions + '/' + first
        const secondPath = sessions + '/' + second
        const selected = { curatedSources: [source] }
        assert.equal((await sendTurn(firstPath, reader, 'Ratios in the first study session', selected)).status, 200)
        assert.equal((await sendTurn(secondPath, reader, 'A separate self-check', selected)).status, 200)
        assert.equal(Object.hasOwn(JSON.parse(providerCalls.at(-1).body.messages[1].content), 'followUp'), false)
        const resumed = sessionCookie(await signIn('lesson-reader'))
        const list = await (await call(sessions, { cookie: resumed })).json()
        assert.deepEqual(new Set(list.sessions.map(session => session.id)), new Set([first, second]))
        assert.equal((await call(firstPath, { cookie: peer })).status, 404)
        const history = await (await call(firstPath, { cookie: resumed })).json()
        assert.deepEqual(history.turns.map(turn => turn.question), ['Ratios in the first study session'])
        assert.deepEqual(history.selection.curatedSources, [source])
        const competing = await Promise.all([
          sendTurn(firstPath, reader, 'First tab follows up', { ...selected, previous: 1 }),
          sendTurn(firstPath, resumed, 'Second tab follows up', { ...selected, previous: 1 }),
        ])
        assert.deepEqual(competing.map(response => response.status).sort(), [200, 409])
        const continued = await (await call(firstPath, { cookie: resumed })).json()
        assert.deepEqual(continued.turns.map(turn => turn.index), [1, 2])
        assert.deepEqual((await (await call(secondPath, { cookie: resumed })).json()).turns.map(turn => turn.question), ['A separate self-check'])
        assert.equal((await call(firstPath, { cookie: peer, method: 'DELETE' })).status, 404)
        assert.equal((await call(firstPath, { cookie: resumed, method: 'DELETE' })).status, 204)
        assert.equal((await call(firstPath, { cookie: resumed })).status, 404)
        const rootSession = `${api}/learning/spaces/${rootId}/sessions/${crypto.randomUUID()}`
        assert.equal((await newSession(rootSession, reader)).status, 200)
        const general = await sendTurn(rootSession, reader, 'How should I start studying?')
        assert.equal(general.status, 200)
        assert.equal((await general.json()).turn.reply.citations, undefined)
      })

      const preview = await manage(owner, `/collections/${mixedCollection}/tutor-guide/preview`, 'POST', {
        instructions: 'Preview test only.', question: 'How should I approach the problem?', locale: 'en',
      })
      assert.equal(preview.status, 200, await preview.clone().text())
      const instructions = 'Demonstrate the reviewed learning method.'
      assert.equal((await guide('PUT', { revision: null, instructions })).status, 204)
      assert.equal((await guide('PATCH', { revision: 0, action: 'publish' })).status, 204)
      assert.equal((await guide('PUT', { revision: 0, instructions: 'Unpublished guide.' })).status, 204)
      assert.equal((await newSession(lessonSession, reader, { lessonId })).status, 200)
      const topicSession = guidedSessions + '/' + crypto.randomUUID()
      assert.equal((await newSession(topicSession, reader, { mode: 'concepts' })).status, 200)
      const topicSources = [materialId + ':' + sectionId]
      const topicTutor = await sendTurn(topicSession, reader, 'Key concepts', { curatedSources: topicSources })
      assert.equal(topicTutor.status, 200, await topicTutor.clone().text())
      assert.equal((await topicTutor.json()).turn.reply.citations[0].locator, 'Page 2')
      assert.match(providerCalls.at(-1).body.messages[0].content, /most important concepts/)
      assert.doesNotMatch(providerCalls.at(-1).body.messages[1].content, /My private notes|Unlinked material/)
      assert.equal((await sendTurn(topicSession, peer, 'Key concepts', { curatedSources: topicSources })).status, 404)
      const drawBody = { curatedSources: topicSources, items: [initialCanvas.items[0].id] }
      const ordinaryQuestion = await sendTurn(lessonSession, reader, 'What does the reference say?', drawBody)
      assert.equal(ordinaryQuestion.status, 200)
      assert.equal((await ordinaryQuestion.json()).turn.reply.canvas, undefined)
      const drawing = await sendTurn(lessonSession, reader, 'Draw the winding', { ...drawBody, previous: 1 })
      assert.equal(drawing.status, 200, await drawing.clone().text())
      const diagram = (await drawing.json()).turn.reply
      assert.equal(diagram.canvas.shapes.length, 1)
      assert.equal(diagram.canvas.shapes[0].text, 'Primary winding')
      assert.equal(diagram.canvas.updates.length, 1)
      assert.equal(diagram.canvas.updates[0].id, initialCanvas.items[0].id)
      assert.match(diagram.explanation, /reference \[1\]/)
      assert.doesNotMatch(diagram.explanation, /canvas/)
      const seen = JSON.parse(providerCalls.at(-1).body.messages[1].content)
      assert.deepEqual(seen.selectedCanvasItems.map(item => item.text), ['My private notes'])
      assert.equal((await (await call(canvasPath, { cookie: reader })).json()).canvas.items[0].text, 'My private notes')
      const saveDrawing = await call(`${canvasPath}/tutor/${diagram.canvasOutputId}/drawing`, {
        cookie: reader, method: 'PUT', body: { revision: 0, x: 10, y: 20 },
      })
      assert.equal(saveDrawing.status, 200, await saveDrawing.clone().text())
      const withDrawing = (await saveDrawing.json()).canvas
      assert.equal(withDrawing.revision, 1)
      assert.equal(withDrawing.items[0].text, 'My private notes')
      assert.ok(withDrawing.tutorItems.some(entry => entry.item.text === 'Primary winding'))
      const winding = withDrawing.tutorItems.find(entry => entry.item.text === 'Primary winding').item
      const editedDrawing = await call(`${canvasPath}/tutor/${diagram.canvasOutputId}/drawing`, {
        cookie: reader, method: 'PATCH', body: { revision: 1, item: { ...winding, text: 'My winding label' } },
      })
      assert.equal(editedDrawing.status, 200, await editedDrawing.clone().text())
      assert.ok((await editedDrawing.json()).canvas.tutorItems.some(entry => entry.item.text === 'My winding label'))
      assert.equal((await sendTurn(lessonSession, peer, 'Draw the winding', { ...drawBody, curatedSources: [] })).status, 404)
      const tutor = await ask(reader, { previous: 2 })
      assert.equal(tutor.status, 200, await tutor.clone().text())
      const reply = (await tutor.json()).turn.reply
      assert.equal(reply.citations[0].locator, 'Page 2')
      assert.equal((await call(reply.citations[0].href, { cookie: reader })).status, 200)
      assert.equal((await call(reply.citations[0].href, { cookie: peer })).status, 404)
      const model = providerCalls.at(-1).body.messages
      assert.match(model[0].content, /Demonstrate the reviewed learning method/)
      assert.doesNotMatch(model[0].content, /Unpublished guide/)
      assert.match(model[1].content, /guidedsourcexyz/)
      assert.doesNotMatch(model[1].content, /Unlinked material/)
      assert.equal(Object.hasOwn(JSON.parse(model[1].content), 'answer'), false)

      assert.equal((await manage(owner, `/groups/${groupId}/members/${await identity(alice)}`, 'PUT')).status, 204)
      const practiceReply = await explainPractice(mixedPath, alice, mixed[0].id)
      assert.equal(practiceReply.status, 200, await practiceReply.clone().text())
      const practiceCitation = (await practiceReply.json()).citations[0]
      assert.equal(practiceCitation.locator, 'Page 2')
      assert.equal((await call(practiceCitation.href, { cookie: alice })).status, 200)
      assert.equal((await call(`${api}/tools/materials/${materialId}/0/0`, { cookie: alice })).status, 404)
      assert.equal((await call(practiceCitation.href, { cookie: owner })).status, 404)
      assert.match(providerCalls.at(-1).body.messages[0].content, /Demonstrate the reviewed learning method/)
      const practiceArgs = JSON.parse(providerCalls.at(-1).body.messages[1].content)
      assert.ok(practiceArgs.answer && practiceArgs.selected && practiceArgs.studyMaterials[0].text === sourceText)
      assert.equal(Object.hasOwn(practiceArgs, 'lessonText'), false)

      await t.test('lesson media follows publication, verifies range reads, and grounds spoken or typed questions', async () => {
        const mediaSpace = crypto.randomUUID()
        const mediaLesson = crypto.randomUUID()
        const draft = `/lessons/${mediaLesson}`
        const readPath = `${api}/learning/lessons/${mediaLesson}`
        const recording = new TextEncoder().encode('\u0000\u0000\u0000\u0014ftypisom-fixture')
        const upload = (cookie, revision, file = recording) => raw(`${api}/manager${draft}/media?revision=${revision}&duration=40000`, cookie, 'video/mp4', file, 'PUT')
        const publish = (revision, action = 'publish') => manage(owner, draft, 'PATCH', { action, revision })
        const watcher = sessionCookie(await signIn('media-watch-only'))
        const watcherId = await identity(watcher)
        assert.equal((await editPermissions(owner, watcherId, ['learning.view'])).status, 204)
        assert.equal((await manage(owner, `/groups/${groupId}/members/${watcherId}`, 'PUT')).status, 204)
        assert.equal((await space(mediaSpace, 'PUT', { ...rootInput, collectionId: sourceCollection })).status, 204)
        assert.equal((await space(mediaSpace, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
        const mediaInput = { ...input, collectionId: sourceCollection, spaceId: mediaSpace, references: [], practice: null, media: null }
        assert.equal((await manage(owner, draft, 'PUT', mediaInput)).status, 204)
        assert.equal((await upload(reader, 0)).status, 403)
        assert.equal((await upload(owner, 0, new TextEncoder().encode('fake mp4 file'))).status, 400)
        const uploaded = await upload(owner, 0)
        assert.equal(uploaded.status, 201, await uploaded.clone().text())
        const { media } = await uploaded.json()
        const draftFile = `${api}/manager${draft}/media/${media.id}`
        const playable = revision => `${readPath}/media/${media.id}?revision=${revision}`
        assert.equal((await upload(owner, 0)).status, 409)
        assert.equal((await call(draftFile, { cookie: owner })).status, 200)
        assert.equal((await call(draftFile, { cookie: watcher })).status, 403)
        assert.equal((await call(playable(1), { cookie: watcher })).status, 404)
        assert.equal((await publish(1)).status, 409)

        const cues = [
          { startMs: 0, endMs: 3000, text: 'The primary winding is on the left.', chapter: 'Windings' },
          { startMs: 21_000, endMs: 24_000, text: 'A one-to-ten turns ratio reduces the secondary voltage to one tenth.' },
        ]
        assert.equal((await manage(owner, draft, 'PUT', { ...mediaInput, revision: 1, media: { ...media, id: crypto.randomUUID(), cues } })).status, 409)
        assert.equal((await manage(owner, draft, 'PUT', { ...mediaInput, revision: 1, media: { ...media, cues } })).status, 204)
        assert.equal((await publish(2)).status, 204)
        assert.equal((await call(playable(2))).status, 401)
        assert.equal((await call(playable(2), { cookie: peer })).status, 404)
        assert.deepEqual((await (await call(readPath, { cookie: watcher })).json()).lesson.media, { ...media, cues })
        const part = await call(playable(2), { headers: { Cookie: watcher, Range: 'bytes=4-7' } })
        assert.equal(part.status, 206)
        assert.equal(part.headers.get('Content-Type'), 'video/mp4')
        assert.equal(part.headers.get('Content-Range'), `bytes 4-7/${recording.byteLength}`)
        assert.equal(part.headers.get('Cache-Control'), 'no-store')
        assert.equal(await part.text(), 'ftyp')
        assert.equal((await call(playable(2), { method: 'HEAD', headers: { Cookie: watcher } })).status, 200)
        const recordingPath = `${readPath}/transcribe?locale=en`
        assert.equal((await raw(recordingPath, watcher, 'audio/wav', recordedQuestion)).status, 403)
        assert.equal((await raw(recordingPath, peer, 'audio/wav', recordedQuestion)).status, 404)
        assert.equal((await raw(recordingPath, reader, 'audio/wav', Buffer.alloc(100))).status, 400)
        const spoken = await raw(recordingPath, reader, 'audio/wav', recordedQuestion)
        assert.equal(spoken.status, 200)
        const { text: query } = await spoken.json()
        const moment = { id: media.id, revision: 2, timeMs: 22_000 }
        const mediaSession = `${api}/learning/spaces/${mediaSpace}/sessions/${crypto.randomUUID()}`
        assert.equal((await newSession(mediaSession, reader, { lessonId: mediaLesson })).status, 200)
        const explain = body => sendTurn(mediaSession, reader, query, body)
        assert.equal((await explain({ media: { ...moment, revision: 1 } })).status, 409)
        const reply = (await (await explain({ media: moment, image: tutorImage })).json()).turn.reply
        assert.deepEqual(reply.citations[0].media, { ...moment, timeMs: 21_000 })
        assert.match(reply.citations[0].href, /&at=21000$/)
        const parts = providerCalls.at(-1).body.messages[1].content
        assert.deepEqual(parts[1], { type: 'image_url', image_url: { url: tutorImage } })
        const tutorInput = JSON.parse(parts[0].text)
        assert.equal(tutorInput.playbackTimeMs, 22_000)
        assert.deepEqual(tutorInput.studyMaterials.map(item => item.text), [cues[1].text])
        assert.equal(tutorInput.studyMaterials[0].kind, 'lesson_media')
        await duringAi('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', groupId, readerId)
        assert.equal((await raw(recordingPath, reader, 'audio/wav', recordedQuestion)).status, 404)
        assert.equal((await manage(owner, `/groups/${groupId}/members/${readerId}`, 'PUT')).status, 204)
        assert.equal((await manage(owner, draft, 'PUT', { ...mediaInput, revision: 2, media: { ...media, cues } })).status, 204)
        assert.equal((await call(playable(2), { cookie: watcher })).status, 200)
        assert.equal((await publish(3)).status, 204)
        assert.equal((await call(playable(2), { cookie: watcher })).status, 404)
        assert.equal((await call(playable(3), { cookie: watcher })).status, 200)
        assert.equal((await explain({ media: moment })).status, 409)
        assert.equal((await publish(3, 'withdraw')).status, 204)
        assert.equal((await call(playable(3), { cookie: watcher })).status, 404)
        assert.equal((await explain({ media: moment })).status, 409)
      })

      await t.test('collection assignments scope publishing, draft preview and source selection', async () => {
        const examiner = sessionCookie(await signIn('collection-examiner'))
        const examinerId = await identity(examiner)
        assert.equal((await manage(owner, `/accounts/${examinerId}`, 'PATCH', { action: 'grant_manager', revision: 0 })).status, 204)
        const assignment = `/accounts/${examinerId}/collection-delegations/${mixedCollection}`
        const grants = ['content.read', 'content.write', 'content.publish', 'content.tutor.preview']
        assert.equal((await manage(examiner, assignment, 'PUT', { permissions: grants, revision: 1 })).status, 403)
        assert.equal((await manage(owner, assignment, 'PUT', { permissions: ['content.publish'], revision: 1 })).status, 400)
        assert.equal((await manage(owner, assignment, 'PUT', { permissions: grants, revision: 1 })).status, 204)
        assert.equal((await manage(owner, assignment, 'PUT', { permissions: [], revision: 1 })).status, 409)
        const workspace = await (await manage(examiner, '/workspace')).json()
        assert.deepEqual(workspace.collections.map(row => row.id), [mixedCollection])
        assert.ok(!(await (await manage(examiner, `/collections/${mixedCollection}/learning`)).json()).materials.some(source => source.id === materialId))
        assert.equal((await staffLesson(examiner, 'GET')).status, 200)
        assert.equal((await manage(examiner, `/materials/${materialId}`)).status, 404)
        assert.equal((await manage(examiner, `/materials/${materialId}`, 'PATCH', { action: 'withdraw', revision: 0 })).status, 404)
        assert.equal((await manage(examiner, `/collections/${sourceCollection}/materials`)).status, 404)
        const input = { instructions: 'Preview test only.', question: 'What should I study?', locale: 'en' }
        assert.equal((await manage(examiner, `/collections/${mixedCollection}/tutor-guide/preview`, 'POST', input)).status, 200)
        assert.equal((await manage(examiner, `/collections/${sourceCollection}/tutor-guide/preview`, 'POST', input)).status, 404)
        assert.equal((await manage(owner, assignment, 'PUT', { permissions: [], revision: 2 })).status, 204)
        assert.equal((await manage(examiner, '/workspace')).status, 403)
      })

      await t.test('personal learning owns materials, canvases and durable conversations independently of topics', async () => {
        const mySpaceId = crypto.randomUUID()
        const mine = `${api}/learning/personal/spaces/${mySpaceId}`
        const boardId = crypto.randomUUID()
        const secondBoardId = crypto.randomUUID()
        const board = `${api}/learning/personal/canvases/${boardId}`
        const secondBoard = `${api}/learning/personal/canvases/${secondBoardId}`
        const sourceId = crypto.randomUUID()
        const privateSource = `${mine}/sources/${sourceId}`
        const transcript = `${mine}/sessions/${crypto.randomUUID()}`
        const secondTranscript = `${mine}/sessions/${crypto.randomUUID()}`
        const my = (path, method, body) => call(path, { cookie: reader, method, body })
        const askPersonal = (question, previous, fields = {}) => sendTurn(transcript, reader, question, { previous, items: [], ...fields })
        const privateText = 'Privateworkbookxyz describes the winding ratio.'
        const note = { ...initialCanvas.items[0], id: crypto.randomUUID(), text: 'A learner-owned note' }
        const otherNote = { ...note, id: crypto.randomUUID(), text: 'Never sent to the tutor' }

        await db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission IN ('personal.explain', 'practice.view', 'practice.submit')").bind(readerId).run()
        const create = await my(mine, 'PUT', { title: 'My study space' })
        assert.equal(create.status, 200, await create.clone().text())
        assert.equal((await my(mine, 'PUT', { title: 'My study space' })).status, 200)
        assert.ok((await (await my(`${api}/learning`)).json()).personalSpaces.some(item => item.id === mySpaceId))
        assert.equal((await my(`${mine}/canvases/${boardId}`, 'PUT', { title: 'Ratios' })).status, 200)
        assert.equal((await my(`${mine}/canvases/${secondBoardId}`, 'PUT', { title: 'A second canvas' })).status, 200)
        assert.equal((await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 })).status, 200)
        assert.equal((await my(board, 'PATCH', { title: 'Stale title', goal: 'Stale', detailsRevision: 0 })).status, 409)
        assert.equal((await my(board, 'PUT', { revision: 0, items: [note, otherNote] })).status, 200)
        assert.equal((await my(board, 'PUT', { revision: 0, items: [] })).status, 409)
        assert.deepEqual((await (await my(secondBoard)).json()).canvas.items, [])
        assert.equal((await my(privateSource, 'PUT', { title: 'My workbook', sections: [
          { locator: 'Page 1', text: 'A different private page.' }, { locator: 'Page 4', text: privateText },
        ] })).status, 204)
        assert.equal((await my(privateSource + '/sections/1')).status, 200)
        assert.equal((await askPersonal('Start from my goal', 0)).status, 403)
        assert.equal((await my(`${mine}/topics/${spaceId}`, 'PUT')).status, 204)
        assert.equal((await (await my(mine)).json()).space.practice.length, 0)
        for (const path of [mine, board, secondBoard, privateSource + '/sections/1']) {
          assert.equal((await call(path, { cookie: peer })).status, 404)
        }
        assert.equal((await call(mine, { cookie: owner })).status, 404)
        assert.equal((await call(board, { cookie: peer, method: 'PUT', body: { revision: 1, items: [] } })).status, 404)

        await db.prepare("INSERT INTO account_permissions (user_id, permission) VALUES (?1, 'personal.explain'), (?1, 'practice.view'), (?1, 'practice.submit')").bind(readerId).run()
        const voicePath = `${board}/transcribe?locale=en`
        assert.equal((await raw(voicePath, peer, 'audio/wav', recordedQuestion)).status, 403)
        await db.prepare("INSERT INTO account_permissions (user_id, permission) VALUES (?1, 'personal.explain')").bind(peerId).run()
        assert.equal((await raw(voicePath, peer, 'audio/wav', recordedQuestion)).status, 404)
        await db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'personal.explain'").bind(peerId).run()
        const transcribed = await raw(voicePath, reader, 'audio/wav', recordedQuestion)
        assert.equal(transcribed.status, 200)
        assert.deepEqual(await transcribed.json(), { text: 'How does the turns ratio change voltage?' })
        assert.equal((await newSession(transcript, reader, { canvasId: boardId, goal: 'Understand the direction of a ratio' })).status, 200)
        assert.equal((await newSession(secondTranscript, reader, { canvasId: boardId })).status, 200)
        assert.equal((await call(transcript, { cookie: peer })).status, 404)
        assert.deepEqual((await (await my(transcript)).json()).turns, [])
        const linked = await (await my(mine)).json()
        assert.deepEqual(linked.space.topicIds, [spaceId])
        assert.equal(linked.space.practice[0].slug, mixedResource)
        assert.equal((await (await my(transcript)).json()).sources.filter(source => !source.private).length, 2)
        const initial = { submissionId: crypto.randomUUID(), image: tutorImage }
        const first = await askPersonal('Start from my goal', 0, initial)
        assert.equal(first.status, 200, await first.clone().text())
        assert.equal((await first.json()).turn.reply.citations, undefined)
        const parts = providerCalls.at(-1).body.messages[1].content
        assert.equal(JSON.parse(parts[0].text).goal, 'Understand the direction of a ratio')
        assert.deepEqual(parts[1], { type: 'image_url', image_url: { url: tutorImage } })
        assert.doesNotMatch(await (await my(transcript)).text(), /data:image/)
        const callsBeforeRetry = providerCalls.length
        const repeated = await askPersonal('Start from my goal', 0, initial)
        assert.equal(repeated.status, 200)
        assert.equal((await repeated.json()).turn.index, 1)
        assert.equal(providerCalls.length, callsBeforeRetry)
        assert.equal((await askPersonal('Different message', 0, initial)).status, 409)
        const second = await askPersonal('Privateworkbookxyz', 1, { privateSources: [sourceId] })
        assert.equal(second.status, 200, await second.clone().text())
        const secondTurn = (await second.json()).turn
        assert.equal(secondTurn.reply.citations[0].locator, 'Page 4')
        assert.match(await (await my(secondTurn.reply.citations[0].href)).text(), /Privateworkbookxyz/)
        assert.equal((await call(secondTurn.reply.citations[0].href, { cookie: peer })).status, 404)
        const pin = await my(`${board}/tutor/${secondTurn.reply.canvasOutputId}/note`, 'PUT', { revision: 1, x: 10, y: 20 })
        assert.equal(pin.status, 200, await pin.clone().text())
        assert.equal((await pin.json()).canvas.tutorItems[0].outputId, secondTurn.reply.canvasOutputId)
        assert.equal((await my(`${board}/tutor/${secondTurn.reply.canvasOutputId}/note`, 'DELETE', { revision: 1 })).status, 409)
        assert.equal((await askPersonal('Stale conversation', 1)).status, 409)
        const third = await askPersonal('Draw the winding', 2, {
          items: [note.id], privateSources: [sourceId], curatedSources: [`${materialId}:${sectionId}`],
        })
        assert.equal(third.status, 200, await third.clone().text())
        const thirdTurn = (await third.json()).turn
        assert.equal(thirdTurn.reply.canvas.updates[0].id, note.id)
        assert.deepEqual(thirdTurn.objects, [note])
        const applied = await my(`${board}/tutor/${thirdTurn.reply.canvasOutputId}/drawing`, 'PUT', { revision: 2, x: 10, y: 20 })
        assert.equal(applied.status, 200, await applied.clone().text())
        assert.ok((await applied.json()).canvas.tutorItems.some(entry => entry.item.id === note.id))
        const tutorInput = JSON.parse(providerCalls.at(-1).body.messages[1].content)
        assert.equal(tutorInput.followUp.recentTurns.at(-1).message, 'Privateworkbookxyz')
        assert.deepEqual(tutorInput.selectedCanvasItems.map(item => item.id), [note.id])
        assert.doesNotMatch(JSON.stringify(tutorInput), /Never sent to the tutor/)
        assert.deepEqual((await (await my(transcript)).json()).turns.map(turn => turn.index), [1, 2, 3])
        assert.deepEqual((await (await my(secondTranscript)).json()).turns, [])
        assert.deepEqual((await (await my(`${transcript}?before=2`)).json()).turns.map(turn => turn.index), [1])

        // An independent browser session resumes the account's conversation.
        const resumed = sessionCookie(await signIn('lesson-reader'))
        const reopened = await (await call(transcript, { cookie: resumed })).json()
        assert.deepEqual(reopened.turns.at(-1), thirdTurn)
        assert.deepEqual(reopened.selection.privateSources, [sourceId])
        assert.deepEqual((await (await call(secondTranscript, { cookie: resumed })).json()).selection.privateSources, [])
        assert.equal((await my(secondTranscript, 'DELETE')).status, 204)
        assert.equal((await my(secondTranscript)).status, 404)
        await db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupId, readerId).run()
        assert.equal((await (await my(transcript)).json()).sources.filter(source => !source.private).length, 0)
        assert.equal((await askPersonal('Use the old edition', 3, { curatedSources: [`${materialId}:${sectionId}`] })).status, 409)
        assert.equal((await (await my(transcript)).json()).turns.at(-1).reply, null)
        assert.equal((await my(board)).status, 200)
        const revoked = (await (await my(board)).json()).canvas
        assert.ok(!revoked.tutorItems?.some(entry => entry.outputId === thirdTurn.reply.canvasOutputId))
        assert.deepEqual(revoked.items, [note, otherNote])
        await db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').bind(groupId, readerId).run()
        assert.equal((await my(privateSource, 'DELETE')).status, 204)
        assert.equal((await (await my(board)).json()).canvas.tutorItems, undefined)
        assert.equal((await my(secondTurn.reply.citations[0].href)).status, 404)
        assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM personal_learning_passages WHERE source_id = ?').bind(sourceId).first()).count, 0)
        assert.equal((await my(privateSource, 'PUT', { title: 'Replacement workbook', sections: [{ locator: 'Page 1', text: 'Different content.' }] })).status, 204)
        assert.equal((await my(secondTurn.reply.citations[0].href)).status, 404)
        const restored = (await (await my(transcript)).json()).turns
        assert.ok(restored[0].reply)
        assert.equal(restored[1].reply, null)
        assert.equal(restored[2].reply, null)
        const afterRemoval = await askPersonal('Can we continue?', 3)
        assert.equal(afterRemoval.status, 200, await afterRemoval.clone().text())
        assert.doesNotMatch(providerCalls.at(-1).body.messages[1].content, /Privateworkbookxyz|Draw the winding/)
        assert.deepEqual((await (await my(board)).json()).canvas.items, [note, otherNote])
        await db.prepare("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'personal.use'").bind(readerId).run()
        assert.equal((await my(board)).status, 403)
        const exported = await (await my(`${api}/learning/export`)).json()
        const records = [...exported.records]
        for (let cursor = exported.nextCursor; cursor;) {
          const response = await my(`${api}/learning/export?cursor=${cursor}`)
          assert.equal(response.status, 200)
          const page = await response.json()
          assert.notEqual(page.nextCursor, cursor)
          records.push(...page.records)
          cursor = page.nextCursor
        }
        assert.equal(exported.accountId, readerId)
        assert.ok(exported.records.some(item => item.kind === 'canvas' && item.id === boardId && item.items.some(item => item.text === note.text)))
        assert.ok(records.some(item => item.kind === 'source' && item.sections[0].text === 'Different content.'))
        assert.ok(records.some(item => item.kind === 'session_question' && item.question === 'Draw the winding'))
        assert.ok(!JSON.stringify(records).includes('Primary winding'))
        assert.deepEqual((await (await call(`${api}/learning/export`, { cookie: peer })).json()).records, [])
        await db.prepare("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'personal.use')").bind(readerId).run()
      })

      assert.equal((await guide('PATCH', { revision: 1, action: 'publish' })).status, 204)
      const updatedTranscript = await (await call(lessonSession, { cookie: reader })).json()
      assert.equal(updatedTranscript.turns[0].reply, null)
      const afterGuideChange = await ask(reader, { previous: 3 })
      assert.equal(afterGuideChange.status, 200, await afterGuideChange.clone().text())
      assert.equal(Object.hasOwn(JSON.parse(providerCalls.at(-1).body.messages[1].content), 'followUp'), false)
      beforeTutorToolReply = () => material('PATCH', { revision: 0, action: 'withdraw' })
      try {
        assert.equal((await ask(reader, { previous: 4 })).status, 409)
      } finally {
        beforeTutorToolReply = undefined
      }
      assert.equal((await call(reply.citations[0].href, { cookie: reader })).status, 404)
      assert.equal((await (await lesson(reader)).json()).lesson.materials.length, 0)
      assert.equal((await space(rootId, 'PATCH', { action: 'withdraw', revision: 0 })).status, 204)
      assert.equal((await call(spacePath, { cookie: reader })).status, 404)
      assert.equal((await call(canvasPath, { cookie: reader })).status, 404)
      assert.equal((await lesson(reader)).status, 404)
      assert.equal((await space(rootId, 'PATCH', { action: 'publish', revision: 0 })).status, 204)
      assert.equal((await lesson(reader)).status, 200)
      assert.equal((await staffLesson(owner, 'PATCH', { action: 'withdraw', revision: 0 })).status, 204)
      assert.equal((await lesson(reader)).status, 404)
    })

    inferenceUnavailable = true
    try {
      const uncompleted = await runTool(owner, 'explain', questionInput)
      assert.equal(uncompleted.status, 502)
      assert.deepEqual(await uncompleted.json(), { error: 'ai_completion_failed' })
      assert.equal((await (await read(owner)).json()).revision, 2)
    } finally {
      inferenceUnavailable = false
    }

    assert.equal((await editPermissions(owner, aiManagerId, ['ai.config.read'])).status, 204)
    assert.equal((await save(aiManager, { ...deployed.settings, profileId: workersId, name: 'Workers profile', makeDefault: true, revision: 2 })).status, 403)
    const concurrent = await Promise.all([
      save(owner, { ...deployed.settings, profileId: workersId, name: 'Workers profile', makeDefault: true, revision: 2 }),
      save(owner, { ...deployed.settings, profileId: workersId, name: 'Workers profile', makeDefault: true, revision: 2 }),
    ])
    assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409])
    const switched = await (await read(owner)).json()
    assert.equal(switched.settings.provider, 'workers-ai')
    assert.ok(switched.credentials.some(key => key.id === staffKey.id))
    const savedProfile = switched.profiles.find(profile => profile.id === backupId)
    assert.deepEqual(savedProfile, secondActive.profiles.find(profile => profile.id === backupId))
    const restored = await save(owner, { ...savedProfile, profileId: backupId, makeDefault: true, revision: switched.revision })
    assert.equal(restored.status, 200, await restored.clone().text())
    assert.equal(providerCalls.at(-1).key, `Bearer ${replacementApiKey}`)
    assert.equal((await restored.json()).settings.endpoint, aiEndpoint)
    const selectedDeployment = await save(owner, { ...savedProfile, profileId: backupId, makeDefault: true, revision: 4, credentialId: choose.credentialId })
    assert.equal(selectedDeployment.status, 200)
    assert.equal((await selectedDeployment.json()).settings.credentialId, choose.credentialId)
    assert.equal((await runTool(owner, 'explain', questionInput)).status, 200)
    assert.equal(providerCalls.at(-1).key, `Bearer ${secondDeploymentKey}`)
    const audits = (await (await manage(owner, '/audit')).json()).events.filter(event => event.action === 'ai.configuration_updated')
    assert.deepEqual(audits.slice(0, 3).map(event => event.detail), ['openai-compatible', 'openai-compatible', 'workers-ai'])

    const groupOne = crypto.randomUUID()
    const groupTwo = crypto.randomUUID()
    const groupPermissions = JSON.stringify(['generate.run', 'search.view', 'search.explain', 'practice.view', 'practice.submit', 'practice.explain'])
    const core = sessionCookie(await signIn('ai-core-group'))
    const evaluation = sessionCookie(await signIn('ai-evaluation-group'))
    const outsider = sessionCookie(await signIn('ai-unassigned'))
    const coreLearnerId = await identity(core)
    const evalLearnerId = await identity(evaluation)
    await db.batch([
      db.prepare('INSERT INTO learner_groups (id, name, permissions) VALUES (?, ?, ?), (?, ?, ?)')
        .bind(groupOne, 'Core model group', groupPermissions, groupTwo, 'Evaluation model group', groupPermissions),
      db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?), (?, ?)')
        .bind(groupOne, coreLearnerId, groupTwo, evalLearnerId),
    ])
    const assign = (cookie, group, profileId, priority, revision) =>
      manage(cookie, `/ai/groups/${group}`, 'PUT', { profileId, priority, revision })
    assert.equal((await read(owner)).status, 200)
    assert.equal((await assign(outsider, groupOne, primaryId, 10, 5)).status, 403)
    assert.equal((await editPermissions(owner, aiManagerId, ['ai.config.read', 'ai.config.write'])).status, 204)
    assert.equal((await assign(aiManager, groupOne, primaryId, 10, 5)).status, 404)
    await db.batch([
      db.prepare("INSERT INTO management_grants (user_id, group_id, permission) VALUES (?, ?, 'groups.read'), (?, ?, 'groups.write')")
        .bind(aiManagerId, groupOne, aiManagerId, groupOne),
    ])
    const scoped = await (await read(aiManager)).json()
    assert.deepEqual(scoped.groups.map(item => ({ id: item.id, canAssign: item.canAssign })), [{ id: groupOne, canAssign: true }])
    assert.equal((await assign(aiManager, groupTwo, backupId, 20, 5)).status, 404)
    const setCore = await assign(aiManager, groupOne, primaryId, 10, 5)
    assert.equal(setCore.status, 200, await setCore.clone().text())
    const coreAssignment = await setCore.json()
    assert.equal(coreAssignment.groups[0].profileId, primaryId)
    assert.equal(coreAssignment.profiles.find(profile => profile.id === primaryId).assigned, true)
    assert.equal((await assign(owner, groupTwo, backupId, 10, 6)).status, 400)
    const setEval = await assign(owner, groupTwo, backupId, 20, 6)
    assert.equal(setEval.status, 200, await setEval.clone().text())
    assert.equal((await setEval.json()).profiles.find(profile => profile.id === backupId).assigned, true)
    assert.equal((await (await read(aiManager)).json()).profiles.find(profile => profile.id === backupId).assigned, false)
    assert.equal((await assign(aiManager, groupTwo, backupId, 30, 6)).status, 404)
    assert.equal((await assign(aiManager, groupOne, primaryId, 30, 6)).status, 409)
    assert.equal((await assign(owner, groupTwo, backupId, 30, 6)).status, 409)

    async function expectRoute(cookie, model, key, tool = 'explain') {
      const response = await runTool(cookie, tool, tool === 'generate' ? generation : questionInput)
      assert.equal(response.status, 200, await response.clone().text())
      assert.equal(providerCalls.at(-1).body.model, model)
      assert.equal(providerCalls.at(-1).key, `Bearer ${key}`)
    }

    await expectRoute(core, 'test-model', testApiKey, 'generate')
    await expectRoute(core, 'test-model', testApiKey)
    await expectRoute(evaluation, 'backup-model', secondDeploymentKey)
    await expectRoute(owner, 'backup-model', secondDeploymentKey)

    const groupAttempt = `${api}/practice/attempts/${crypto.randomUUID()}`
    assert.equal((await call(groupAttempt, { cookie: core, method: 'PUT',
      body: { slug: mixedResource, version: 1, locale: 'en' } })).status, 200)
    const attemptRevision = await reachShortAnswer(groupAttempt, core)
    const groupGrade = await call(groupAttempt, { cookie: core, method: 'PATCH', body: {
      expectedRevision: attemptRevision, mutationId: crypto.randomUUID(),
      action: { type: 'answer', questionId: mixed[4].id, option: 'A complete path is needed.' },
    } })
    assert.equal(groupGrade.status, 200, await groupGrade.clone().text())
    assert.equal(providerCalls.at(-1).body.model, 'test-model')
    assert.equal(providerCalls.at(-1).key, `Bearer ${testApiKey}`)
    assert.equal((await explainPractice(groupAttempt, core, mixed[4].id)).status, 200)
    assert.equal(providerCalls.at(-1).body.model, 'test-model')

    const evaluationTurn = await startTutor(evaluation)
    await db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').bind(groupOne, evalLearnerId).run()
    const overlappingFollowUp = await runTool(evaluation, 'explain', { ...questionInput, followUp: { ...followUp, turnId: evaluationTurn.turnId } })
    assert.equal(overlappingFollowUp.status, 200, await overlappingFollowUp.clone().text())
    assert.equal(providerCalls.at(-1).body.model, 'test-model')
    assert.equal(providerCalls.at(-1).key, `Bearer ${testApiKey}`)
    await db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').bind(groupOne, evalLearnerId).run()
    await expectRoute(evaluation, 'backup-model', secondDeploymentKey)
    const cleared = await assign(owner, groupOne, null, null, 7)
    assert.equal(cleared.status, 200, await cleared.clone().text())
    await expectRoute(evaluation, 'backup-model', secondDeploymentKey)
    await expectRoute(core, 'backup-model', secondDeploymentKey)
    assert.equal((await runTool(outsider, 'explain', questionInput)).status, 403)
    const useWorkers = await assign(owner, groupTwo, workersId, 20, 8)
    assert.equal(useWorkers.status, 200, await useWorkers.clone().text())
    const callsBeforeWorkers = providerCalls.length
    const workersExplanation = await runTool(evaluation, 'explain', questionInput)
    assert.equal(workersExplanation.status, 200)
    const workersReply = await workersExplanation.json()
    assert.match(workersReply.explanation, /Current follows/)
    assert.equal(providerCalls.length, callsBeforeWorkers)
    const workersTool = await runTool(evaluation, 'explain', { ...questionInput, followUp: { turnId: workersReply.turnId, message: 'Use the Workers AI calculator.' } })
    assert.equal(workersTool.status, 200, await workersTool.clone().text())
    assert.equal((await workersTool.json()).explanation, 'Calculated result: 24')
    await expectRoute(core, 'backup-model', secondDeploymentKey)

    const rotateKey = (cookie, id, body) => manage(cookie, `/ai/credentials/${encodeURIComponent(id)}`, 'PUT', body)
    const sharedModel = 'shared-key-model'
    const sharedId = crypto.randomUUID()
    const current = await (await read(owner)).json()
    const added = await save(owner, { ...retained, profileId: sharedId, name: 'Shared key profile', model: sharedModel,
      makeDefault: false, revision: current.revision })
    assert.equal(added.status, 200, await added.clone().text())
    const beforeRotation = await added.json()
    const rotationInput = { revision: beforeRotation.revision, apiKey: replacementApiKey }
    assert.equal((await rotateKey(alice, staffKey.id, rotationInput)).status, 403)
    assert.equal((await rotateKey(owner, choose.credentialId, rotationInput)).status, 404)

    replacementDeniedModel = sharedModel
    try {
      const denied = await rotateKey(aiManager, staffKey.id, rotationInput)
      assert.equal(denied.status, 502)
      assert.deepEqual(await denied.json(), { error: 'ai_provider_auth' })
      assert.equal((await (await read(owner)).json()).revision, beforeRotation.revision)
      assert.equal((await check(owner, { ...retained, revision: beforeRotation.revision })).status, 200)
      assert.equal(providerCalls.at(-1).key, `Bearer ${testApiKey}`)
    } finally {
      replacementDeniedModel = undefined
    }

    const beforeProbes = providerCalls.length
    const rotations = await Promise.all([
      rotateKey(owner, staffKey.id, rotationInput),
      rotateKey(owner, staffKey.id, rotationInput),
    ])
    assert.deepEqual(rotations.map(response => response.status).sort(), [200, 409])
    const rotated = await rotations.find(response => response.ok).json()
    assert.equal(rotated.revision, beforeRotation.revision + 1)
    assert.deepEqual(rotated.credentials, beforeRotation.credentials)
    assert.deepEqual(rotated.profiles, beforeRotation.profiles)
    assert.ok(!JSON.stringify(rotated).includes(replacementApiKey))
    const probes = providerCalls.slice(beforeProbes)
    assert.deepEqual([...new Set(probes.map(call => call.body.model))].sort(), [sharedModel, input.model].sort())
    assert.ok(probes.every(call => call.key === `Bearer ${replacementApiKey}`))
    const rotationsLogged = (await (await manage(owner, '/audit')).json()).events.filter(event => event.action === 'ai.credential_rotated')
    assert.deepEqual(rotationsLogged.map(event => [event.targetId, event.detail]), [[staffKey.id, null]])
    assert.equal((await assign(owner, groupOne, primaryId, 10, rotated.revision)).status, 200)
    await expectRoute(core, input.model, replacementApiKey)
    assert.equal((await check(owner, { ...retained, model: sharedModel, revision: rotated.revision + 1 })).status, 200)
    assert.equal(providerCalls.at(-1).key, `Bearer ${replacementApiKey}`)

    const { id: _profile, credentialId: _id, ...legacySettings } = savedProfile
    const encryptionKey = await crypto.subtle.importKey('raw', Buffer.alloc(32, 42), 'AES-GCM', false, ['encrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: Buffer.from(aiEndpoint) }, encryptionKey, Buffer.from(testApiKey),
    )
    await db.batch([
      db.prepare('DELETE FROM hosted_ai_endpoint_keys WHERE endpoint = ?').bind(aiEndpoint),
      db.prepare('INSERT INTO hosted_ai_profiles (settings, encrypted_key, id) VALUES (?, ?, ?)')
        .bind(JSON.stringify(legacySettings), `${Buffer.from(iv).toString('base64')}.${Buffer.from(ciphertext).toString('base64')}`, aiEndpoint),
      db.prepare('UPDATE hosted_ai_settings SET active_profile = ? WHERE id = 1').bind(aiEndpoint),
    ])
    const legacy = await (await read(owner)).json()
    const previous = legacy.credentials.find(key => key.id === legacy.settings.credentialId)
    assert.equal(previous.source, 'stored')
    assert.deepEqual(await (await models(owner, { ...legacy.settings, revision: legacy.revision })).json(), { models: ['test-model'] })
    assert.equal(providerCalls.at(-1).key, `Bearer ${testApiKey}`)
  })

  const feedbackBeforeRevocation = await (await call(`${api}/practice/export`, { cookie: alice })).json()
  assert.equal(feedbackBeforeRevocation.accountId, aliceId)
  assert.ok(feedbackBeforeRevocation.attempts.find(row => row.id === mixedAttempt.id).answers.every(answer => !('aiFeedback' in answer)))
  assert.equal((await manage(owner, `/collections/${mixedCollection}`, 'PUT', {
    title: 'Mixed practice', audience: 'groups', groupIds: [group], revision: 1,
  })).status, 204)
  assert.equal((await call(mixedPath, { cookie: alice })).status, 404)
  assert.equal((await explainPractice(mixedPath, alice)).status, 404)
  const feedbackAfterRevocation = await (await call(`${api}/practice/export`, { cookie: alice })).json()
  const restrictedExport = feedbackAfterRevocation.attempts.find(row => row.id === mixedAttempt.id)
  assert.equal(restrictedExport.answers.length, 5)
  assert.ok(restrictedExport.answers.every(answer => !('aiFeedback' in answer)))
  assert.equal('collectionTitle' in restrictedExport, false)

  const loggedOut = await call(`${api}/auth/logout`, { method: 'POST', cookie: alice })
  assert.equal(loggedOut.status, 204)
  assert.equal((await call(attemptPath, { cookie: alice })).status, 401)
  assert.equal((await call(attemptPath, { cookie: aliceOther })).status, 200)
  await db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').bind(Date.now(), await identity(aliceOther)).run()
  assert.equal((await call(attemptPath, { cookie: aliceOther })).status, 401)
  const disabled = await signIn('alice')
  assert.match(disabled.response.headers.get('location'), /failed$/)

  assert.equal((await manage(owner, `/accounts/${bobId}`, 'PATCH', { action: 'reactivate' })).status, 204)
  assert.equal((await call(`${api}/practice/attempts`, { cookie: bob })).status, 401)
  const newBobSession = sessionCookie(await signIn('bob'))
  assert.equal(await identity(newBobSession), bobId)
})
