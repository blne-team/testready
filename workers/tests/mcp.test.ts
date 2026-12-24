import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { agentLimits, agentRequestLimits, newId, sectionBatches, type AgentAccess, type MaterialSection, dayMs, minuteMs } from '@testready/shared'
import { AGENT_SESSION_HEADER } from '../src/platform/agent-endpoints'
import { mcpHandler } from '../src/mcp/server'
import { account, api, call, expectStatus, json, manage, origin, rawCall, sessionToken, streamStatus } from './helpers/api'
import { browserDouble } from './helpers/browser'
import { longSections } from './helpers/materials'
import { tutorImage } from './helpers/tutor'
import { digest } from '../src/platform/digest'
import { grant, owner, signedIn, sql, type TestAccount } from './helpers/fixtures'
import { draftLecture, learningFixture, lectureFixture, sourceText } from './helpers/learning'
import { lessonAnimation, lessonImage, lottie, sampleLesson, firstPage, lessonSave } from './helpers/lessons'
import { imageProvider } from './helpers/image-provider'
import {
  answerConsent, authorizePath, callTool, connectAgent, connectRequest, exchangeCode, initialize, mcp, openConsent, pkce, redirectUri, refreshTokens, registerClient,
} from './helpers/agents'

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const readTools = ['list_learnings', 'list_collection_learnings', 'get_learning', 'read_sections', 'list_questions', 'get_lecture',
  'list_collection_materials', 'read_material', 'check_lesson', 'view_page', 'lesson_guide']
const authorTools = ['create_learning', 'save_module', 'create_lecture', 'save_lecture', 'order_syllabus', 'write_lesson', 'generate_lesson_image',
  'prepare_narration', 'save_material', 'add_own_material', 'write_material_sections', 'upload_lesson_image', 'upload_lesson_animation']

/**
 * An agent session for `who`, recorded directly, with a token the test knows. Agents only ever get this token inside the
 * OAuth library's encrypted props, so the route-level checks are exercised by calling the application Worker as the MCP
 * server does.
 */
async function agentSession(who: TestAccount, access: AgentAccess, expiresAt = Date.now() + dayMs) {
  const agentId = newId()
  const token = `agent-${newId()}`
  await sql(`INSERT INTO sessions (token_digest, user_id, expires_at, agent_id, agent_client_name, agent_redirect_host, agent_access, agent_created_at)
    VALUES (?, ?, ?, ?, 'Direct agent', 'agent.example', ?, ?)`, await digest(token), who.id, expiresAt, agentId, access, Date.now())
  return { agentId, token }
}

