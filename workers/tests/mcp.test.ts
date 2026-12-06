import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { agentLimits, newId, type AgentAccess, dayMs } from '@testready/shared'
import { AGENT_SESSION_HEADER } from '../src/platform/agent-endpoints'
import { account, api, call, expectStatus, json, manage, origin, rawCall } from './helpers/api'
import { messageText, systemPrompt, toolCall } from './helpers/completion'
import { grant, owner, signedIn, sql, tokenDigest, type TestAccount } from './helpers/fixtures'
import { learningFixture, sourceText } from './helpers/learning'
import { labelledDeck, simpleDeck, slideFields } from './helpers/decks'
import { imageProvider } from './helpers/image-provider'
import { modelProvider } from './helpers/model-provider'
import {
  answerConsent, authorizePath, callTool, connectAgent, connectRequest, exchangeCode, initialize, mcp, openConsent, pkce, redirectUri, registerClient,
} from './helpers/agents'

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const readTools = ['list_learnings', 'list_collection_learnings', 'get_learning', 'read_sections', 'list_questions', 'get_lecture']
const authorTools = ['create_learning', 'save_module', 'create_lecture', 'save_lecture', 'order_syllabus', 'write_lecture_deck', 'generate_slide_image', 'prepare_narration', 'plan_syllabus', 'draft_lecture']

/**
 * An agent session for `who`, recorded directly, with a token the test knows. Agents only ever get this token inside the
 * OAuth library's encrypted props, so the route-level checks are exercised by calling the application Worker as the MCP
 * server does.
 */
async function agentSession(who: TestAccount, access: AgentAccess, expiresAt = Date.now() + dayMs) {
  const agentId = newId()
  const token = `agent-${newId()}`
  await sql(`INSERT INTO sessions (token_digest, user_id, expires_at, agent_id, agent_client_name, agent_redirect_host, agent_access, agent_created_at)
    VALUES (?, ?, ?, ?, 'Direct agent', 'agent.example', ?, ?)`, await tokenDigest(token), who.id, expiresAt, agentId, access, Date.now())
  return { agentId, token }
}