/** A request to the application Worker as the MCP server makes it, carrying `token` in the agent session header. */
function asAgent(token: string, path: string, method = 'GET', body?: unknown) {
  return env.APP.fetch(new Request(`${origin}${api}${path}`, {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', [AGENT_SESSION_HEADER]: token },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
}

/**
 * Writes `sections` into the save `save` of material `materialId` through MCP, in the batches the editor sends them in
 * (`learningId` for an own material); answers each batch's tool result.
 */
async function writeSectionsAsAgent(token: string, materialId: string, save: string, sections: MaterialSection[], learningId?: string) {
  const batches = sectionBatches(sections)
  const results = []
  let from = 0
  for (const [index, batch] of batches.entries()) {
    results.push(await callTool(token, 'write_material_sections', { materialId, learningId, save, from, sections: batch, last: index === batches.length - 1 }))
    from += batch.length
  }
  return results
}

/** Every section of material `materialId` at `revision`, read through MCP a page at a time; answers the pages read. */
async function readMaterialAsAgent(token: string, materialId: string, revision: number) {
  const pages = []
  for (let from: number | null = 0; from !== null;) {
    const page = await callTool(token, 'read_material', { materialId, revision, ...from > 0 && { from } })
    expect(page.isError).toBe(false)
    pages.push(page.body)
    from = page.body.next
  }
  return pages
}

/** The lesson a `get_lecture` call answers whose first page of pages holds every page: its header with those pages. */
const lessonRead = ({ body }: { body: { lecture: { lesson: object }; lesson: { pages: unknown[]; nextCursor: string | null } } }) => {
  expect(body.lesson.nextCursor).toBeNull()
  return { ...body.lecture.lesson, pages: body.lesson.pages }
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
  it('never shows an agent the account\'s tutor conversations', async () => {
    const { reader, learningId, author } = await learningFixture()
    await expectStatus(author(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const conversation = newId()
    await sql(`INSERT INTO tutor_conversations (id, user_id, kind, learning_id, title, updated_at) VALUES (?, ?, 'learning', ?, 'A private chat', ?)`,
      conversation, reader.id, learningId, Date.now())
    const recent = '/tutor/conversations/recent?kind=learning'
    expect((await json(await call(`/api/v1${recent}`, { cookie: reader.cookie }))).conversations).toHaveLength(1)
    const { token } = await agentSession(reader, 'learning:read')
    // The learnings an agent lists are the person's, as the person sees them; the conversations are never the agent's.
    expect(await json(await asAgent(token, '/learning'))).toEqual(await json(await call('/api/v1/learning', { cookie: reader.cookie })))
    expect((await asAgent(token, recent)).status).toBe(403)
    expect((await asAgent(token, `/tutor/conversations/${conversation}`)).status).toBe(403)
  })

  it('reads the account\'s learnings and sources, and proposes drafts with the account\'s own permissions', async () => {
    const { staff, practice, learningId, lectureId, reference } = await learningFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    const init = await initialize(token)
    expect(init.data.result.serverInfo.name).toBe('TestReady')
    const tools = (await mcp(token, 'tools/list')).data.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[]
    expect(tools.map(tool => tool.name).sort()).toEqual([...readTools, ...authorTools].sort())
    // The tools that replace a lecture's lesson or a material's draft say so.
    expect(tools.filter(tool => tool.annotations.destructiveHint).map(tool => tool.name).sort()).toEqual(['save_material', 'write_lesson'])
    expect(tools.filter(tool => tool.annotations.readOnlyHint).map(tool => tool.name).sort()).toEqual([...readTools].sort())

    expect((await callTool(token, 'list_learnings', {})).body).toMatchObject({ learnings: expect.any(Array), collections: expect.any(Array) })
    expect((await callTool(token, 'list_collection_learnings', { collectionId: practice.collection })).body.learnings)
      .toEqual([expect.objectContaining({ id: learningId, title: 'Foundations' })])
    const { workspace } = (await callTool(token, 'get_learning', { learningId })).body
    expect(workspace.learning).toMatchObject({ id: learningId, owned: false })
    const sections = (await callTool(token, 'read_sections', { learningId, sections: [reference] })).body.sections
    expect(sections).toEqual([expect.objectContaining({ ...reference, text: sourceText, locator: 'Page 2' })])
    expect((await callTool(token, 'list_questions', { learningId, slug: practice.slug, version: 1 })).body.questions)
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
      objectives: 'Explain the method.', references: [], practice: null })
    expect(lecture.body.lecture).toMatchObject({ title: 'First lecture', position: 1, revision: 0 })
    // The tool's arguments are the route's contract: a field it does not name is refused.
    expect((await mcp(token, 'tools/call', { name: 'create_lecture', arguments: { learningId: created.id, moduleId: module.id, title: 'Unknown field',
      objectives: '', references: [], practice: null, summary: 'Not a lecture field' } })).data.result.isError).toBe(true)
    // The agent orders the syllabus in one change, at the revisions it read.
    const second = (await callTool(token, 'save_module', { learningId: created.id, title: 'Next', description: '', revision: null })).body.module
    const ordered = await callTool(token, 'order_syllabus', { learningId: created.id, modules: [
      { id: second.id, revision: 0, lectures: [{ id: lecture.body.lecture.id, revision: 0 }] }, { id: module.id, revision: 1, lectures: [] },
    ] })
    expect(ordered.body.lectures).toEqual([expect.objectContaining({ id: lecture.body.lecture.id, moduleId: second.id, position: 1, revision: 1 })])
    expect(ordered.body.modules.map((entry: { id: string }) => entry.id)).toEqual([second.id, module.id])

    const read = await callTool(token, 'get_lecture', { lectureId })
    const draft = read.body.lecture
    expect(lessonRead(read)).toEqual(sampleLesson())
    await grant(staff.id, 'images.generate')
    const art = await callTool(token, 'generate_lesson_image', { lectureId, prompt: 'Draw a single labelled winding.' })
    expect(art.isError).toBe(false)
    expect(imageProvider.prompts).toEqual(['Draw a single labelled winding.'])
    const lesson = sampleLesson(lessonImage(art.body.id))

    // An invalid lesson comes back with the path of each problem, and changes nothing.
    const invalid = structuredClone(lesson)
    firstPage(invalid).steps[0]!.ops.push({ op: 'emphasize', id: 'primary', mark: 'circle' })
    const invalidTool = await mcp(token, 'tools/call', { name: 'write_lesson', arguments: { lectureId, ...lessonSave(draft.revision, invalid) } })
    expect(invalidTool.data.result.isError).toBe(true)
    expect(invalidTool.data.result.content[0].text).toMatch(/"primary" is not on the board yet at pages\[0\]\.steps\[0\]\.ops\[1\]/)
    expect((await callTool(token, 'get_lecture', { lectureId })).body.lecture.revision).toBe(draft.revision)

    // A valid lesson saves, with what the checks find for the agent to fix.
    const crowded = structuredClone(lesson)
    firstPage(crowded).objects.at(-1)!.box = { x: 15, y: 12, width: 40, height: 40 }
    const written = await callTool(token, 'write_lesson', { lectureId, ...lessonSave(draft.revision, crowded) })
    expect(written).toEqual({ isError: false, body: { revision: draft.revision + 1, problems: [{ code: 'objects_overlap', page: 'p1', step: 's4', objects: ['primary', 'picture'], message: expect.any(String) }] } })
    expect(lessonRead(await callTool(token, 'get_lecture', { lectureId }))).toEqual(crowded)
    const fixed = await callTool(token, 'write_lesson', { lectureId, ...lessonSave(draft.revision + 1, lesson) })
    expect(fixed.body).toEqual({ revision: draft.revision + 2, problems: [] })
    expect(lessonRead(await callTool(token, 'get_lecture', { lectureId }))).toEqual(lesson)
    // A cursor reads the pages after the one it names, at the draft revision now.
    expect((await callTool(token, 'get_lecture', { lectureId, cursor: '0' })).body).toMatchObject({ revision: draft.revision + 2, pages: [], nextCursor: null })
    expect((await env.DB.prepare("SELECT agent_name FROM manager_audit WHERE action = 'lecture.lesson_written' AND target_id = ? ORDER BY rowid")
      .bind(lectureId).all()).results.map(row => row.agent_name)).toEqual([null, 'Study Agent', 'Study Agent'])
    // Its input schema is the lesson's own, described for the agent.
    const listed = tools.find(tool => tool.name === 'write_lesson')
    expect(JSON.stringify(listed)).toContain('"pages"')
    expect(JSON.stringify(listed)).toContain('"ask"')

    // A refused request comes back as a tool error carrying the API's error.
    expect(await callTool(token, 'get_learning', { learningId: newId() })).toEqual({ isError: true, body: { error: 'not_found' } })
    expect(await callTool(token, 'write_lesson', { lectureId, ...lessonSave(0, lesson) })).toEqual({ isError: true, body: { error: 'management_conflict' } })
  })

  it('prepares a lecture\'s narration for an authoring agent', async () => {
    const { staff, lectureId, revision } = await lectureFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)
    const prepared = await callTool(token, 'prepare_narration', { lectureId })
    expect(prepared.isError).toBe(false)
    const clip = expect.stringMatching(/^[0-9a-f]{64}$/)
    expect(prepared.body).toEqual({ revision, narration: { s1: { clips: [clip] }, s2: { clips: [clip] } }, remaining: 0 })
    expect((await callTool(token, 'get_lecture', { lectureId })).body.lesson.narration).toEqual(prepared.body.narration)
    expect(await env.DB.prepare("SELECT agent_name FROM manager_audit WHERE action = 'lecture.narration_prepared' AND target_id = ?").bind(lectureId).first('agent_name'))
      .toBe('Study Agent')
  })

  it('keeps a lecture\'s lesson when an agent saves its details', async () => {
    const { staff, lectureId, lectureDetails, lesson, author: staffAuthor } = await lectureFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)
    const { lecture: draft } = (await callTool(token, 'get_lecture', { lectureId })).body
    const saved = await callTool(token, 'save_lecture', { ...lectureDetails, lectureId, title: 'Renamed by an agent', revision: draft.revision })
    expect(saved.isError).toBe(false)
    expect(await draftLecture(staffAuthor, lectureId)).toMatchObject({ title: 'Renamed by an agent', lesson })
  })

  it('brings a collection\'s material in batches, reads it back, and uploads an author\'s own image', async () => {
    const { staff, practice, lectureId, revision } = await learningFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)

    // A material too long for one request: its details, then its sections in three batches, as the editor saves it.
    const sections = longSections(3, 10_000)
    expect(sectionBatches(sections)).toHaveLength(3)
    const details = { collectionId: practice.collection, title: 'Agent notes', edition: '', sourceUrl: '', practiceSetIds: [practice.slug], file: null }
    const begun = await callTool(token, 'save_material', { ...details, revision: null })
    expect(begun).toEqual({ isError: false, body: { materialId: expect.any(String), revision: 0, save: expect.any(String) } })
    const { materialId, save } = begun.body
    const first = { materialId, save, from: 0, sections: [sections[0]], last: false }
    expect(await callTool(token, 'write_material_sections', first)).toEqual({ isError: false, body: { written: 1 } })
    // A batch sent again answers as before; one that does not follow the sections written changes nothing.
    expect(await callTool(token, 'write_material_sections', first)).toEqual({ isError: false, body: { written: 1 } })
    expect(await callTool(token, 'write_material_sections', { materialId, save, from: 2, sections: [sections[2]], last: true }))
      .toEqual({ isError: true, body: { error: 'material_save_changed' } })
    expect(await callTool(token, 'write_material_sections', { materialId, save, from: 1, sections: [sections[1]], last: false }))
      .toEqual({ isError: false, body: { written: 2 } })
    const done = await callTool(token, 'write_material_sections', { materialId, save, from: 2, sections: [sections[2]], last: true })
    expect(done).toEqual({ isError: false, body: { material: expect.objectContaining({ id: materialId, title: 'Agent notes', revision: 0, publishedRevision: null }) } })
    expect(await env.DB.prepare("SELECT agent_name FROM manager_audit WHERE action = 'material.created' AND target_id = ?").bind(materialId).first('agent_name'))
      .toBe('Study Agent')

    // The draft is listed with its revision, and reads back, page by page as the read pages it, as written.
    const listed = (await callTool(token, 'list_collection_materials', { collectionId: practice.collection })).body
    expect(listed.materials).toContainEqual(expect.objectContaining({ id: materialId, revision: 0, publishedRevision: null }))
    expect(listed.banks).toContainEqual(expect.objectContaining({ slug: practice.slug }))
    const pages = await readMaterialAsAgent(token, materialId, 0)
    const { collectionId: _collection, ...read } = details
    expect(pages[0].material).toEqual({ ...read, id: materialId, revision: 0, own: false })
    expect(pages.flatMap(page => page.sections)).toEqual(sections)

    // Saving the draft again replaces its sections, at the revision it was read at.
    expect(await callTool(token, 'save_material', { ...details, materialId, revision: 1 })).toEqual({ isError: true, body: { error: 'management_conflict' } })
    const again = await callTool(token, 'save_material', { ...details, materialId, title: 'Agent notes, revised', revision: 0 })
    expect(again.body).toEqual({ materialId, revision: 1, save: expect.any(String) })
    expect((await writeSectionsAsAgent(token, materialId, again.body.save, [sections[1]!])).at(-1)!.body.material).toMatchObject({ revision: 1 })
    expect((await readMaterialAsAgent(token, materialId, 1)).flatMap(page => page.sections)).toEqual([sections[1]])

    // An image the author has, sent inline: stored as the editor's upload is, and shown by the lesson.
    const image = await callTool(token, 'upload_lesson_image', { lectureId, image: tutorImage.split(',')[1] })
    expect(image).toEqual({ isError: false, body: { id: expect.any(String) } })
    const lesson = sampleLesson(lessonImage(image.body.id))
    expect((await callTool(token, 'write_lesson', { lectureId, ...lessonSave(revision, lesson) })).isError).toBe(false)
    expect(lessonRead(await callTool(token, 'get_lecture', { lectureId }))).toEqual(lesson)
    expect(await env.DB.prepare("SELECT agent_name FROM manager_audit WHERE action = 'lecture.media_uploaded' AND target_id = ?").bind(lectureId).first('agent_name'))
      .toBe('Study Agent')
    // Bytes of another format, an image past what one MCP request decodes, and a request past its bound are refused by name.
    expect(await callTool(token, 'upload_lesson_image', { lectureId, image: btoa('Not an image, only words.') }))
      .toEqual({ isError: true, body: { error: 'invalid_request' } })
    const large = new Uint8Array(agentRequestLimits.imageBytes + 1)
    large.set(Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0)))
    expect(await callTool(token, 'upload_lesson_image', { lectureId, image: btoa(Array.from(large, byte => String.fromCharCode(byte)).join('')) }))
      .toEqual({ isError: true, body: { error: 'agent_file_too_large', maxBytes: agentRequestLimits.imageBytes } })
    const tooLarge = await mcp(token, 'tools/call', { name: 'upload_lesson_image', arguments: { lectureId, image: 'A'.repeat(agentRequestLimits.requestBytes) } })
    expect([tooLarge.status, JSON.parse(tooLarge.text)]).toEqual([413, { error: 'agent_request_too_large', maxBytes: agentRequestLimits.requestBytes }])

    // A Lottie animation the author has, sent as its JSON: stored as a lecture file for animation objects.
    const animation = await callTool(token, 'upload_lesson_animation', { lectureId, animation: JSON.parse(new TextDecoder().decode(lottie)) })
    expect(animation).toEqual({ isError: false, body: { id: expect.any(String) } })
    const animated = sampleLesson(lessonAnimation(animation.body.id))
    const next = (await callTool(token, 'get_lecture', { lectureId })).body.lecture.revision
    expect((await callTool(token, 'write_lesson', { lectureId, ...lessonSave(next, animated) })).isError).toBe(false)
    // An animation that would load an image from elsewhere is not one a lesson plays.
    const fetching = { ...JSON.parse(new TextDecoder().decode(lottie)), assets: [{ id: 'img', u: 'images/', p: 'img.png', e: 0 }] }
    const refused = await mcp(token, 'tools/call', { name: 'upload_lesson_animation', arguments: { lectureId, animation: fetching } })
    expect(refused.data.result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/Lottie animation/) }] })
  })

  it('adds a material of the person\'s own to their learning, which no one else reads, and leaves a collection\'s to its staff', async () => {
    const { practice, readers, peer } = await learningFixture()
    const creator = await signedIn('agent-material-owner', { permissions: ['learning.view', 'learning.create', 'learning.boards'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const { token } = await connectAgent(creator.cookie, 'learning:author')
    await initialize(token)
    const own = (await callTool(token, 'create_learning', { collectionId: practice.collection, title: 'My plan', description: '', owned: true, references: [] })).body.learning

    // Without content rights on the collection, its materials are not the agent's to save or list.
    expect(await callTool(token, 'save_material', { collectionId: practice.collection, revision: null, title: 'Not mine', edition: '', sourceUrl: '',
      practiceSetIds: [], file: null })).toEqual({ isError: true, body: { error: 'not_allowed' } })
    expect(await callTool(token, 'list_collection_materials', { collectionId: practice.collection })).toEqual({ isError: true, body: { error: 'not_allowed' } })

    const begun = await callTool(token, 'add_own_material', { learningId: own.id, title: 'My notes' })
    expect(begun.body).toEqual({ materialId: expect.any(String), revision: 0, save: expect.any(String) })
    const { materialId, save } = begun.body
    const sections = longSections(3, 10_000, 'Note')
    const written = await writeSectionsAsAgent(token, materialId, save, sections, own.id)
    expect(written.map(result => result.body)).toEqual([{ written: 1 }, { written: 2 }, { material: { id: materialId, title: 'My notes', file: null } }])
    const pages = await readMaterialAsAgent(token, materialId, 0)
    expect(pages[0].material).toMatchObject({ id: materialId, title: 'My notes', own: true, file: null })
    expect(pages.flatMap(page => page.sections)).toEqual(sections)
    // An own material is added once and never changes.
    expect(await callTool(token, 'add_own_material', { learningId: own.id, materialId, title: 'Renamed' }))
      .toEqual({ isError: true, body: { error: 'material_save_changed' } })
    // Another person's agent reads none of it.
    const other = await agentSession(peer, 'learning:author')
    expect((await asAgent(other.token, `/catalog/materials/${materialId}/revisions/0`)).status).toBe(404)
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
    const { staff, learningId, lectureId, sourceCollection, materialId } = await learningFixture()
    const { token } = await agentSession(staff, 'learning:author')
    expect((await asAgent(token, `/learning/authoring/learnings/${learningId}`)).status).toBe(200)
    expect((await asAgent(token, '/learning')).status).toBe(200)
    const closed: [string, string, unknown?][] = [
      [`/learning/authoring/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }],
      [`/learning/authoring/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 1 }],
      [`/learning/authoring/lectures/${lectureId}`, 'DELETE'],
      [`/learning/learnings/${learningId}/boards/${newId()}`, 'PUT', { lectureId }],
      ['/tutor/trials', 'POST', { guide: { learningId, instructions: 'Be brief.' }, question: 'Why?', locale: 'en' }],
      ['/tutor/conversations/recent?kind=learning', 'GET'],
      ['/account/export', 'GET'],
      [`/learning/learnings/${learningId}`, 'GET'],
      [`/tutor/conversations?kind=learning&learningId=${learningId}`, 'GET'],
      [`/tutor/conversations/${newId()}/turns`, 'POST', { kind: 'learning', previous: 0, submissionId: newId(), question: 'Why?', locale: 'en' }],
      [`/manager/collections/${sourceCollection}/practice-sets`, 'GET'],
      ['/manager/workspace', 'GET'],
      ['/account/sign-in-methods', 'GET'],
      ['/account/preferences', 'PUT', { saveAiConversations: false }],
      ['/practice/attempts', 'GET'],
      // Agents send materials' text; people upload originals, publish materials and remove their own.
      [`/manager/materials/${materialId}`, 'PATCH', { action: 'publish', revision: 0 }],
      [`/manager/materials/${materialId}`, 'GET'],
      [`/manager/collections/${sourceCollection}/material-files/${newId()}/uploads`, 'POST', { name: 'a.pdf', type: 'application/pdf', bytes: 10 }],
      [`/learning/learnings/${learningId}/material-files/${newId()}/uploads`, 'POST', { name: 'a.pdf', type: 'application/pdf', bytes: 10 }],
      [`/learning/learnings/${learningId}/materials/${newId()}`, 'DELETE'],
    ]
    for (const [path, method, body] of closed) expect([path, method, (await asAgent(token, path, method, body)).status]).toEqual([path, method, 403])
    // The session endpoint shows only a browser's own session.
    expect((await json(await asAgent(token, '/auth/session'))).account).toBeNull()

    // Reading access reads and writes nothing.
    const reader = await agentSession(staff, 'learning:read')
    expect((await asAgent(reader.token, `/learning/authoring/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, sampleLesson()))).status).toBe(403)
    expect((await asAgent(reader.token, `/learning/authoring/lectures/${lectureId}/media`, 'POST', { prompt: 'A diagram' })).status).toBe(403)
    expect((await asAgent(reader.token, `/learning/authoring/lectures/${lectureId}/media/${newId()}`, 'PUT')).status).toBe(403)
    expect((await asAgent(reader.token, `/manager/materials/${newId()}`, 'PUT', { collectionId: sourceCollection, revision: null, title: 'Notes',
      edition: '', sourceUrl: '', practiceSetIds: [], file: null })).status).toBe(403)
    expect((await asAgent(reader.token, `/manager/materials/${materialId}/sections`, 'PUT', { save: newId(), from: 0, sections: [], last: true })).status).toBe(403)
    expect((await asAgent(reader.token, `/learning/learnings/${learningId}/materials/${newId()}`, 'PUT', { title: 'Mine', file: null })).status).toBe(403)
    expect((await asAgent(reader.token, `/catalog/materials/${materialId}/revisions/0`)).status).toBe(200)
    expect((await asAgent(reader.token, `/learning/authoring/learnings/${learningId}`)).status).toBe(200)
    expect((await asAgent(reader.token, `/learning/authoring/learnings/${learningId}`, 'PUT',
      { title: 'Renamed', description: '', references: [], revision: 0 })).status).toBe(403)
  })

  it('sends every tool\'s request to a route the application Worker serves', async () => {
    const { token } = await agentSession(await owner(), 'learning:author')
    // The MCP server in front of a stand-in application that records each request a tool makes.
    const requests: { method: string; url: string }[] = []
    const handler = mcpHandler(request => {
      requests.push({ method: request.method, url: request.url })
      return Response.json({})
    })
    const rpc = async (method: string, params: object = {}) => {
      const response = await handler.fetch(new Request(`${origin}${api}/mcp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }), env, { props: { sessionToken: token }, waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext)
      const text = await response.text()
      expect(response.status, text).toBe(200)
      return JSON.parse(text.split('\n').find(line => line.startsWith('data: '))?.slice(6) ?? text).result
    }
    const page = 'p1'
    const lecture = { learningId: newId(), title: 'Lecture', objectives: '', references: [], practice: null }
    const material = { collectionId: newId(), revision: null, title: 'Notes', edition: '', sourceUrl: '', practiceSetIds: [], file: null }
    const batch = { materialId: newId(), save: newId(), from: 0, sections: [{ id: newId(), locator: 'p. 1', text: 'Text', format: 'plain' }], last: true }
    // Each tool with arguments that take each way its request is built.
    const calls: [string, object][] = [
      ['list_learnings', {}], ['list_learnings', { cursor: 'next' }],
      ['list_collection_learnings', { collectionId: newId() }], ['list_collection_learnings', { collectionId: newId(), cursor: 'next' }],
      ['get_learning', { learningId: newId() }],
      ['read_sections', { learningId: newId(), sections: [{ materialId: newId(), revision: 1, sectionId: newId() }] }],
      ['list_questions', { learningId: newId(), slug: newId(), version: 1 }],
      ['get_lecture', { lectureId: newId() }],
      ['list_collection_materials', { collectionId: newId() }],
      ['read_material', { materialId: newId(), revision: 1 }], ['read_material', { materialId: newId(), revision: 1, from: 2 }],
      ['create_learning', { title: 'Learning', description: '', references: [], collectionId: newId(), owned: false }],
      ['save_module', { learningId: newId(), title: 'Module', description: '', revision: null }],
      ['save_module', { moduleId: newId(), learningId: newId(), title: 'Module', description: '', revision: 0 }],
      ['create_lecture', { ...lecture, moduleId: newId() }],
      ['save_lecture', { ...lecture, lectureId: newId(), revision: 0 }],
      ['order_syllabus', { learningId: newId(), modules: [] }],
      ['write_lesson', { lectureId: newId(), revision: 0, lang: 'en', order: [page], pages: [] }],
      ['save_material', material], ['save_material', { ...material, materialId: newId(), revision: 0 }],
      ['add_own_material', { learningId: newId(), title: 'Mine' }], ['add_own_material', { learningId: newId(), materialId: newId(), title: 'Mine' }],
      ['write_material_sections', batch], ['write_material_sections', { ...batch, learningId: newId() }],
      ['upload_lesson_image', { lectureId: newId(), image: tutorImage.split(',')[1] }],
      ['upload_lesson_animation', { lectureId: newId(), animation: JSON.parse(new TextDecoder().decode(lottie)) }],
      ['generate_lesson_image', { lectureId: newId(), prompt: 'A diagram' }],
      ['prepare_narration', { lectureId: newId() }], ['check_lesson', { lectureId: newId() }], ['check_lesson', { lectureId: newId(), cursor: '3' }],
    ]
    // The guide makes no request, and a view several (`a lesson an agent looks at`, below).
    const listed = (await rpc('tools/list')).tools.map((tool: { name: string }) => tool.name).filter((name: string) => !['lesson_guide', 'view_page'].includes(name))
    expect([...new Set(calls.map(([name]) => name))].sort()).toEqual(listed.sort())
    for (const [name, args] of calls) {
      const result = await rpc('tools/call', { name, arguments: args })
      expect(result.isError, `${name}: ${JSON.stringify(result)}`).toBe(false)
    }
    expect(requests).toHaveLength(calls.length)
    // Unsigned, a route the application serves asks for a session; a path or method it does not serve is not found.
    for (const { method, url } of requests) {
      const response = await env.APP.fetch(new Request(url, { method, headers: { Origin: origin } }))
      expect([method, url, response.status]).toEqual([method, url, 401])
    }
    expect((await env.APP.fetch(new Request(`${origin}${api}/learning/authoring/lecture/${newId()}`, { headers: { Origin: origin } }))).status).toBe(404)
  })
})