/** A request to the application Worker as the MCP server makes it, carrying `token` in the agent session header. */
function asAgent(token: string, path: string, method = 'GET', body?: unknown) {
  return env.APP.fetch(new Request(`${origin}${api}${path}`, {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', [AGENT_SESSION_HEADER]: token },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
}

const listedTools = async (token: string) => ((await mcp(token, 'tools/list')).data.result.tools as { name: string }[]).map(tool => tool.name).sort()
const agentAudits = (userId: string) => env.DB.prepare(`SELECT action, agent_name AS agentName, detail FROM manager_audit
  WHERE actor_id = ? AND action LIKE 'agent.%' ORDER BY id`).bind(userId).all<{ action: string; agentName: string | null; detail: string }>()
  .then(result => result.results)

/** The MCP endpoint refuses `token` as the OAuth library refuses an invalid one, so the client connects again. */
async function expectInvalidToken(token: string) {
  const refused = await mcp(token, 'tools/list')
  expect(refused.status).toBe(401)
  expect(refused.headers.get('WWW-Authenticate')).toContain('error="invalid_token"')
}

describe('agent discovery', () => {
  it('publishes the authorization server and the MCP resource, and challenges a request without a token', async () => {
    const server = await json(await rawCall('/.well-known/oauth-authorization-server'))
    expect(server).toMatchObject({
      issuer: origin, authorization_endpoint: `${origin}${api}/oauth/authorize`, token_endpoint: `${origin}${api}/oauth/token`,
      registration_endpoint: `${origin}${api}/oauth/register`, code_challenge_methods_supported: ['S256'],
    })
    expect(server.scopes_supported).toEqual(['learning:read', 'learning:author'])
    // The person picks the access on the consent page, so the resource requires no narrower scope up front.
    const resource = await json(await rawCall(`/.well-known/oauth-protected-resource${api}/mcp`))
    expect(resource).toMatchObject({ resource: `${origin}${api}/mcp`, authorization_servers: [origin] })
    expect(resource.scopes_supported ?? []).not.toEqual(['learning:read'])
    const anonymous = await mcp(undefined, 'initialize')
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('WWW-Authenticate')).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource${api}/mcp"`)
  })
})

describe('connecting an agent', () => {
  it('sends the person to the app to consent, and issues tokens bound to an agent session', async () => {
    const me = await signedIn('agent-owner', { permissions: ['learning.view', 'learning.create'] })
    const clientId = await registerClient()
    const { verifier, challenge } = await pkce()
    const path = authorizePath(clientId, challenge, 'learning:read learning:author')

    // The authorization endpoint hands the request to the app's connect page, which signs the person in first.
    expect(await connectRequest(path)).toBe(path.split('?')[1])
    expect(await json(await rawCall(`${api}/oauth/consent?${path.split('?')[1]}`), 401)).toEqual({ error: 'sign_in_required' })

    const { consent, response, cookie, handle } = await openConsent(me.cookie, path)
    expect(consent).toEqual({ handle: expect.any(String), client: { name: 'Study Agent', redirectHost: 'agent.example', loopback: false }, requested: 'learning:author' })
    expect(response.headers.get('Cache-Control')).toBe('no-store')

    // The handle works only in the browser that opened consent.
    expect(await json(await answerConsent(me.cookie, handle, 'allow'), 400)).toEqual({ error: 'agent_request_invalid' })
    const approved = await json(await answerConsent(cookie, handle, 'allow', 'learning:author'))
    const back = new URL(approved.redirectTo)
    expect(back.origin + back.pathname).toBe(redirectUri)
    expect(back.searchParams.get('state')).toBe('agent-state')
    expect(back.searchParams.get('iss')).toBe(origin)
    expect(await json(await answerConsent(cookie, handle, 'allow'), 400)).toEqual({ error: 'agent_request_invalid' })

    const code = back.searchParams.get('code')!
    expect((await env.SITE.fetch(new Request(`${origin}${api}/oauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: 'a'.repeat(43) }),
    }))).status).toBe(400)
    const tokens = await exchangeCode(clientId, code, verifier)
    expect(tokens.scope).toBe('learning:read learning:author')

    const agents = await env.DB.prepare(`SELECT agent_id, agent_client_name, agent_redirect_host, agent_access, expires_at FROM sessions
      WHERE user_id = ? AND agent_id IS NOT NULL`).bind(me.id).all<Record<string, unknown> & { expires_at: number }>()
    expect(agents.results).toEqual([expect.objectContaining({ agent_client_name: 'Study Agent', agent_redirect_host: 'agent.example', agent_access: 'learning:author' })])
    expect(agents.results[0]!.expires_at).toBeGreaterThan(Date.now() + (agentLimits.sessionDays - 1) * dayMs)
    expect(await agentAudits(me.id)).toEqual([{ action: 'agent.connected', agentName: null,
      detail: JSON.stringify({ clientName: 'Study Agent', redirectHost: 'agent.example', access: 'learning:author' }) }])
    expect((await initialize(tokens.access_token)).status).toBe(200)
  })

  it('returns a denial to the agent, lets the person choose the access, and refuses requests it cannot trust', async () => {
    const me = await signedIn('wary-owner', { permissions: ['learning.view'] })
    const { challenge } = await pkce()
    const page = await openConsent(me.cookie, authorizePath(await registerClient(), challenge, 'learning:read'))
    expect(page.consent.requested).toBe('learning:read')
    const denied = new URL((await json(await answerConsent(page.cookie, page.handle, 'deny'))).redirectTo)
    expect(denied.searchParams.get('error')).toBe('access_denied')
    expect(denied.searchParams.get('state')).toBe('agent-state')
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND agent_id IS NOT NULL').bind(me.id).first('count')).toBe(0)

    // An agent asking to author gets only reading when that is what the person allows.
    const { token, tokens } = await connectAgent(me.cookie, 'learning:read')
    expect(tokens.scope).toBe('learning:read')
    await initialize(token)
    expect(await listedTools(token)).toEqual([...readTools].sort())

    const unknownClient = authorizePath('no-such-client', challenge, 'learning:read')
    expect(await json(await rawCall(`${api}/oauth/consent?${unknownClient.split('?')[1]}`, { cookie: me.cookie }), 400)).toEqual({ error: 'agent_request_invalid' })
    const again = await openConsent(me.cookie, authorizePath(await registerClient('Second'), challenge, 'learning:read'))
    expect((await rawCall(`${api}/oauth/consent`, { cookie: again.cookie, method: 'POST', body: { handle: again.handle, decision: 'allow', access: 'everything' } })).status).toBe(400)
    // Agents cannot connect agents.
    const agent = await agentSession(me, 'learning:author')
    expect((await asAgent(agent.token, `/oauth/consent?${unknownClient.split('?')[1]}`)).status).toBe(403)
  })
})

describe('agents authoring through MCP', () => {
  function scriptAgents() {
    modelProvider.script(request => {
      if (systemPrompt(request).startsWith('You design the syllabus')) {
        return { tool_calls: [toolCall('plan', 'submit_result', {
          modules: [{ title: 'Agent module', description: '', lectures: [{ title: 'Agent lecture', objectives: 'Explain the method.', sources: ['S1'], questions: [] }] }],
          gaps: ['Grounding'],
        })] }
      }
      if (systemPrompt(request).startsWith('You are an expert teacher')) {
        expect(messageText(request.messages[1])).toContain('Lecture: Study and practise')
        return { tool_calls: [toolCall('draft', 'submit_result', labelledDeck())] }
      }
      return undefined
    })
  }

  it('never shows an agent the account\'s study chats', async () => {
    const { reader, learningId, author } = await learningFixture()
    await expectStatus(author(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    await sql(`INSERT INTO learning_sessions (id, user_id, learning_id, title, goal, updated_at) VALUES (?, ?, ?, 'A private chat', 'My goal', ?)`,
      newId(), reader.id, learningId, Date.now())
    expect((await json(await call('/api/v1/learning', { cookie: reader.cookie }))).recentSessions).toHaveLength(1)
    const { token } = await agentSession(reader, 'learning:read')
    expect((await json(await asAgent(token, '/learning'))).recentSessions).toEqual([])
  })

  it('reads the account\'s learnings and sources, and proposes drafts with the account\'s own permissions', async () => {
    const { staff, practice, learningId, lectureId, reference } = await learningFixture()
    scriptAgents()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    const init = await initialize(token)
    expect(init.data.result.serverInfo.name).toBe('TestReady')
    const tools = (await mcp(token, 'tools/list')).data.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[]
    expect(tools.map(tool => tool.name).sort()).toEqual([...readTools, ...authorTools].sort())
    // Tools that replace a lecture's deck say so.
    expect(tools.filter(tool => tool.annotations.destructiveHint).map(tool => tool.name).sort()).toEqual(['draft_lecture', 'write_lecture_deck'])
    expect(tools.filter(tool => tool.annotations.readOnlyHint).map(tool => tool.name).sort()).toEqual([...readTools].sort())

    expect((await callTool(token, 'list_learnings', {})).body).toMatchObject({ learnings: expect.any(Array), collections: expect.any(Array) })
    expect((await callTool(token, 'list_collection_learnings', { collectionId: practice.collection })).body.learnings)
      .toEqual([expect.objectContaining({ id: learningId, title: 'Foundations' })])
    const { workspace } = (await callTool(token, 'get_learning', { learningId })).body
    expect(workspace.learning).toMatchObject({ id: learningId, owned: false })
    const sections = (await callTool(token, 'read_sections', { learningId, sections: [reference] })).body.sections
    expect(sections).toEqual([expect.objectContaining({ ...reference, text: sourceText, locator: 'Page 2' })])
    expect((await callTool(token, 'list_questions', { learningId, slug: practice.resource, version: 1 })).body.questions)
      .toHaveLength(practice.questions.length)

    // Proposals: a staff learning is a draft for people to publish, and the audit log names the agent that wrote it.
    const proposed = await callTool(token, 'create_learning', { collectionId: practice.collection, title: 'Agent course', description: 'Drafted by an agent.',
      owned: false, references: [] })
    expect(proposed.isError).toBe(false)
    const created = proposed.body.learning
    expect(created).toMatchObject({ owned: false, publishedRevision: null, title: 'Agent course' })
    expect(await env.DB.prepare('SELECT agent_name FROM manager_audit WHERE target_id = ?').bind(created.id).first('agent_name')).toBe('Study Agent')
    const module = (await callTool(token, 'save_module', { learningId: created.id, title: 'Basics', description: '', revision: null })).body.module
    expect(module).toMatchObject({ title: 'Basics' })
    const renamed = await callTool(token, 'save_module', { learningId: created.id, moduleId: module.id, title: 'Foundations', description: '', revision: 0 })
    expect(renamed.body.module).toMatchObject({ id: module.id, title: 'Foundations' })
    const lecture = await callTool(token, 'create_lecture', { learningId: created.id, moduleId: module.id, title: 'First lecture',
      objectives: 'Explain the method.', references: [], links: [], practice: null })
    expect(lecture.body.lecture).toMatchObject({ title: 'First lecture', position: 1, revision: 0 })
    // Links are the route's contract: HTTPS only.
    expect((await mcp(token, 'tools/call', { name: 'create_lecture', arguments: { learningId: created.id, moduleId: module.id, title: 'Insecure',
      objectives: '', references: [], links: [{ title: 'Plain', url: 'http://example.test/' }], practice: null } })).data.result.isError).toBe(true)
    // The agent orders the syllabus in one change, at the revisions it read.
    const second = (await callTool(token, 'save_module', { learningId: created.id, title: 'Next', description: '', revision: null })).body.module
    const ordered = await callTool(token, 'order_syllabus', { learningId: created.id, modules: [
      { id: second.id, revision: 0, lectures: [{ id: lecture.body.lecture.id, revision: 0 }] }, { id: module.id, revision: 1, lectures: [] },
    ] })
    expect(ordered.body.lectures).toEqual([expect.objectContaining({ id: lecture.body.lecture.id, moduleId: second.id, position: 1, revision: 1 })])
    expect(ordered.body.modules.map((entry: { id: string }) => entry.id)).toEqual([second.id, module.id])

    const { lecture: draft } = (await callTool(token, 'get_lecture', { lectureId })).body
    expect(draft.deck.slides).toHaveLength(4)
    await grant(staff.id, 'images.generate')
    const art = await callTool(token, 'generate_slide_image', { lectureId, prompt: 'Draw a single labelled winding.' })
    expect(art.isError).toBe(false)
    expect(imageProvider.prompts).toEqual(['Draw a single labelled winding.'])
    const deck = simpleDeck(
      { ...slideFields('A winding'), layout: 'visual', caption: '', sources: [reference], visual: { kind: 'image', media: art.body.id, alt: 'One winding.' } },
      { ...slideFields('Check'), layout: 'quiz', question: { slug: practice.resource, version: 1, id: practice.questions[1]!.id } },
    )
    const invalid = structuredClone(deck)
    invalid.slides[3]!.narration = [{ say: 'Too short.', focus: 'visual' }]
    const invalidTool = await mcp(token, 'tools/call', { name: 'write_lecture_deck', arguments: { lectureId, revision: draft.revision, deck: invalid } })
    expect(invalidTool.data.result.isError).toBe(true)
    expect(invalidTool.data.result.content[0].text).toContain('deck.slides[3].narration')
    expect(invalidTool.data.result.content[0].text).toContain('The narration is shorter than 25 words')
    const written = await callTool(token, 'write_lecture_deck', { lectureId, revision: draft.revision, deck })
    expect(written).toMatchObject({ isError: false, body: { lecture: { revision: draft.revision + 1, deck } } })
    expect((await callTool(token, 'get_lecture', { lectureId })).body.lecture.deck).toEqual(deck)
    const listedDeck = tools.find(tool => tool.name === 'write_lecture_deck')
    expect(JSON.stringify(listedDeck)).toContain('"slides"')
    expect(JSON.stringify(listedDeck)).toContain('"maxLength":70')

    // The agents run TestReady's own planner and drafter for it.
    const planned = await callTool(token, 'plan_syllabus', { learningId, instructions: '' })
    expect(planned.body.gaps).toEqual(['Grounding'])
    expect(planned.body.workspace.modules.map((entry: { title: string }) => entry.title)).toContain('Agent module')
    const drafted = await callTool(token, 'draft_lecture', { lectureId, revision: written.body.lecture.revision, instructions: '' })
    expect(drafted.body.lecture.deck.slides[0]).toMatchObject({ layout: 'title', title: 'The winding method' })

    // A refused request comes back as a tool error carrying the API's error.
    expect(await callTool(token, 'get_learning', { learningId: newId() })).toEqual({ isError: true, body: { error: 'not_found' } })
    expect(await callTool(token, 'draft_lecture', { lectureId, revision: 0, instructions: '' })).toEqual({ isError: true, body: { error: 'management_conflict' } })
  })

  it('prepares a lecture\'s narration for an authoring agent', async () => {
    const { staff, lectureId, revision, deck } = await learningFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)
    const prepared = await callTool(token, 'prepare_narration', { lectureId })
    expect(prepared.isError).toBe(false)
    expect(prepared.body).toEqual({ revision, narration: Object.fromEntries(deck.slides.map(slide => [slide.id, [expect.stringMatching(/^[0-9a-f]{64}$/)]])) })
    expect((await callTool(token, 'get_lecture', { lectureId })).body.lecture.narration).toEqual(prepared.body.narration)
    expect(await env.DB.prepare("SELECT agent_name FROM manager_audit WHERE action = 'lecture.narration_prepared' AND target_id = ?").bind(lectureId).first('agent_name'))
      .toBe('Study Agent')
  })

  it('keeps a lecture\'s recording when an agent saves its details', async () => {
    const { staff, lectureId, lectureDetails, author: staffAuthor } = await learningFixture()
    const media = { id: newId(), contentType: 'audio/mpeg', durationMs: 60_000, cues: [{ startMs: 0, endMs: 10_000, text: 'Welcome to the method.' }] }
    await sql("UPDATE learning_lectures SET draft = json_set(draft, '$.media', json(?)) WHERE id = ?", JSON.stringify(media), lectureId)
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)
    const { lecture: draft } = (await callTool(token, 'get_lecture', { lectureId })).body
    const saved = await callTool(token, 'save_lecture', { ...lectureDetails, lectureId, title: 'Renamed by an agent', revision: draft.revision })
    expect(saved.isError).toBe(false)
    const { lecture } = await json(await staffAuthor(`/lectures/${lectureId}`))
    expect(lecture).toMatchObject({ title: 'Renamed by an agent', media })
  })

  it('acts within the account\'s own permissions: a learner proposes only their own learning', async () => {
    const { practice, readers } = await learningFixture()
    const creator = await signedIn('agent-creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const { token } = await connectAgent(creator.cookie, 'learning:author')
    await initialize(token)
    const own = await callTool(token, 'create_learning', { collectionId: practice.collection, title: 'My plan', description: '', owned: true, references: [] })
    expect(own).toMatchObject({ isError: false })
    expect((await callTool(token, 'get_learning', { learningId: own.body.learning.id })).body.workspace.learning).toMatchObject({ owned: true, publishedRevision: 0 })
    expect(await callTool(token, 'create_learning', { collectionId: practice.collection, title: 'Staff course', description: '', owned: false, references: [] }))
      .toEqual({ isError: true, body: { error: 'not_found' } })
  })
})

describe('agents propose, people publish', () => {
  it('opens to agents exactly the routes the tools call, at the access each needs', async () => {
    const { staff, learningId, lectureId, sourceCollection } = await learningFixture()
    const { token } = await agentSession(staff, 'learning:author')
    expect((await asAgent(token, `/learning/authoring/learnings/${learningId}`)).status).toBe(200)
    expect((await asAgent(token, '/learning')).status).toBe(200)
    const closed: [string, string, unknown?][] = [
      [`/learning/authoring/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }],
      [`/learning/authoring/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 1 }],
      [`/learning/authoring/lectures/${lectureId}`, 'DELETE'],
      [`/learning/authoring/lectures/${lectureId}/media?revision=1`, 'DELETE'],
      [`/learning/authoring/lectures/${lectureId}/canvas`, 'PUT', { revision: 1, items: [] }],
      [`/learning/authoring/learnings/${learningId}/guide/preview`, 'POST', { guide: 'Be brief.', question: 'Why?' }],
      [`/learning/learnings/${learningId}`, 'GET'],
      [`/learning/learnings/${learningId}/sessions`, 'GET'],
      [`/manager/collections/${sourceCollection}/resources`, 'GET'],
      ['/manager/workspace', 'GET'],
      ['/account/agents', 'GET'],
      ['/account/preferences', 'PUT', { saveAiConversations: false }],
      ['/practice/attempts', 'GET'],
    ]
    for (const [path, method, body] of closed) expect([path, method, (await asAgent(token, path, method, body)).status]).toEqual([path, method, 403])
    // The session endpoint shows only a browser's own session.
    expect((await json(await asAgent(token, '/auth/session'))).account).toBeNull()

    // Reading access reads and writes nothing.
    const reader = await agentSession(staff, 'learning:read')
    expect((await asAgent(reader.token, `/learning/authoring/lectures/${lectureId}/deck`, 'PUT', { revision: 2, deck: simpleDeck() })).status).toBe(403)
    expect((await asAgent(reader.token, `/learning/authoring/lectures/${lectureId}/images`, 'POST', { prompt: 'A diagram' })).status).toBe(403)
    expect((await asAgent(reader.token, `/learning/authoring/learnings/${learningId}`)).status).toBe(200)
    expect((await asAgent(reader.token, `/learning/authoring/learnings/${learningId}`, 'PUT',
      { title: 'Renamed', description: '', references: [], revision: 0 })).status).toBe(403)
  })
})

describe('agent connections over time', () => {
  it('lists connected agents in a browser, and disconnecting one ends its access', async () => {
    const me = await signedIn('connected-owner', { permissions: ['learning.view'] })
    const { token } = await connectAgent(me.cookie, 'learning:read', 'Revocable Agent')
    await initialize(token)
    expect((await callTool(token, 'list_learnings', {})).isError).toBe(false)

    const { agents } = await json(await call(`${api}/account/agents`, { cookie: me.cookie }))
    expect(agents).toEqual([{ id: expect.any(String), clientName: 'Revocable Agent', redirectHost: 'agent.example', access: 'learning:read', createdAt: expect.any(Number) }])
    const other = await signedIn('other-person', { permissions: ['learning.view'] })
    expect((await call(`${api}/account/agents/${agents[0].id}`, { cookie: other.cookie, method: 'DELETE' })).status).toBe(404)
    expect((await call(`${api}/account/agents/${agents[0].id}`, { cookie: me.cookie, method: 'DELETE' })).status).toBe(204)
    expect((await json(await call(`${api}/account/agents`, { cookie: me.cookie }))).agents).toEqual([])
    expect((await mcp(token, 'tools/list')).status).toBe(401)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND agent_id IS NOT NULL').bind(me.id).first('count')).toBe(0)
    expect((await agentAudits(me.id)).map(event => event.action)).toEqual(['agent.connected', 'agent.disconnected'])
  })

  it('ends an agent\'s connection with its session, however the session ends', async () => {
    const staff = await owner('agent-staff')
    const expiring = await signedIn('expiring-owner', { permissions: ['learning.view'] })
    const expired = await connectAgent(expiring.cookie, 'learning:read')
    await initialize(expired.token)
    await sql('UPDATE sessions SET expires_at = ? WHERE user_id = ? AND agent_id IS NOT NULL', Date.now() - 1, expiring.id)
    await expectInvalidToken(expired.token)
    expect((await json(await call(`${api}/account/agents`, { cookie: expiring.cookie }))).agents).toEqual([])

    const revoked = await signedIn('revoked-owner', { permissions: ['learning.view'] })
    const { token } = await connectAgent(revoked.cookie, 'learning:read')
    await expectStatus(manage(staff.cookie, `/accounts/${revoked.id}/sessions`, 'DELETE'), 204)
    await expectInvalidToken(token)

    const suspended = await signedIn('suspended-owner', { permissions: ['learning.view'] })
    const suspendedAgent = await connectAgent(suspended.cookie, 'learning:read')
    await sql('UPDATE users SET disabled_at = ? WHERE id = ?', Date.now(), suspended.id)
    await expectInvalidToken(suspendedAgent.token)
  })

  it('limits the agents one account connects, counting only live ones', async () => {
    const busy = await signedIn('busy-owner', { permissions: ['learning.view'] })
    for (let index = 1; index < agentLimits.connections; index++) await agentSession(busy, 'learning:read')
    const stale = await agentSession(busy, 'learning:read', Date.now() - 1)
    expect(stale.agentId).toBeTruthy()
    await connectAgent(busy.cookie, 'learning:read', 'The last one')
    const { challenge } = await pkce()
    const page = await openConsent(busy.cookie, authorizePath(await registerClient('One too many'), challenge, 'learning:read'))
    expect(await json(await answerConsent(page.cookie, page.handle, 'allow'), 409)).toEqual({ error: 'agent_limit' })
    // The refusal leaves the request open: denying it then tells the agent.
    const denied = new URL((await json(await answerConsent(page.cookie, page.handle, 'deny'))).redirectTo)
    expect([denied.searchParams.get('error'), denied.searchParams.get('state')]).toEqual(['access_denied', 'agent-state'])
  })
})

describe('agent session trust', () => {
  it('accepts an agent session only from the MCP server\'s own requests, and never mixes the two kinds of session', async () => {
    const me = await signedIn('trusting-owner', { permissions: ['learning.view'] })
    const { token } = await agentSession(me, 'learning:read')
    expect((await asAgent(token, '/learning')).status).toBe(200)
    // From outside, the site strips the header: the request is anonymous.
    expect((await rawCall(`${api}/learning`, { headers: { [AGENT_SESSION_HEADER]: token } })).status).toBe(401)
    // An agent's token is not a browser session, and a browser's is not an agent's.
    const cookieName = me.cookie.split('=')[0]
    expect((await call(`${api}/learning`, { cookie: `${cookieName}=${token}` })).status).toBe(401)
    expect((await json(await call(`${api}/auth/session`, { cookie: `${cookieName}=${token}` }))).account).toBeNull()
    expect((await asAgent(me.token, '/learning')).status).toBe(401)
    expect(Object.keys(await account(me.cookie))).not.toContain('agentAccess')
  })
})