describe('a lesson an agent looks at', () => {
  /** A view of page `page` of the lecture as the agent of `token` gets it: whether it failed, what it says, and its picture. */
  async function view(token: string, args: object) {
    const { data } = await mcp(token, 'tools/call', { name: 'view_page', arguments: args })
    const { isError, content: [said, picture] } = data.result as { isError?: boolean; content: { type: string; text: string; data: string; mimeType: string }[] }
    return { isError: !!isError, body: JSON.parse(said!.text), picture }
  }
  const lessonView = (cookie?: string, path = '') => rawCall(`${api}/lesson-view${path}`, { cookie })

  it('is one page of the draft, drawn by the site\'s own browser with a ticket that opens nothing else', async () => {
    const { staff, author: staffAuthor, lectureId, revision } = await lectureFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)
    await grant(staff.id, 'images.generate')
    const media = (await callTool(token, 'generate_lesson_image', { lectureId, prompt: 'One winding.' })).body.id as string
    const lesson = sampleLesson(lessonImage(media))
    lesson.pages.push({
      id: 'p2', regions: [{ id: 'more', kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: ['one', 'two'].map(id => ({ id, region: 'more', kind: 'heading' as const, text: `Part ${id}` })),
      steps: ['one', 'two'].map(id => ({ id: `show-${id}`, say: '', ops: [{ op: 'add' as const, id }] })),
    })
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)

    const seen = await view(token, { lectureId, page: 1 })
    expect(seen).toEqual({
      isError: false, picture: { type: 'image', mimeType: 'image/jpeg', data: btoa('picture') },
      body: { revision: revision + 1, page: 'p1', next: null, problems: [], frames: ['s1', 's2', 's3', 's4'].map((step, index) => ({ frame: index + 1, step, moment: 'end' })) },
    })
    const { url, cookies: [carried], selector } = browserDouble.taken.at(-1)!
    expect([url, selector]).toEqual([`${origin}/#/lesson-view`, '[data-lesson-view]'])
    expect(carried).toMatchObject({ url: origin, httpOnly: true, secure: true, sameSite: 'Strict' })
    const ticket = `${carried!.name}=${carried!.value}`
    // What the view page reads with the ticket: that page, and the lecture's files.
    const read = await json(await lessonView(ticket))
    expect(read.lesson).toEqual({ ...lesson, pages: [lesson.pages[0]] })
    expect((await lessonView(ticket, `/media/${media}`)).headers.get('Content-Type')).toMatch(/^image\//)
    expect(await streamStatus(lessonView(ticket, `/media/${newId()}`))).toBe(404)
    expect((await rawCall(`${api}/learning/authoring/lectures/${lectureId}`, { cookie: ticket })).status).toBe(401)
    // Without it, or with one this Worker did not seal, there is nothing to read.
    for (const cookie of [undefined, `${carried!.name}=AAAA.AAAA`]) expect((await lessonView(cookie)).status).toBe(404)

    expect((await view(token, { lectureId, page: 2, from: 1 })).body).toMatchObject({ page: 'p2', frames: [{ frame: 2, step: 'show-two' }] })
    expect(await view(token, { lectureId, page: 3 })).toMatchObject({ isError: true, body: { error: 'not_found' } })
    expect(await view(token, { lectureId: newId(), page: 1 })).toMatchObject({ isError: true, body: { error: 'not_found' } })

    // A ticket is soon past, and ends with the agent's connection.
    vi.setSystemTime(Date.now() + 3 * minuteMs)
    try {
      expect((await lessonView(ticket)).status).toBe(404)
    } finally {
      vi.useRealTimers()
    }
    await sql('DELETE FROM sessions WHERE user_id = ? AND agent_id IS NOT NULL', staff.id)
    expect((await lessonView(ticket)).status).toBe(404)
  })

  it('answers why there is no picture', async () => {
    const { staff, lectureId } = await lectureFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:author')
    await initialize(token)
    browserDouble.answerNext(429)
    expect(await view(token, { lectureId, page: 1 })).toMatchObject({ isError: true, body: { error: 'rate_limited' } })
    browserDouble.answerNext(500)
    expect(await view(token, { lectureId, page: 1 })).toMatchObject({ isError: true, body: { error: 'lesson_view_failed' } })
  })

  it('comes with a guide in topics, the first of which says how to work', async () => {
    const { staff } = await lectureFixture()
    const { token } = await connectAgent(staff.cookie, 'learning:read')
    await initialize(token)
    const guide = async (args: object) => (await mcp(token, 'tools/call', { name: 'lesson_guide', arguments: args })).data.result.content[0].text as string
    expect(await guide({})).toMatch(/^# Writing a lesson/)
    for (const topic of ['format', 'figures', 'motion', 'questions', 'review']) expect(await guide({ topic })).toMatch(/^# /)
  })
})

describe('agent connections over time', () => {
  it('lists connected agents in a browser, and disconnecting one ends its access', async () => {
    const me = await signedIn('connected-owner', { permissions: ['learning.view'] })
    const { token } = await connectAgent(me.cookie, 'learning:read', 'Revocable Agent')
    await initialize(token)
    expect((await callTool(token, 'list_learnings', {})).isError).toBe(false)

    const { agents } = await json(await call(`${api}/account/sign-in-methods`, { cookie: me.cookie }))
    expect(agents).toEqual([{ id: expect.any(String), clientName: 'Revocable Agent', redirectHost: 'agent.example', access: 'learning:read', createdAt: expect.any(Number) }])
    const other = await signedIn('other-person', { permissions: ['learning.view'] })
    expect((await call(`${api}/account/agents/${agents[0].id}`, { cookie: other.cookie, method: 'DELETE' })).status).toBe(404)
    expect((await call(`${api}/account/agents/${agents[0].id}`, { cookie: me.cookie, method: 'DELETE' })).status).toBe(204)
    expect((await json(await call(`${api}/account/sign-in-methods`, { cookie: me.cookie }))).agents).toEqual([])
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
    expect((await json(await call(`${api}/account/sign-in-methods`, { cookie: expiring.cookie }))).agents).toEqual([])

    const revoked = await signedIn('revoked-owner', { permissions: ['learning.view'] })
    const { token } = await connectAgent(revoked.cookie, 'learning:read')
    await expectStatus(manage(staff.cookie, `/accounts/${revoked.id}/sessions`, 'DELETE'), 204)
    await expectInvalidToken(token)

    const suspended = await signedIn('suspended-owner', { permissions: ['learning.view'] })
    const suspendedAgent = await connectAgent(suspended.cookie, 'learning:read')
    await sql("UPDATE users SET status = 'suspended' WHERE id = ?", suspended.id)
    await expectInvalidToken(suspendedAgent.token)
  })

  it('revokes an agent\'s OAuth grant wherever its session ends, so no refresh token outlives it', async () => {
    const staff = await owner('grant-staff')
    const person = (name: string) => signedIn(name, { permissions: ['learning.view'] })
    /** The status and error the token endpoint answers `agent`'s refresh token with. */
    const refreshed = async ({ clientId, tokens }: Awaited<ReturnType<typeof connectAgent>>) => {
      const response = await refreshTokens(clientId, tokens.refresh_token!)
      return [response.status, (await response.json() as { error?: string }).error]
    }
    const revoked = [400, 'invalid_grant']

    // Disconnecting one agent revokes its grant alone.
    const me = await person('grant-owner')
    const [kept, disconnected] = [await connectAgent(me.cookie, 'learning:read', 'Kept Agent'), await connectAgent(me.cookie, 'learning:read', 'Gone Agent')]
    const { agents } = await json(await call(`${api}/account/sign-in-methods`, { cookie: me.cookie }))
    const gone = agents.find((agent: { clientName: string }) => agent.clientName === 'Gone Agent')
    await expectStatus(call(`${api}/account/agents/${gone.id}`, { cookie: me.cookie, method: 'DELETE' }), 204)
    expect(await refreshed(disconnected)).toEqual(revoked)
    expect((await refreshed(kept))[0]).toBe(200)

    // Staff ending the account's sessions, suspending it, recovering it without its sign-in methods or deleting it revokes them all.
    const ends = [
      (id: string) => manage(staff.cookie, `/accounts/${id}/sessions`, 'DELETE'),
      (id: string) => manage(staff.cookie, `/accounts/${id}/status`, 'PUT', { suspended: true }),
      (id: string) => manage(staff.cookie, `/accounts/${id}/recovery`, 'POST', { removeSignInMethods: true }),
      (id: string) => manage(staff.cookie, `/accounts/${id}`, 'DELETE'),
    ]
    for (const [index, end] of ends.entries()) {
      const account = await person(`grant-account-${index}`)
      const agent = await connectAgent(account.cookie, 'learning:read')
      const response = await end(account.id)
      expect(response.status, String(index)).toBeLessThan(300)
      await response.arrayBuffer()
      expect(await refreshed(agent), String(index)).toEqual(revoked)
    }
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
    expect((await asAgent(sessionToken(me.cookie), '/learning')).status).toBe(401)
    expect(Object.keys(await account(me.cookie))).not.toContain('agentAccess')
  })
})
