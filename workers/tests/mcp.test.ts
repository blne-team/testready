import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import { agentLimits, agentRequestLimits, agentScope, newId, sectionBatches, type LessonPage, type MaterialSection, dayMs, minuteMs } from '@testready/shared'
import { AGENT_SESSION_HEADER } from '../src/platform/web/agent-endpoints'
import { mcpHandler } from '../src/mcp/server'
import { account, api, call, expectStatus, json, origin, sessionToken, streamStatus, upload } from './helpers/api'
import { citedMaterial, draftLecture, lectureFixture, offerMedia } from './helpers/authoring'
import { browserDouble } from './helpers/browser'
import { count, sql } from './helpers/fixtures'
import { longSections } from './helpers/materials'
import { choices, practising, publishExam, publishSet } from './helpers/practice'
import { firstPage, lessonAnimation, lessonImage, lottie, sampleLesson, lessonSave, pixel } from './helpers/lessons'
import { imageProvider } from './helpers/image-provider'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'
import {
  agentSession, answerConsent, asAgent, authorizePath, callTool, connectAgent, connectRequest, exchangeCode, initialize, mcp, openConsent, pkce, redirectUri, refreshTokens, registerClient,
} from './helpers/agents'

const readTools = ['list', 'open', 'checkpoint_questions', 'search_materials', 'read_material', 'guide', 'check_lesson', 'view_page']
const writeTools = ['save_course', 'save_learning', 'save_module', 'save_lecture', 'order_syllabus', 'write_lesson', 'correct_page', 'add_lesson_media', 'prepare_narration', 'save_material', 'write_material_sections',
  'save_practice_set', 'save_exam']
const sharedTools = ['publish', 'set_access', 'save_group', 'save_settings']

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

/** The lesson a `open` call answers whose first page of pages holds every page: its header with those pages. */
const lessonRead = ({ body }: { body: { lecture: { lesson: object }; lesson: { pages: unknown[]; nextCursor: string | null } } }) => {
  expect(body.lesson.nextCursor).toBeNull()
  return { ...body.lecture.lesson, pages: body.lesson.pages }
}

/** A role an agent is given at a place. */
const role = (scope: string, name: string, expiresAt: number | null = null) => ({ scope, role: name, expiresAt })
const listedTools = async (token: string) => ((await mcp(token, 'tools/list')).data.result.tools as { name: string }[]).map(tool => tool.name).sort()
const agentAudits = async (org: TestOrganization) => (await org.audited()).filter(entry => entry.action.startsWith('agent.'))
/** The agent each change to `target` recorded as `action` names, oldest first. */
const agentsOf = async (action: string, target: string) => (await env.DB.prepare('SELECT agent_name FROM audit_log WHERE action = ? AND target_id = ? ORDER BY id').bind(action, target)
  .all<{ agent_name: string | null }>()).results.map(row => row.agent_name)
const connectedAgents = async (cookie: string) => (await json(await call(`${api}/account/sign-in-methods`, { cookie }))).agents

/** The MCP endpoint refuses `token` as the OAuth library refuses an invalid one, so the client connects again. */
async function expectInvalidToken(token: string) {
  const refused = await mcp(token, 'tools/list')
  expect(refused.status).toBe(401)
  expect(refused.headers.get('WWW-Authenticate')).toContain('error="invalid_token"')
}

describe('agent discovery', () => {
  it('publishes the authorization server and the MCP resource, and challenges a request without a token', async () => {
    const server = await json(await call('/.well-known/oauth-authorization-server'))
    expect(server).toMatchObject({
      issuer: origin, authorization_endpoint: `${origin}${api}/oauth/authorize`, token_endpoint: `${origin}${api}/oauth/token`,
      registration_endpoint: `${origin}${api}/oauth/register`, code_challenge_methods_supported: ['S256'],
    })
    expect(server.scopes_supported).toEqual([agentScope])
    // The person picks the access on the consent page, so the resource requires no narrower scope up front.
    const resource = await json(await call(`/.well-known/oauth-protected-resource${api}/mcp`))
    expect(resource).toMatchObject({ resource: `${origin}${api}/mcp`, authorization_servers: [origin] })
    expect(resource.scopes_supported ?? []).not.toEqual([agentScope])
    const anonymous = await mcp(undefined, 'initialize')
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('WWW-Authenticate')).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource${api}/mcp"`)
  })
})

describe('connecting an agent', () => {
  it('sends the person to the app to consent, and issues tokens bound to an agent session in one organization', async () => {
    const [here, there, elsewhere] = [await organization('Here'), await organization('There'), await organization('Elsewhere')]
    const me = await here.member('agent-owner', 'learner')
    const other = await there.member('agent-owner', 'learner')
    const cookie0 = other.cookie
    const clientId = await registerClient()
    const { verifier, challenge } = await pkce()
    const path = authorizePath(clientId, challenge)

    // The authorization endpoint hands the request to the app's connect page, which signs the person in first.
    expect(await connectRequest(path)).toBe(path.split('?')[1])
    expect(await json(await call(`${api}/oauth/consent?${path.split('?')[1]}`), 401)).toEqual({ error: 'sign_in_required' })

    const { consent, response, cookie, handle } = await openConsent(cookie0, path)
    expect(consent).toEqual({ handle: expect.any(String), client: { name: 'Study Agent', redirectHost: 'agent.example', loopback: false },
      organizations: [{ id: here.id, name: 'Here' }, { id: there.id, name: 'There' }] })
    expect(response.headers.get('Cache-Control')).toBe('no-store')

    // The handle works only in the browser that opened consent, and only for an organization they are in, which does not use it up.
    const allowed = { organization: here.id, roles: null }
    expect(await json(await answerConsent(cookie0, handle, allowed), 400)).toEqual({ error: 'agent_request_invalid' })
    expect(await json(await answerConsent(cookie, handle, { ...allowed, organization: elsewhere.id }), 404)).toEqual({ error: 'not_found' })
    const approved = await json(await answerConsent(cookie, handle, allowed))
    const back = new URL(approved.redirectTo)
    expect(back.origin + back.pathname).toBe(redirectUri)
    expect(back.searchParams.get('state')).toBe('agent-state')
    expect(back.searchParams.get('iss')).toBe(origin)
    expect(await json(await answerConsent(cookie, handle, allowed), 400)).toEqual({ error: 'agent_request_invalid' })

    const code = back.searchParams.get('code')!
    expect((await env.SITE.fetch(new Request(`${origin}${api}/oauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: 'a'.repeat(43) }),
    }))).status).toBe(400)
    const tokens = await exchangeCode(clientId, code, verifier)
    expect(tokens.scope).toBe(agentScope)

    const [agent] = (await env.DB.prepare(`SELECT agent.id, agent.member_id AS member, session.expires_at AS until FROM agent_connections agent JOIN sessions session ON session.token_digest = agent.session_digest
      WHERE agent.organization_id = ? AND session.agent = 1`).bind(here.id).all<{ id: string; member: string; until: number }>()).results
    expect(agent!.member).toBe(me.id)
    expect(agent!.until).toBeGreaterThan(Date.now() + (agentLimits.sessionDays - 1) * dayMs)
    // It may do everything they may, so it holds no roles of its own.
    expect((await env.DB.prepare('SELECT scope_id AS scope, role_id AS role FROM role_assignments WHERE principal_id = ?').bind(agent!.id).all()).results)
      .toEqual([])
    expect(await agentAudits(here)).toEqual([{ action: 'agent.connected', actor: me.id, target: agent!.id,
      detail: JSON.stringify({ clientName: 'Study Agent', redirectHost: 'agent.example', roles: null }) }])
    expect(await agentAudits(there)).toEqual([])
    expect((await initialize(tokens.access_token)).status).toBe(200)
  })

  it('returns a denial to the agent, and refuses requests it cannot trust', async () => {
    const org = await organization()
    const me = await org.member('wary-owner', 'learner')
    const { challenge } = await pkce()
    const page = await openConsent(me.cookie, authorizePath(await registerClient(), challenge))
    const denied = new URL((await json(await answerConsent(page.cookie, page.handle, null))).redirectTo)
    expect(denied.searchParams.get('error')).toBe('access_denied')
    expect(denied.searchParams.get('state')).toBe('agent-state')
    expect(await connectedAgents(me.cookie)).toEqual([])

    // A learner's agent has the tools a learner can use, and none for writing courses.
    const { token } = await connectAgent(org, me)
    await initialize(token)
    expect(await listedTools(token)).toEqual(['list', 'read_material', 'save_material', 'search_materials', 'write_material_sections'])

    const unknownClient = authorizePath('no-such-client', challenge)
    expect(await json(await call(`${api}/oauth/consent?${unknownClient.split('?')[1]}`, { cookie: me.cookie }), 400)).toEqual({ error: 'agent_request_invalid' })
    const again = await openConsent(me.cookie, authorizePath(await registerClient('Second'), challenge))
    expect((await call(`${api}/oauth/consent`, { cookie: again.cookie, method: 'POST', body: { handle: again.handle, decision: 'allow', organization: org.id, access: 'learning:read' } })).status).toBe(400)
    // Agents cannot connect agents.
    const agent = await agentSession(org, me)
    expect((await asAgent(agent.token, `/oauth/consent?${unknownClient.split('?')[1]}`)).status).toBe(401)
  })
})

describe('what an agent may do', () => {
  const agentPlaces = (who: { cookie: string }, org: { id: string }, place = '') => call(`${api}/account/agent-places/${org.id}${place && `/${place}`}`, { cookie: who.cookie })
  const setRoles = (who: { cookie: string }, org: { id: string }, agent: string, roles: unknown) => call(`${api}/account/agents/${org.id}/${agent}/roles`, { cookie: who.cookie, method: 'PUT', body: { roles } })
  const collections = async (token: string) => (await callTool(token, 'list', { to: 'prepare', what: 'courses' })).body.items.map((item: { id: string }) => item.id)

  it('is chosen by its person, a role at a place, among what they hold themself', async () => {
    const org = await organization()
    const [algebra, physics] = [await org.collection('Algebra'), await org.collection('Physics')]
    const writer = await org.member('writer')
    await org.give(writer.id, 'content-manager', algebra)
    await org.give(writer.id, 'author', physics)
    expect((await json(await agentPlaces(writer, org))).items).toEqual([
      { id: writer.id, kind: 'space', name: '' }, { id: org.id, kind: 'organization', name: expect.any(String) }, { id: algebra, kind: 'collection', name: 'Algebra' }, { id: physics, kind: 'collection', name: 'Physics' },
    ])
    const offered = async (place: string) => (await json(await agentPlaces(writer, org, place))).roles.map((offer: { id: string }) => offer.id)
    expect(await offered(algebra)).toEqual(['content-manager', 'author', 'publisher'])
    expect(await offered(physics)).toEqual(['author'])
    expect(await offered(writer.id)).toEqual(['personal'])
    expect(await offered(org.id)).toEqual([])

    // It writes where it may, and does not know of the other course.
    const { token } = await connectAgent(org, writer, [role(algebra, 'author')])
    await initialize(token)
    expect(await collections(token)).toEqual([algebra])
    expect((await callTool(token, 'save_learning', { courseId: algebra, title: 'Lines', description: '', references: [], own: false })).isError).toBe(false)
    expect((await callTool(token, 'save_learning', { courseId: physics, title: 'Forces', description: '', references: [], own: false })).isError).toBe(true)
    // What they do not hold there, or have no place for, connects nothing.
    for (const refused of [role(physics, 'publisher'), role(org.id, 'author'), role(newId(), 'author'), role(algebra, 'owner'), role(org.owner.id, 'personal'), role(algebra, 'author', Date.now() - 1)]) {
      expect(await agentSession(org, writer, [refused]), JSON.stringify(refused)).toBeNull()
    }
  })

  it('changes when its person changes it, or loses a role themself', async () => {
    const org = await organization()
    const [algebra, physics] = [await org.collection('Algebra'), await org.collection('Physics')]
    const writer = await org.member('changing', 'author')
    const { token } = await connectAgent(org, writer, [role(algebra, 'author')], 'Helper')
    await initialize(token)
    const [agent] = await connectedAgents(writer.cookie)
    expect(agent.roles).toEqual([{ scope: { id: algebra, kind: 'collection', name: 'Algebra' }, roleId: 'author', roleName: 'Author', expiresAt: null }])
    const until = Date.now() + dayMs
    await expectStatus(setRoles(writer, org, agent.id, [role(physics, 'author', until)]), 204)
    expect(await collections(token)).toEqual([physics])
    expect((await agentAudits(org)).at(-1)).toEqual({ action: 'agent.roles_changed', actor: writer.id, target: agent.id,
      detail: JSON.stringify({ clientName: 'Helper', redirectHost: 'agent.example', roles: [{ role: 'author', roleName: 'Author', scope: physics, scopeName: 'Physics', expiresAt: until }] }) })
    // A refused change leaves it as it was, and nobody changes another's.
    await expectStatus(setRoles(writer, org, agent.id, [role(physics, 'publisher')]), 404)
    await expectStatus(setRoles(org.owner, org, agent.id, null), 404)
    expect(await collections(token)).toEqual([physics])
    // Of changes made at once, each applies whole, and one that is refused adds nothing to the others.
    const outcomes = await Promise.all([role(algebra, 'author'), role(physics, 'publisher'), role(physics, 'author')].map(async wanted => (await setRoles(writer, org, agent.id, [wanted])).status))
    expect(outcomes).toEqual([204, 404, 204])
    expect((await connectedAgents(writer.cookie))[0].roles).toEqual([expect.objectContaining({ roleId: 'author' })])
    expect((await agentAudits(org)).map(({ detail }) => JSON.parse(detail!).roles.length)).toEqual([1, 1, 1, 1])
    await expectStatus(setRoles(writer, org, agent.id, null), 204)
    expect((await collections(token)).sort()).toEqual([algebra, physics].sort())
    await sql("DELETE FROM role_assignments WHERE principal_id = ? AND role_id = 'author'", writer.id)
    expect((await listedTools(token)).includes('list_collections')).toBe(false)
  })

  it('shows a learner\'s agent only the courses it was let into', async () => {
    const org = await organization()
    const [open, kept] = [await org.collection('Open'), await org.collection('Kept')]
    for (const collection of [open, kept]) {
      await org.learning(collection)
      await org.open(collection)
    }
    const inside = (course: string) => env.DB.prepare('SELECT id FROM learnings WHERE collection_id = ?').bind(course).first<string>('id')
    const learner = await org.member('narrow', 'learner')
    const learnings = async (roles: Parameters<typeof agentSession>[2]) => {
      const agent = (await agentSession(org, learner, roles))!
      return (await json(await asAgent(agent.token, `/orgs/${org.id}/learnings`))).items.map((item: { id: string }) => item.id)
    }
    expect(await learnings([role(open, 'learner')])).toEqual([await inside(open)])
    expect((await learnings(null)).sort()).toEqual([await inside(open), await inside(kept)].sort())
  })

  it('is limited by the organization, which can keep agents out, and ended by whoever manages its person', async () => {
    const org = await organization()
    await org.collection()
    const writer = await org.member('managed', 'content-manager')
    const { token } = await connectAgent(org, writer, null, 'Managed')
    await initialize(token)
    const can = async () => (await callTool(token, 'list', { to: 'prepare', what: 'courses' })).body.items[0].can
    expect(await can()).toContain('content.publish')
    const save = (value: object, expected: object) => org.call(org.owner, '/settings/agents', 'PUT', { value, expected })
    const [anything, drafts, none] = [{ allowed: true, roleId: null }, { allowed: true, roleId: 'author' }, { allowed: false, roleId: null }]
    await expectStatus(save({ allowed: true, roleId: 'personal' }, anything), 409)
    await expectStatus(save(drafts, anything), 200)
    expect(await can()).toEqual(['content.read', 'content.write'])
    await expectStatus(save(none, drafts), 200)
    expect((await mcp(token, 'tools/list')).status).toBe(401)
    expect(await agentSession(org, writer)).toBeNull()
    await expectStatus(save(anything, none), 200)

    const detail = await json(await org.call(org.owner, `/members/${writer.id}`))
    expect(detail).toMatchObject({ endsAgents: true, agents: [{ name: 'Managed', roles: null }] })
    const peer = await org.member('peer', 'learner')
    await expectStatus(org.call(peer, `/members/${writer.id}/agents/${detail.agents[0].id}`, 'DELETE'), 403)
    await expectStatus(org.call(org.owner, `/members/${peer.id}/agents/${detail.agents[0].id}`, 'DELETE'), 404)
    await expectStatus(org.call(org.owner, `/members/${writer.id}/agents/${detail.agents[0].id}`, 'DELETE'), 204)
    await expectInvalidToken(token)
    expect((await agentAudits(org)).at(-1)).toMatchObject({ action: 'agent.disconnected', actor: org.owner.id })
  })
})

describe('what nobody can do to an agent, nor it to itself', () => {
  const publishes = async (token: string, org: { id: string }, collection: string) => (await json(await asAgent(token, `/orgs/${org.id}/collections`))).items.find((item: { id: string }) => item.id === collection).can.includes('content.publish')

  it('gains nothing by an edit of its role that the editor could not give there', async () => {
    const org = await organization()
    const algebra = await org.collection('Algebra')
    const helper = (await json(await org.call(org.owner, '/roles', 'POST', { name: 'Helper', permissions: ['content.read'] }), 201)).id as string
    const keeper = (await json(await org.call(org.owner, '/roles', 'POST', { name: 'Keeper', permissions: ['roles.manage', 'access.read', 'access.assign'] }), 201)).id as string
    const [writer, editor] = [await org.member('lender', 'content-manager'), await org.member('role-editor', keeper)]
    const agent = (await agentSession(org, writer, [role(algebra, helper)]))!
    const widened = { name: 'Helper', permissions: ['content.read', 'content.publish'], revision: 0 }
    expect((await org.call(editor, `/roles/${helper}`, 'PUT', widened)).status).toBeGreaterThanOrEqual(403)
    expect(await publishes(agent.token, org, algebra)).toBe(false)

    // The most agents may do is a setting too: who may not change that may not widen its role.
    const saved = { allowed: true, roleId: helper }
    await expectStatus(org.call(org.owner, '/settings/agents', 'PUT', { value: saved, expected: { allowed: true, roleId: null } }), 200)
    const whole = (await agentSession(org, writer))!
    expect((await org.call(editor, `/roles/${helper}`, 'PUT', widened)).status).toBeGreaterThanOrEqual(403)
    // Nor does an agent, whatever its person may.
    const owners = (await agentSession(org, org.owner))!
    expect((await asAgent(owners.token, `/orgs/${org.id}/roles/${helper}`, 'PUT', widened)).status).toBeGreaterThanOrEqual(403)
    await expectStatus(org.call(org.owner, '/settings/agents', 'PUT', { value: { allowed: true, roleId: 'administrator' }, expected: saved }), 200)
    expect((await asAgent(owners.token, `/orgs/${org.id}/settings/agents`, 'PUT', { value: { allowed: true, roleId: null }, expected: { allowed: true, roleId: 'administrator' } })).status).toBeGreaterThanOrEqual(403)
    await expectStatus(org.call(org.owner, '/settings/agents', 'PUT', { value: saved, expected: { allowed: true, roleId: 'administrator' } }), 200)
    expect(await publishes(whole.token, org, algebra)).toBe(false)
    await expectStatus(org.call(org.owner, `/roles/${helper}`, 'PUT', widened), 200)
    expect(await publishes(whole.token, org, algebra)).toBe(true)
    // A role that limits agents stays; one that only agents hold may go, and takes nothing else along.
    await expectStatus(org.call(org.owner, `/roles/${helper}`, 'DELETE'), 409)
    await expectStatus(org.call(org.owner, '/settings/agents', 'PUT', { value: { allowed: true, roleId: null }, expected: saved }), 200)
    await expectStatus(org.call(org.owner, `/roles/${helper}`, 'DELETE'), 204)
    expect((await json(await asAgent(agent.token, `/orgs/${org.id}/collections`))).items).toEqual([])
  })

  it('is not told of courses that are not open, by the choice of places either, and gets no invitation link', async () => {
    const org = await organization()
    const [open] = [await org.collection('Open'), await org.collection('Unannounced')]
    await org.open(open)
    const learner = await org.member('curious', 'learner')
    const places = await json(await call(`${api}/account/agent-places/${org.id}`, { cookie: learner.cookie }))
    expect(places.items.filter((place: { kind: string }) => place.kind === 'collection').map((place: { name: string }) => place.name)).toEqual(['Open'])
    const { token } = (await agentSession(org, org.owner))!
    expect((await asAgent(token, `/orgs/${org.id}/members`, 'POST', { name: 'Mallory', email: null, groupIds: [] })).status).toBe(403)
  })

  it('works in its person\'s own space alone when that is all it was given', async () => {
    const org = await organization()
    const course = await org.collection('Course')
    await org.open(course)
    const makes = (await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['content.discover', 'learning.view', 'learning.boards', 'learning.create'] }), 201)).id as string
    const maker = await org.member('own-maker', makes)
    const { token } = await connectAgent(org, maker, [role(maker.id, 'personal')])
    await initialize(token)
    expect(await listedTools(token)).toEqual(expect.arrayContaining(['save_learning', 'write_lesson', 'save_material']))
    const made = await callTool(token, 'save_learning', { courseId: course, title: 'Mine', description: '', references: [], own: true })
    expect(made.isError, JSON.stringify(made.body)).toBe(false)
    // It does not see the course itself.
    expect((await callTool(token, 'list', { to: 'prepare', what: 'courses' })).body.items).toEqual([])
  })
})

describe('the study materials as an agent\'s source', () => {
  it('are searched, listed and read, and lead the person to the place', async () => {
    const org = await organization()
    const course = await org.collection('Circuits')
    await org.open(course)
    const [reference] = await citedMaterial(org, course, 'A resistor limits the current.', 'A capacitor stores charge.')
    const me = await org.member('reader', 'learner')
    const { token } = await connectAgent(org, me)
    await initialize(token)
    const listed = (await callTool(token, 'list', { to: 'study', what: 'materials' })).body
    expect(listed.items).toEqual([expect.objectContaining({ id: reference!.materialId, revision: 0, title: 'Reference', collection: { id: course, title: 'Circuits' }, locked: null })])
    const found = await callTool(token, 'search_materials', { question: 'What does a resistor do?', courseId: course })
    expect(found).toEqual({ isError: false, body: { passages: [{
      material: { id: reference!.materialId, revision: 0, title: 'Reference', edition: '' }, collection: { id: course, title: 'Circuits' },
      section: { id: reference!.sectionId, locator: 'Page 1', position: 0 }, text: 'A resistor limits the current.',
      url: `${origin}/#/o/${org.slug}/materials/${reference!.materialId}?section=${reference!.sectionId}`,
    }] } })
    const read = await callTool(token, 'read_material', { materialId: reference!.materialId, revision: 0, from: 1 })
    expect(read.body.sections.map((section: MaterialSection) => section.text)).toEqual(['A capacitor stores charge.'])
  })

  it('are those that open for its person, by a group\'s role too', async () => {
    const org = await organization()
    const course = await org.collection()
    await org.open(course)
    const [handout] = await citedMaterial(org, course, 'Ohm for the evening class.')
    await org.opening(handout!.materialId, 'given')
    const [day, evening] = [await org.member('day', 'learner'), await org.member('evening', 'learner')]
    await org.give(await org.group('Evening', evening.id), 'learner', handout!.materialId)
    const seen = async (who: TestMember) => {
      const { token } = await agentSession(org, who)
      const found = (await json(await asAgent(token, `/orgs/${org.id}/material-passages?question=Ohm`))).passages.length
      return [found, (await asAgent(token, `/orgs/${org.id}/materials/${handout!.materialId}/revisions/0`)).status]
    }
    expect(await seen(evening)).toEqual([1, 200])
    expect(await seen(day)).toEqual([0, 404])
  })

  it('wait, with every other tool, while the person has a timed exam running, in that organization only', async () => {
    const [org, other] = [await organization(), await organization()]
    const course = await org.collection()
    const set = await publishSet(org, course, choices(2))
    const exam = await publishExam(org, course, [{ setId: set, count: 2 }])
    await org.open(course)
    await citedMaterial(org, course, 'A resistor limits the current.')
    const [me, peer] = [await org.member('examinee', 'learner'), await org.member('peer', 'learner')]
    const elsewhere = await other.member('examinee', 'learner')
    const [mine, theirs, there] = [await agentSession(org, me), await agentSession(org, peer), await agentSession(other, elsewhere)]
    const search = (agent: { token: string }, place = org) => asAgent(agent.token, `/orgs/${place.id}/material-passages?question=resistor`)
    expect((await json(await search(mine))).passages).toHaveLength(1)

    const { start, finish } = practising(org, me)
    const attempt = await start({ kind: 'exam', examId: exam, revision: 0 })
    expect(await json(await search(mine), 403)).toEqual({ error: 'agents_paused' })
    expect(await json(await asAgent(mine.token, `/orgs/${org.id}/authoring/learnings/${newId()}`), 403)).toEqual({ error: 'agents_paused' })
    // The person reads on themself, and nobody else's agent waits, nor their own elsewhere.
    expect((await org.call(me, '/material-passages?question=resistor')).status).toBe(200)
    expect((await search(theirs)).status).toBe(200)
    expect((await search(there, other)).status).toBe(200)
    await finish(attempt)
    expect((await search(mine)).status).toBe(200)
  })
})

/** The authoring fixture with a source its learning cites and a practice set, and an author on its staff who also studies there. */
async function staffed() {
  const org = await organization()
  const collection = await org.collection('Physics')
  await org.open(collection)
  const references = await citedMaterial(org, collection, 'The approved winding method.')
  const set = await publishSet(org, collection, choices(3), { title: 'Drill' })
  const fixture = await lectureFixture({ references }, org, collection)
  return { ...fixture, set, reference: references[0]!, staff: await org.member('writer', 'author', 'learner') }
}
/** Lets `who` have images drawn, by the organization's own provider. */
async function artist(org: TestOrganization, who: TestMember) {
  await offerMedia(org)
  const { id } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Artist', permissions: ['images.generate'] }), 201)
  await org.give(who.id, id)
}
/** A learner who may make learnings of their own. */
async function maker(org: TestOrganization) {
  const { id } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.boards', 'learning.create'] }), 201)
  return org.member('maker', 'learner', id)
}

describe('agents authoring through MCP', () => {
  it('reads the person\'s learnings and sources, and proposes drafts with the person\'s own permissions', async () => {
    const { org, staff, collection, set, learning: learningId, lecture: lectureId, reference } = await staffed()
    await artist(org, staff)
    const { token } = await connectAgent(org, staff)
    const init = await initialize(token)
    expect(init.data.result.serverInfo.name).toBe('TestReady')
    const tools = (await mcp(token, 'tools/list')).data.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[]
    // An author is offered nothing that others would see at once, and a tool that only reads says so.
    expect(tools.map(tool => tool.name).sort()).toEqual([...readTools, ...writeTools].sort())
    expect(tools.filter(tool => tool.annotations.readOnlyHint).map(tool => tool.name).sort()).toEqual([...readTools].sort())
    for (const name of sharedTools) expect(tools.map(tool => tool.name)).not.toContain(name)
    // All of them are read before any work begins, so they stay short: the guide has what is long.
    expect(JSON.stringify(tools).length).toBeLessThan(45_000)

    expect((await callTool(token, 'list', { to: 'study', what: 'learnings' })).body).toMatchObject({ items: [], nextCursor: null })
    expect((await callTool(token, 'list', { to: 'prepare', what: 'courses' })).body.items).toEqual([expect.objectContaining({ id: collection, title: 'Physics' })])
    expect((await callTool(token, 'list', { to: 'prepare', what: 'learnings', courseId: collection })).body.items)
      .toEqual([expect.objectContaining({ id: learningId, title: 'Foundations' })])
    const { workspace } = (await callTool(token, 'open', { kind: 'learning', id: learningId })).body
    expect(workspace.learning).toMatchObject({ id: learningId, owned: false })
    const sections = (await callTool(token, 'read_material', { materialId: reference.materialId, revision: reference.revision, sectionIds: [reference.sectionId] })).body.sections
    expect(sections).toEqual([expect.objectContaining({ id: reference.sectionId, text: 'The approved winding method.', locator: 'Page 1' })])
    expect((await callTool(token, 'checkpoint_questions', { learningId, setId: set, version: 1 })).body.items).toHaveLength(3)

    // Proposals: a staff learning is a draft for people to publish, and the audit log names the agent that wrote it.
    const proposed = await callTool(token, 'save_learning', { courseId: collection, title: 'Agent course', description: 'Drafted by an agent.',
      own: false, references: [] })
    expect(proposed.isError).toBe(false)
    const created = proposed.body.learning
    expect(created).toMatchObject({ owned: false, publishedRevision: null, title: 'Agent course' })
    expect(await agentsOf('learning.created', created.id)).toEqual(['Study Agent'])
    const module = (await callTool(token, 'save_module', { learningId: created.id, title: 'Basics', description: '' })).body.module
    expect(module).toMatchObject({ title: 'Basics' })
    const renamed = await callTool(token, 'save_module', { learningId: created.id, moduleId: module.id, title: 'Foundations', description: '', revision: 0 })
    expect(renamed.body.module).toMatchObject({ id: module.id, title: 'Foundations' })
    const lecture = await callTool(token, 'save_lecture', { learningId: created.id, moduleId: module.id, title: 'First lecture',
      objectives: 'Explain the method.', references: [], practice: null })
    expect(lecture.body.lecture).toMatchObject({ title: 'First lecture', position: 1, revision: 0 })
    // The tool's arguments are the route's contract: a field it does not name is refused.
    expect((await mcp(token, 'tools/call', { name: 'save_lecture', arguments: { learningId: created.id, moduleId: module.id, title: 'Unknown field',
      objectives: '', references: [], practice: null, summary: 'Not a lecture field' } })).data.result.isError).toBe(true)
    // The agent orders the syllabus in one change, at the revisions it read.
    const second = (await callTool(token, 'save_module', { learningId: created.id, title: 'Next', description: '' })).body.module
    const ordered = await callTool(token, 'order_syllabus', { learningId: created.id, modules: [
      { id: second.id, revision: 0, lectures: [{ id: lecture.body.lecture.id, revision: 0 }] }, { id: module.id, revision: 1, lectures: [] },
    ] })
    expect(ordered.body.lectures).toEqual([expect.objectContaining({ id: lecture.body.lecture.id, moduleId: second.id, position: 1, revision: 1 })])
    expect(ordered.body.modules.map((entry: { id: string }) => entry.id)).toEqual([second.id, module.id])

    const read = await callTool(token, 'open', { kind: 'lecture', id: lectureId })
    const draft = read.body.lecture
    expect(lessonRead(read)).toEqual(sampleLesson())
    const art = await callTool(token, 'add_lesson_media', { lectureId, prompt: 'Draw a single labelled winding.' })
    expect(art.isError).toBe(false)
    expect(imageProvider.prompts).toEqual(['Draw a single labelled winding.'])
    const lesson = sampleLesson(lessonImage(art.body.id))

    // An invalid lesson comes back with the path of each problem, and changes nothing.
    const invalid = structuredClone(lesson)
    firstPage(invalid).steps[0]!.ops.push({ op: 'emphasize', id: 'primary', mark: 'circle' })
    const invalidTool = await mcp(token, 'tools/call', { name: 'write_lesson', arguments: { lectureId, ...lessonSave(draft.revision, invalid) } })
    expect(invalidTool.data.result.isError).toBe(true)
    expect(JSON.parse(invalidTool.data.result.content[0].text)).toMatchObject({ error: 'invalid_request', issues: ['pages.0.steps.0.ops.1: "primary" is not on the board yet'], next: expect.stringContaining('guide') })
    expect((await callTool(token, 'open', { kind: 'lecture', id: lectureId })).body.lecture.revision).toBe(draft.revision)

    // A valid lesson saves, with what the checks find for the agent to fix.
    const crowded = structuredClone(lesson)
    firstPage(crowded).objects.at(-1)!.box = { x: 15, y: 12, width: 40, height: 40 }
    const written = await callTool(token, 'write_lesson', { lectureId, ...lessonSave(draft.revision, crowded) })
    expect(written).toEqual({ isError: false, body: { revision: draft.revision + 1, problems: [{ code: 'objects_overlap', page: 'p1', step: 's4', objects: ['primary', 'picture'], message: expect.any(String) }] } })
    expect(lessonRead(await callTool(token, 'open', { kind: 'lecture', id: lectureId }))).toEqual(crowded)
    const fixed = await callTool(token, 'write_lesson', { lectureId, ...lessonSave(draft.revision + 1, lesson) })
    expect(fixed.body).toEqual({ revision: draft.revision + 2, problems: [] })
    expect(lessonRead(await callTool(token, 'open', { kind: 'lecture', id: lectureId }))).toEqual(lesson)
    // A cursor reads the pages after the one it names, at the draft revision now.
    expect((await callTool(token, 'open', { kind: 'lecture', id: lectureId, cursor: '0' })).body).toMatchObject({ revision: draft.revision + 2, pages: [], nextCursor: null })
    expect(await agentsOf('lecture.lesson_written', lectureId)).toEqual([null, 'Study Agent', 'Study Agent'])

    // A refused request comes back as a tool error carrying the API's error.
    expect(await callTool(token, 'open', { kind: 'learning', id: newId() })).toEqual({ isError: true, body: { error: 'not_found', next: expect.any(String) } })
    expect(await callTool(token, 'write_lesson', { lectureId, ...lessonSave(0, lesson) })).toMatchObject({ isError: true, body: { error: 'management_conflict', current: { id: lectureId } } })
  })

  it('prepares a lecture\'s narration for an authoring agent', async () => {
    const { org, staff, lecture: lectureId, revision } = await staffed()
    await offerMedia(org)
    const { token } = await connectAgent(org, staff)
    await initialize(token)
    const prepared = await callTool(token, 'prepare_narration', { lectureId })
    expect(prepared.isError).toBe(false)
    const clip = expect.stringMatching(/^[0-9a-f]{64}$/)
    expect(prepared.body).toEqual({ revision, narration: { s1: { clips: [clip] }, s2: { clips: [clip] } }, remaining: 0 })
    expect((await callTool(token, 'open', { kind: 'lecture', id: lectureId })).body.lesson.narration).toEqual(prepared.body.narration)
    expect(await agentsOf('lecture.narration_prepared', lectureId)).toEqual(['Study Agent'])
  })

  it('keeps a lecture\'s lesson when an agent saves its details', async () => {
    const { org, staff, lecture: lectureId, lectureDetails, lesson, author: staffAuthor } = await staffed()
    const { token } = await connectAgent(org, staff)
    await initialize(token)
    const { lecture: draft } = (await callTool(token, 'open', { kind: 'lecture', id: lectureId })).body
    const saved = await callTool(token, 'save_lecture', { ...lectureDetails, lectureId, title: 'Renamed by an agent', revision: draft.revision })
    expect(saved.isError).toBe(false)
    expect(await draftLecture(staffAuthor, lectureId)).toMatchObject({ title: 'Renamed by an agent', lesson })
  })

  it('brings a collection\'s material in batches, reads it back, and uploads an author\'s own image', async () => {
    const { org, staff, collection, set, lecture: lectureId, revision } = await staffed()
    const { token } = await connectAgent(org, staff)
    await initialize(token)

    // A material too long for one request: its details, then its sections in three batches, as the editor saves it.
    const sections = longSections(3, 10_000)
    expect(sectionBatches(sections)).toHaveLength(3)
    const details = { courseId: collection, title: 'Agent notes', edition: '', sourceUrl: '', practiceSetIds: [set], file: null }
    const begun = await callTool(token, 'save_material', details)
    expect(begun).toEqual({ isError: false, body: { materialId: expect.any(String), revision: 0, save: expect.any(String) } })
    const { materialId, save } = begun.body
    const first = { materialId, save, from: 0, sections: [sections[0]], last: false }
    expect(await callTool(token, 'write_material_sections', first)).toEqual({ isError: false, body: { written: 1 } })
    // A batch sent again answers as before; one that does not follow the sections written changes nothing.
    expect(await callTool(token, 'write_material_sections', first)).toEqual({ isError: false, body: { written: 1 } })
    expect(await callTool(token, 'write_material_sections', { materialId, save, from: 2, sections: [sections[2]], last: true }))
      .toMatchObject({ isError: true, body: { error: 'material_save_changed' } })
    expect(await callTool(token, 'write_material_sections', { materialId, save, from: 1, sections: [sections[1]], last: false }))
      .toEqual({ isError: false, body: { written: 2 } })
    const done = await callTool(token, 'write_material_sections', { materialId, save, from: 2, sections: [sections[2]], last: true })
    expect(done).toEqual({ isError: false, body: { material: expect.objectContaining({ id: materialId, title: 'Agent notes', revision: 0, publishedRevision: null }) } })
    expect(await agentsOf('material.created', materialId)).toEqual(['Study Agent'])

    // The draft is listed with its revision, and reads back, page by page as the read pages it, as written.
    const listed = (await callTool(token, 'list', { to: 'prepare', what: 'materials', courseId: collection })).body
    expect(listed.items).toContainEqual(expect.objectContaining({ id: materialId, revision: 0, publishedRevision: null }))
    expect((await callTool(token, 'list', { to: 'prepare', what: 'practice_sets', courseId: collection })).body.items).toEqual([expect.objectContaining({ id: set, title: 'Drill' })])
    const pages = await readMaterialAsAgent(token, materialId, 0)
    const { courseId: _course, ...read } = details
    expect(pages[0].material).toEqual({ ...read, id: materialId, revision: 0, own: false })
    expect(pages.flatMap(page => page.sections)).toEqual(sections)

    // Saving the draft again replaces its sections, at the revision it was read at.
    expect(await callTool(token, 'save_material', { ...details, materialId, revision: 1 })).toMatchObject({ isError: true, body: { error: 'management_conflict' } })
    const again = await callTool(token, 'save_material', { ...details, materialId, title: 'Agent notes, revised', revision: 0 })
    expect(again.body).toEqual({ materialId, revision: 1, save: expect.any(String) })
    expect((await writeSectionsAsAgent(token, materialId, again.body.save, [sections[1]!])).at(-1)!.body.material).toMatchObject({ revision: 1 })
    expect((await readMaterialAsAgent(token, materialId, 1)).flatMap(page => page.sections)).toEqual([sections[1]])

    // An image the author has, sent inline: stored as the editor's upload is, and shown by the lesson.
    const image = await callTool(token, 'add_lesson_media', { lectureId, image: pixel.split(',')[1] })
    expect(image).toEqual({ isError: false, body: { id: expect.any(String) } })
    const lesson = sampleLesson(lessonImage(image.body.id))
    expect((await callTool(token, 'write_lesson', { lectureId, ...lessonSave(revision, lesson) })).isError).toBe(false)
    expect(lessonRead(await callTool(token, 'open', { kind: 'lecture', id: lectureId }))).toEqual(lesson)
    expect(await agentsOf('lecture.media_uploaded', lectureId)).toEqual(['Study Agent'])
    // Bytes of another format, an image past what one MCP request decodes, and a request past its bound are refused by name.
    expect(await callTool(token, 'add_lesson_media', { lectureId, image: btoa('Not an image, only words.') }))
      .toMatchObject({ isError: true, body: { error: 'invalid_request' } })
    const large = new Uint8Array(agentRequestLimits.imageBytes + 1)
    large.set(Uint8Array.from(atob(pixel.split(',')[1]!), character => character.charCodeAt(0)))
    expect(await callTool(token, 'add_lesson_media', { lectureId, image: btoa(Array.from(large, byte => String.fromCharCode(byte)).join('')) }))
      .toMatchObject({ isError: true, body: { error: 'agent_file_too_large', maxBytes: agentRequestLimits.imageBytes } })
    const tooLarge = await mcp(token, 'tools/call', { name: 'add_lesson_media', arguments: { lectureId, image: 'A'.repeat(agentRequestLimits.requestBytes) } })
    expect([tooLarge.status, JSON.parse(tooLarge.text)]).toEqual([413, { error: 'agent_request_too_large', maxBytes: agentRequestLimits.requestBytes }])

    // A Lottie animation the author has, sent as its JSON: stored as a lecture file for animation objects.
    const animation = await callTool(token, 'add_lesson_media', { lectureId, animation: JSON.parse(new TextDecoder().decode(lottie)) })
    expect(animation).toEqual({ isError: false, body: { id: expect.any(String) } })
    const animated = sampleLesson(lessonAnimation(animation.body.id))
    const next = (await callTool(token, 'open', { kind: 'lecture', id: lectureId })).body.lecture.revision
    expect((await callTool(token, 'write_lesson', { lectureId, ...lessonSave(next, animated) })).isError).toBe(false)
    // An animation that would load an image from elsewhere is not one a lesson plays.
    const fetching = { ...JSON.parse(new TextDecoder().decode(lottie)), assets: [{ id: 'img', u: 'images/', p: 'img.png', e: 0 }] }
    const refused = await mcp(token, 'tools/call', { name: 'add_lesson_media', arguments: { lectureId, animation: fetching } })
    expect(refused.data.result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/Lottie animation/) }] })
  })

  it('adds a material of the person\'s own to their learning, which no one else reads, and leaves a collection\'s to its staff', async () => {
    const { org, collection } = await staffed()
    const [creator, peer] = [await maker(org), await org.member('peer', 'learner')]
    const { token } = await connectAgent(org, creator)
    expect((await callTool(token, 'list', { to: 'study', what: 'own_places' })).body.items).toEqual([expect.objectContaining({ id: collection })])
    await initialize(token)
    const own = (await callTool(token, 'save_learning', { courseId: collection, title: 'My plan', description: '', own: true, references: [] })).body.learning

    // Without content rights on the collection, its materials are not the agent's to save or list as staff do.
    expect(await callTool(token, 'save_material', { courseId: collection, title: 'Not mine' })).toMatchObject({ isError: true, body: { error: 'not_allowed' } })
    expect(await callTool(token, 'list', { to: 'prepare', what: 'materials', courseId: collection })).toMatchObject({ isError: true, body: { error: 'not_allowed' } })

    const begun = await callTool(token, 'save_material', { learningId: own.id, title: 'My notes' })
    expect(begun.body).toEqual({ materialId: expect.any(String), revision: 0, save: expect.any(String) })
    const { materialId, save } = begun.body
    const sections = longSections(3, 10_000, 'Note')
    const written = await writeSectionsAsAgent(token, materialId, save, sections, own.id)
    expect(written.map(result => result.body)).toEqual([{ written: 1 }, { written: 2 }, { material: { id: materialId, title: 'My notes', file: null } }])
    const pages = await readMaterialAsAgent(token, materialId, 0)
    expect(pages[0].material).toMatchObject({ id: materialId, title: 'My notes', own: true, file: null })
    expect(pages.flatMap(page => page.sections)).toEqual(sections)
    // An own material is added once and never changes.
    expect(await callTool(token, 'save_material', { learningId: own.id, materialId, title: 'Renamed' }))
      .toMatchObject({ isError: true, body: { error: 'material_save_changed' } })
    // Another person's agent reads none of it.
    const other = await agentSession(org, peer)
    expect((await asAgent(other.token, `/orgs/${org.id}/materials/${materialId}/revisions/0`)).status).toBe(404)
  })

  it('leaves no half-made learning behind when a part of one is refused', async () => {
    const { org, collection } = await staffed()
    const { token } = await connectAgent(org, org.owner)
    await initialize(token)
    const elsewhere = { materialId: newId(), revision: 0, sectionId: newId() }
    const make = (references: object[]) => callTool(token, 'save_learning', { courseId: collection, title: 'Whole or not', modules: [{ title: 'One', lectures: [{ title: 'Fine' }] }, { title: 'Two', lectures: [{ title: 'Cites', references }] }] })
    expect(await make([elsewhere])).toMatchObject({ isError: true })
    const named = async () => (await callTool(token, 'list', { to: 'prepare', what: 'learnings', courseId: collection })).body.items.filter(({ title }: { title: string }) => title === 'Whole or not')
    expect(await named()).toEqual([])
    expect((await make([])).isError).toBe(false)
    expect(await named()).toHaveLength(1)
  })

  it('acts within the person\'s own permissions: a learner proposes only their own learning', async () => {
    const { org, collection } = await staffed()
    const { token } = await connectAgent(org, await maker(org))
    await initialize(token)
    const own = await callTool(token, 'save_learning', { courseId: collection, title: 'My plan', description: '', own: true, references: [] })
    expect(own).toMatchObject({ isError: false })
    expect((await callTool(token, 'open', { kind: 'learning', id: own.body.learning.id })).body.workspace.learning).toMatchObject({ owned: true, publishedRevision: 0 })
    expect(await callTool(token, 'save_learning', { courseId: collection, title: 'Staff course', description: '', own: false, references: [] }))
      .toMatchObject({ isError: true, body: { error: 'not_found' } })
  })
})

describe('an agent that runs a course from beginning to end', () => {
  it('prepares it, publishes it, and lets a class in', async () => {
    const org = await organization()
    const { token } = await connectAgent(org, org.owner)
    await initialize(token)
    const does = async (name: string, args: object) => {
      const { isError, body } = await callTool(token, name, args)
      expect(isError, `${name}: ${JSON.stringify(body)}`).toBe(false)
      return body
    }
    const { collection } = await does('save_course', { title: 'First aid', summary: 'What to do before help comes.', subjectId: null })
    const courseId = collection.id

    // Its material is found by who prepares it before anyone may read it, and has no page to link to until then.
    const { materialId, save } = await does('save_material', { courseId, title: 'Handbook' })
    await does('write_material_sections', { materialId, save, from: 0, last: true, sections: [{ id: newId(), locator: 'p. 1', text: 'Press hard on a bleeding wound.', format: 'plain' }] })
    const search = async () => (await does('search_materials', { question: 'bleeding wound' })).passages
    expect(await search()).toEqual([expect.objectContaining({ material: expect.objectContaining({ id: materialId, revision: 0 }), url: null })])
    await does('publish', { kind: 'material', id: materialId, revision: 0 })

    // Questions are written in calls that go on where the one before ended, and one is put in another's place.
    const ask = (prompt: string) => ({ item: { prompt, interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: 'Press', correct: true }, { id: 'b', text: 'Wait', correct: false }] } } })
    const begun = await does('save_practice_set', { courseId, title: 'Wounds', questions: [ask('A deep cut?')] })
    const setId = begun.practiceSet.id
    const more = await does('save_practice_set', { courseId, title: 'Wounds', setId, revision: begun.practiceSet.revision, questions: [ask('A graze?')] })
    const image = { id: newId(), description: 'A bandaged arm' }
    await expectStatus(upload(org.path(`/collections/${courseId}/question-images/${image.id}`), org.owner.cookie, 'image/png', Uint8Array.from(atob(pixel.split(',')[1]!), character => character.charCodeAt(0)), 'PUT'), 204)
    const edit = async (revision: number, question: object) => (await does('save_practice_set', { courseId, title: 'Wounds', setId, revision, questions: [question] })).practiceSet.revision
    const held = async () => (await does('open', { kind: 'practice_set', id: setId })).items.map((entry: { item: { prompt: string }; image?: object }) => [entry.item.prompt, entry.image])
    // What an edit does not name stays: the question's place, and its picture until it is taken away.
    const pictured = await edit(more.practiceSet.revision, { ...ask('A long graze?'), id: more.questionIds[0], image })
    const reworded = await edit(pictured, { ...ask('A dirty graze?'), id: more.questionIds[0] })
    expect(await held()).toEqual([['A deep cut?', undefined], ['A dirty graze?', image]])
    const plain = await edit(reworded, { ...ask('A dirty graze?'), id: more.questionIds[0], image: null })
    const revision = await edit(plain, { ...ask('A very deep cut?'), id: begun.questionIds[0] })
    expect(await held()).toEqual([['A very deep cut?', undefined], ['A dirty graze?', undefined]])
    const { exam } = await does('save_exam', { courseId, title: 'Final', minutes: 10, passPercent: 50, sections: [{ setId, count: 2 }] })
    // What is missing is said, with what to do about it.
    expect(await callTool(token, 'publish', { kind: 'exam', id: exam.id, revision: 0 })).toMatchObject({ isError: true, body: { error: 'not_ready', problems: [{ code: 'set_not_released' }], next: expect.any(String) } })
    await does('publish', { kind: 'practice_set', id: setId, revision })
    await does('publish', { kind: 'exam', id: exam.id, revision: 0 })
    await does('publish', { kind: 'course', id: courseId })
    expect((await search())[0].url).toContain(materialId)

    // The class is a group that holds a role at the course.
    const learner = await org.member('nina', 'learner')
    const group = await does('save_group', { name: 'Evening class' })
    await does('save_group', { groupId: group.id, add: learner.id })
    await does('set_access', { place: courseId, give: { to: group.id, role: 'learner', until: null } })
    expect((await does('open', { kind: 'access', id: courseId })).items).toContainEqual(expect.objectContaining({ principal: expect.objectContaining({ id: group.id }), roleId: 'learner' }))
    expect((await org.audited()).filter(entry => entry.action === 'access.given' && entry.target === group.id).length).toBe(1)
    const settings = await does('list', { to: 'manage', what: 'settings' })
    await does('save_settings', { section: 'subjects', value: [{ id: newId(), name: 'Health' }], expected: settings.subjects })
    // It never sets its own limits.
    expect((await mcp(token, 'tools/call', { name: 'save_settings', arguments: { section: 'agents', value: { allowed: true, roleId: null }, expected: settings.agents } })).data.result.isError).toBe(true)
  })

  it('gives nobody more than the roles it was given itself', async () => {
    const org = await organization()
    const course = await org.collection('Algebra')
    const { token } = await connectAgent(org, org.owner, [role(course, 'author')])
    await initialize(token)
    const learner = await org.member('nina', 'learner')
    // It is not offered what others would see, and the API refuses it all the same.
    for (const name of sharedTools) expect(await listedTools(token)).not.toContain(name)
    const agent = (await agentSession(org, org.owner, [role(course, 'author')])).token
    expect((await asAgent(agent, `/orgs/${org.id}/access/${course}/${learner.id}/learner`, 'PUT', { expiresAt: null })).status).toBe(403)
    expect((await asAgent(agent, `/orgs/${org.id}/collections/${course}/publication`, 'PUT')).status).toBe(403)
    expect(await callTool(token, 'open', { kind: 'person', id: learner.id })).toMatchObject({ isError: true })
    for (const what of ['roles', 'requests', 'settings']) expect(await callTool(token, 'list', { to: 'manage', what })).toMatchObject({ isError: true, body: { error: 'not_allowed' } })
  })
})

describe('saving through tools', () => {
  it('leaves what is not named as it is, and makes a learning with its parts in one call', async () => {
    const org = await organization()
    const courseId = await org.collection('Algebra')
    const { token } = await connectAgent(org, org.owner)
    await initialize(token)
    const { isError, body } = await callTool(token, 'save_learning', { courseId, title: 'Lines', description: 'Straight ones.', modules: [{ title: 'Slope', lectures: [{ title: 'Rise and run', objectives: 'Read a slope.' }, { title: 'Steepness' }] }, { title: 'Meeting' }] })
    expect(isError, JSON.stringify(body)).toBe(false)
    expect(body.modules.map((entry: { module: { title: string }; lectures: { title: string }[] }) => [entry.module.title, entry.lectures.map(lecture => lecture.title)])).toEqual([['Slope', ['Rise and run', 'Steepness']], ['Meeting', []]])
    const learningId = body.learning.id
    const read = async () => (await callTool(token, 'open', { kind: 'learning', id: learningId })).body.workspace
    const lecture = body.modules[0].lectures[0]
    expect((await callTool(token, 'save_learning', { learningId, revision: 0, title: 'Straight lines' })).body.learning).toMatchObject({ title: 'Straight lines', revision: 1 })
    expect((await callTool(token, 'save_module', { learningId, moduleId: body.modules[0].module.id, revision: 0, description: 'How steep.' })).body.module).toMatchObject({ title: 'Slope', revision: 1 })
    expect((await callTool(token, 'save_lecture', { learningId, lectureId: lecture.id, revision: 0, title: 'Reading a slope' })).body.lecture).toMatchObject({ title: 'Reading a slope', revision: 1 })
    const now = await read()
    expect(now.learning).toMatchObject({ title: 'Straight lines', description: 'Straight ones.' })
    expect(now.modules[0]).toMatchObject({ title: 'Slope', description: 'How steep.' })
    expect(now.lectures.find((entry: { id: string }) => entry.id === lecture.id)).toMatchObject({ title: 'Reading a slope', objectives: 'Read a slope.', practice: null })
    // Not over a change it has not seen, and not half named.
    expect(await callTool(token, 'save_lecture', { learningId, lectureId: lecture.id, revision: 0, title: 'Late' })).toMatchObject({ isError: true, body: { error: 'management_conflict', current: { title: 'Reading a slope' } } })
    expect(await callTool(token, 'save_lecture', { learningId, lectureId: lecture.id, title: 'No revision' })).toMatchObject({ isError: true, body: { error: 'invalid_request', issues: [expect.stringContaining('revision')] } })
  })
})

describe('what stays with people', () => {
  it('is their own study and account, whatever roles the agent holds, and one that only reads writes nothing', async () => {
    const { org, learning, lecture, collection, reference: { materialId } } = await staffed()
    const { token } = await agentSession(org, org.owner)
    const at = (path: string) => `/orgs/${org.id}${path}`
    expect((await asAgent(token, at(`/authoring/learnings/${learning}`))).status).toBe(200)
    const closed: [string, string, unknown?][] = [
      ['/session', 'GET'], ['/home', 'GET'], ['/courses', 'GET'], [`/courses/${collection}/home`, 'PUT', { shown: true }], ['/practice/attempts', 'GET'], ['/practice/sets', 'GET'],
      [`/members/${org.owner.id}`, 'DELETE'], [`/members/${org.owner.id}/recovery`, 'POST', { removeSignInMethods: false }],
      [`/learnings/${learning}/mistakes`, 'GET'], [`/learnings/${learning}/lectures/${lecture}/progress`, 'PUT', { revision: 0, step: 1 }],
    ]
    for (const [path, method, body] of closed) expect([path, method, (await asAgent(token, at(path), method, body)).status]).toEqual([path, method, 403])
    // Nor what a person keeps on their Home.
    expect((await asAgent(token, at('/materials?home=1'))).status).toBe(400)
    // Their account is not the agent's, and the session endpoint shows only a browser's own session.
    for (const path of ['/account/sign-in-methods', '/platform/organizations']) expect((await asAgent(token, path)).status).toBe(401)
    expect((await json(await asAgent(token, '/auth/session'))).account).toBeNull()

    const reader = await agentSession(org, org.owner, [{ scope: collection, role: 'publisher', expiresAt: null }])
    const writes: [string, string, unknown?][] = [
      [`/authoring/lectures/${lecture}/lesson`, 'PUT', lessonSave(1, sampleLesson())], [`/authoring/lectures/${lecture}/media`, 'POST', { prompt: 'A diagram' }],
      [`/materials/${newId()}`, 'PUT', { collectionId: collection, revision: null, title: 'Notes', edition: '', sourceUrl: '', practiceSetIds: [], file: null }],
      [`/materials/${materialId}/sections`, 'PUT', { save: newId(), from: 0, sections: [], last: true }],
      [`/authoring/learnings/${learning}`, 'PUT', { title: 'Renamed', description: '', references: [], revision: 0 }],
      [`/learnings/${learning}/materials/${newId()}`, 'PUT', { title: 'Mine', file: null }],
    ]
    for (const [path, method, body] of writes) expect([path, [403, 404].includes((await asAgent(reader.token, at(path), method, body)).status)]).toEqual([path, true])
    expect((await asAgent(reader.token, at(`/materials/${materialId}/revisions/0`))).status).toBe(200)
    expect((await json(await asAgent(reader.token, at(`/authoring/learnings/${learning}`)))).workspace.learning.title).toBe('Foundations')
  })

  it('sends every tool\'s request to a route the application Worker serves', async () => {
    const org = await organization()
    const { token } = await agentSession(org, org.owner)
    // The MCP server in front of a stand-in application that records each request a tool makes.
    const requests: { method: string; url: string }[] = []
    const known = newId()
    const handler = mcpHandler(request => {
      requests.push({ method: request.method, url: request.url })
      // What is saved is read first, so it has something of every kind.
      return Response.json({ passages: [], collection: {}, workspace: { learning: {}, modules: [{ id: known }] }, learning: {}, module: {}, lecture: {}, practiceSet: {}, exam: {} })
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
    const lecture = { learningId: newId(), title: 'Lecture', objectives: '', references: [], practice: null }
    const learning = { title: 'Learning', description: '', references: [] }
    const course = { title: 'Course', summary: '', subjectId: null }
    const terms = { courseId: newId(), title: 'Exam', minutes: 60, passPercent: 70, sections: [{ setId: newId(), count: 2 }] }
    const batch = { materialId: newId(), save: newId(), from: 0, sections: [{ id: newId(), locator: 'p. 1', text: 'Text', format: 'plain' }], last: true }
    const question = { item: { prompt: 'Which?', interaction: { kind: 'textEntry', blanks: [{ accepted: ['this'] }] } } }
    // Each tool with arguments that take each way its request is built.
    const calls: [string, object][] = [
      ...['learnings', 'materials', 'own_places'].map((what): [string, object] => ['list', { to: 'study', what }]), ['list', { to: 'study', what: 'materials', courseId: newId(), title: 'Guide', cursor: 'next' }],
      ['list', { to: 'prepare', what: 'courses' }], ...['learnings', 'materials', 'practice_sets', 'exams'].map((what): [string, object] => ['list', { to: 'prepare', what, courseId: newId(), cursor: 'next' }]),
      ...['groups', 'people', 'roles', 'requests', 'settings'].map((what): [string, object] => ['list', { to: 'manage', what }]),
      ...['course', 'learning', 'lecture', 'practice_set', 'exam', 'material', 'group', 'person', 'access'].map((kind): [string, object] => ['open', { kind, id: newId() }]), ['open', { kind: 'lecture', id: newId(), cursor: '0' }],
      ['checkpoint_questions', { learningId: newId(), setId: newId(), version: 1 }],
      ['search_materials', { question: 'What is it?' }], ['search_materials', { question: 'What is it?', courseId: newId() }],
      ['read_material', { materialId: newId(), revision: 1 }], ['read_material', { materialId: newId(), revision: 1, from: 2, sectionIds: [newId()] }],
      ['check_lesson', { lectureId: newId() }], ['check_lesson', { lectureId: newId(), cursor: '3' }],
      ['save_course', course], ['save_course', { ...course, courseId: newId(), revision: 0 }],
      ['save_learning', { ...learning, courseId: newId(), modules: [{ title: 'Module', lectures: [{ title: 'Lecture' }] }] }], ['save_learning', { ...learning, learningId: newId(), revision: 0 }],
      ['save_module', { learningId: newId(), title: 'Module', description: '' }], ['save_module', { moduleId: known, learningId: newId(), title: 'Module', revision: 0 }],
      ['save_lecture', { ...lecture, moduleId: newId() }], ['save_lecture', { ...lecture, lectureId: newId(), revision: 0 }],
      ['order_syllabus', { learningId: newId(), modules: [] }],
      ['write_lesson', { lectureId: newId(), revision: 0, lang: 'en', order: ['p1'], pages: [] }],
      ['add_lesson_media', { lectureId: newId(), image: pixel.split(',')[1] }], ['add_lesson_media', { lectureId: newId(), animation: JSON.parse(new TextDecoder().decode(lottie)) }],
      ['add_lesson_media', { lectureId: newId(), prompt: 'A diagram' }], ['prepare_narration', { lectureId: newId() }],
      ['save_material', { courseId: newId(), title: 'Notes' }], ['save_material', { learningId: newId(), title: 'Mine' }],
      ['write_material_sections', batch], ['write_material_sections', { ...batch, learningId: newId() }],
      ['save_practice_set', { courseId: newId(), title: 'Drill', questions: [question] }], ['save_exam', terms], ['save_exam', { ...terms, examId: newId(), revision: 0 }],
      ['publish', { kind: 'course', id: newId() }], ['publish', { kind: 'learning', id: newId(), parts: [{ kind: 'learning', id: newId(), revision: 0 }] }],
      ...['material', 'practice_set', 'exam'].map((kind): [string, object] => ['publish', { kind, id: newId(), revision: 1 }]),
      ...['course', 'material', 'exam', 'learning', 'module', 'lecture', 'guide'].map((kind): [string, object] => ['publish', { kind, id: newId(), withdraw: true }]),
      ['set_access', { place: newId(), give: { to: newId(), role: 'learner', until: null } }], ['set_access', { place: newId(), take: { from: newId(), role: 'learner' } }],
      ['set_access', { place: newId(), open: { opening: 'free', expected: null } }], ['set_access', { place: newId(), refuse: { member: newId(), reason: '' } }],
      ['save_group', { name: 'Evening' }], ['save_group', { groupId: newId(), name: 'Evening', revision: 0 }], ['save_group', { groupId: newId(), add: 'a@b.example' }], ['save_group', { groupId: newId(), remove: newId() }],
      ['save_settings', { section: 'subjects', value: [], expected: [] }],
    ]
    // The guide makes no request, and a view and a correction read the page first (`a lesson an agent looks at`, below).
    const listed = (await rpc('tools/list')).tools.map((tool: { name: string }) => tool.name).filter((name: string) => !['guide', 'view_page', 'correct_page'].includes(name))
    expect([...new Set(calls.map(([name]) => name))].sort()).toEqual(listed.sort())
    for (const [name, args] of calls) {
      const result = await rpc('tools/call', { name, arguments: args })
      expect(result.isError, `${name}: ${JSON.stringify(result)}`).toBe(false)
    }
    expect(requests.length).toBeGreaterThan(calls.length)
    // Unsigned, a route the application serves asks for a session; a path or method it does not serve is not found.
    for (const { method, url } of requests) {
      const response = await env.APP.fetch(new Request(url, { method, headers: { Origin: origin } }))
      expect([method, url, response.status]).toEqual([method, url, 401])
    }
    expect((await env.APP.fetch(new Request(`${origin}${api}/orgs/${org.id}/authoring/lecture/${newId()}`, { headers: { Origin: origin } }))).status).toBe(404)
  })
})

describe('a lesson an agent looks at', () => {
  /** A view of page `page` of the lecture as the agent of `token` gets it: whether it failed, what it says, and its picture. */
  async function view(token: string, args: object) {
    const { data } = await mcp(token, 'tools/call', { name: 'view_page', arguments: args })
    const { isError, content: [said, picture] } = data.result as { isError?: boolean; content: { type: string; text: string; data: string; mimeType: string }[] }
    return { isError: !!isError, body: JSON.parse(said!.text), picture }
  }
  const lessonView = (cookie?: string, path = '') => call(`${api}/lesson-view${path}`, { cookie })

  it('is one page of the draft, drawn by the site\'s own browser with a ticket that opens nothing else', async () => {
    const { org, staff, author: staffAuthor, lecture: lectureId, revision } = await staffed()
    await artist(org, staff)
    const { token } = await connectAgent(org, staff)
    await initialize(token)
    const media = (await callTool(token, 'add_lesson_media', { lectureId, prompt: 'One winding.' })).body.id as string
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
    expect((await call(org.path(`/authoring/lectures/${lectureId}`), { cookie: ticket })).status).toBe(401)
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
    const [connected] = await connectedAgents(staff.cookie)
    await expectStatus(call(`${api}/account/agents/${org.id}/${connected.id}`, { cookie: staff.cookie, method: 'DELETE' }), 204)
    expect((await lessonView(ticket)).status).toBe(404)
  })

  it('is corrected a part at a time, and the rest stays as it is', async () => {
    const { org, staff, author: staffAuthor, lecture: lectureId, revision } = await staffed()
    const { token } = await connectAgent(org, staff)
    await initialize(token)
    const lesson = sampleLesson()
    lesson.pages.push({
      id: 'p2', regions: [{ id: 'more', kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: ['one', 'two'].map(id => ({ id, region: 'more', kind: 'heading' as const, text: `Part ${id}` })),
      steps: ['one', 'two'].map(id => ({ id: `show-${id}`, say: `This is ${id}.`, ops: [{ op: 'add' as const, id }] })),
    })
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    const pages = async () => lessonRead(await callTool(token, 'open', { kind: 'lecture', id: lectureId })).pages as LessonPage[]
    const correct = (at: number, changes: object, page = 2) => callTool(token, 'correct_page', { lectureId, revision: at, page, ...changes })

    expect(await correct(revision + 1, {
      replace: [{ id: 'one', find: 'Part', with: 'Section' }, { id: 'show-two', find: 'is two', with: 'comes first' }],
      objects: [{ id: 'three', region: 'more', kind: 'text', text: 'Three.' }], steps: [{ id: 'show-three', say: '', ops: [{ op: 'add', id: 'three' }] }],
      stepOrder: ['show-two', 'show-one', 'show-three'],
    })).toEqual({ isError: false, body: { revision: revision + 2, problems: [] } })
    const corrected = {
      ...lesson.pages[1], objects: [{ id: 'one', region: 'more', kind: 'heading', text: 'Section one' }, lesson.pages[1]!.objects[1], { id: 'three', region: 'more', kind: 'text', text: 'Three.', color: 'ink' }],
      steps: [{ id: 'show-two', say: 'This comes first.', ops: [{ op: 'add', id: 'two' }] }, lesson.pages[1]!.steps[0], { id: 'show-three', say: '', ops: [{ op: 'add', id: 'three' }] }],
    }
    expect(await pages()).toEqual([lesson.pages[0], { ...corrected, objects: corrected.objects.map(object => expect.objectContaining(object!)) }])
    expect((await agentsOf('lecture.lesson_written', lectureId)).at(-1)).toBe('Study Agent')
    expect(await correct(revision + 2, { remove: ['three', 'show-three'] })).toMatchObject({ isError: false, body: { revision: revision + 3 } })
    const before = await pages()
    expect(before[1]!.objects.map(object => object.id)).toEqual(['one', 'two'])

    // What does not fit says which part is wrong, and saves nothing.
    const refused = async (changes: object, issue: string) =>
      expect(await correct(revision + 3, changes)).toMatchObject({ isError: true, body: { error: 'invalid_request', issues: [expect.stringContaining(issue)] } })
    await refused({ remove: ['two'] }, 'show-two.ops.0: This page has no object "two"')
    await refused({ objects: [{ id: 'one', colour: 'red' }] }, 'one: ')
    await refused({ replace: [{ id: 'one', find: 'Part', with: 'x' }] }, '"one" does not have the text "Part"')
    await refused({ replace: [{ id: 'one', find: 'o', with: 'x' }] }, 'times')
    await refused({ replace: [{ id: 'four', find: 'o', with: 'x' }] }, 'no part "four"')
    await refused({ steps: [{ id: 'one', say: '' }] }, 'one of the page\'s objects')
    await refused({ stepOrder: ['show-one'] }, 'show-two, show-one')
    expect(await correct(revision + 2, { remove: ['one'] })).toMatchObject({ isError: true, body: { error: 'invalid_request' } })
    expect(await correct(revision + 2, { objects: [{ id: 'one', text: 'Late' }] })).toMatchObject({ isError: true, body: { error: 'management_conflict' } })
    expect(await correct(revision + 3, {}, 3)).toMatchObject({ isError: true, body: { error: 'not_found' } })
    expect(await pages()).toEqual(before)

    // A page written without an order goes last.
    const { lang } = lesson
    const third = { ...lesson.pages[1]!, id: 'p3', regions: [{ ...lesson.pages[1]!.regions[0]!, id: 'last' }], objects: [{ id: 'end', region: 'last', kind: 'text', text: 'The end.' }], steps: [{ id: 'finish', say: '', ops: [{ op: 'add', id: 'end' }] }] }
    expect((await callTool(token, 'write_lesson', { lectureId, revision: revision + 3, lang, pages: [third] })).isError).toBe(false)
    expect((await pages()).map(page => page.id)).toEqual(['p1', 'p2', 'p3'])
  })

  it('answers why there is no picture', async () => {
    const { org, staff, lecture: lectureId } = await staffed()
    const { token } = await connectAgent(org, staff)
    await initialize(token)
    browserDouble.answerNext(429)
    expect(await view(token, { lectureId, page: 1 })).toMatchObject({ isError: true, body: { error: 'rate_limited' } })
    browserDouble.answerNext(500)
    expect(await view(token, { lectureId, page: 1 })).toMatchObject({ isError: true, body: { error: 'lesson_view_failed' } })
  })

  it('comes with a guide in topics', async () => {
    const org = await organization()
    const { token } = await connectAgent(org, org.owner)
    await initialize(token)
    const guide = async (args: object) => (await mcp(token, 'tools/call', { name: 'guide', arguments: args })).data.result.content[0].text as string
    for (const topic of ['course', 'practice', 'lesson', 'look', 'format', 'figures', 'motion', 'questions', 'review']) expect(await guide({ topic })).toMatch(/^# /)
  })
})

describe('agent connections over time', () => {
  it('lists connected agents in a browser, and disconnecting one ends its access', async () => {
    const [org, second] = [await organization('First'), await organization('Second')]
    await org.member('connected', 'learner')
    const me = await second.member('connected', 'learner')
    const { token } = await connectAgent(org, me, null, 'Revocable Agent')
    const kept = await connectAgent(second, me, null, 'Kept Agent')
    await initialize(token)
    expect((await callTool(token, 'list', { to: 'study', what: 'learnings' })).isError).toBe(false)

    const agents = await connectedAgents(me.cookie)
    expect(agents).toEqual([
      { id: expect.any(String), organization: { id: second.id, name: 'Second' }, clientName: 'Kept Agent', redirectHost: 'agent.example', roles: null, createdAt: expect.any(Number) },
      { id: expect.any(String), organization: { id: org.id, name: 'First' }, clientName: 'Revocable Agent', redirectHost: 'agent.example', roles: null, createdAt: expect.any(Number) },
    ])
    const disconnect = (cookie: string, organizationId: string) => call(`${api}/account/agents/${organizationId}/${agents[1].id}`, { cookie, method: 'DELETE' })
    // Only its own person ends it, where it is, also while the organization suspends them.
    expect((await disconnect(org.owner.cookie, org.id)).status).toBe(404)
    expect((await disconnect(me.cookie, second.id)).status).toBe(404)
    await sql("UPDATE memberships SET status = 'suspended' WHERE organization_id = ? AND account_id = ?", org.id, me.account)
    await expectInvalidToken(token)
    await expectStatus(disconnect(me.cookie, org.id), 204)
    expect(await connectedAgents(me.cookie)).toEqual([agents[0]])
    expect(await count('SELECT COUNT(*) AS count FROM sessions WHERE account_id = ? AND agent = 1', me.account)).toBe(1)
    expect((await agentAudits(org)).map(event => event.action)).toEqual(['agent.connected', 'agent.disconnected'])
    expect((await initialize(kept.token)).status).toBe(200)
  })

  it('ends an agent\'s connection with its session, however the session ends', async () => {
    const org = await organization()
    const expiring = await org.member('expiring', 'learner')
    const expired = await connectAgent(org, expiring)
    await initialize(expired.token)
    await sql('UPDATE sessions SET expires_at = ? WHERE account_id = ? AND agent = 1', Date.now() - 1, expiring.account)
    await expectInvalidToken(expired.token)
    expect(await connectedAgents(expiring.cookie)).toEqual([])

    const suspended = await org.member('suspended', 'learner')
    const agent = await connectAgent(org, suspended)
    await expectStatus(org.call(org.owner, `/members/${suspended.id}/status`, 'PUT', { suspended: true }), 204)
    await expectInvalidToken(agent.token)
  })

  it('revokes an agent\'s OAuth grant wherever its session ends, so no refresh token outlives it', async () => {
    const org = await organization()
    /** The status and error the token endpoint answers `agent`'s refresh token with. */
    const refreshed = async ({ clientId, tokens }: Awaited<ReturnType<typeof connectAgent>>) => {
      const response = await refreshTokens(clientId, tokens.refresh_token!)
      return [response.status, (await response.json() as { error?: string }).error]
    }
    const revoked = [400, 'invalid_grant']

    // Disconnecting one agent revokes its grant alone.
    const me = await org.member('grant-owner', 'learner')
    const [kept, disconnected] = [await connectAgent(org, me, null, 'Kept Agent'), await connectAgent(org, me, null, 'Gone Agent')]
    const gone = (await connectedAgents(me.cookie)).find((agent: { clientName: string }) => agent.clientName === 'Gone Agent')
    await expectStatus(call(`${api}/account/agents/${org.id}/${gone.id}`, { cookie: me.cookie, method: 'DELETE' }), 204)
    expect(await refreshed(disconnected)).toEqual(revoked)
    expect((await refreshed(kept))[0]).toBe(200)

    // Staff ending the person's sessions, recovering them without their sign-in methods or deleting them, and deleting one's own account, revokes them all.
    const ends = [
      (member: string) => org.call(org.owner, `/members/${member}/sessions`, 'DELETE'),
      (member: string) => org.call(org.owner, `/members/${member}/recovery`, 'POST', { removeSignInMethods: true }),
      (member: string) => org.call(org.owner, `/members/${member}`, 'DELETE'),
      (_member: string, cookie: string) => call(`${api}/account`, { cookie, method: 'DELETE' }),
    ]
    for (const [index, end] of ends.entries()) {
      const person = await org.member(`grant-account-${index}`, 'learner')
      const agent = await connectAgent(org, person)
      const response = await end(person.id, person.cookie)
      expect(response.status, String(index)).toBeLessThan(300)
      await response.arrayBuffer()
      expect(await refreshed(agent), String(index)).toEqual(revoked)
    }
  })

  it('leaves the agents someone has in another organization when they are deleted here', async () => {
    const [here, there] = [await organization(), await organization()]
    const leaving = await here.member('leaving', 'learner')
    const me = await there.member('leaving', 'learner')
    const [ended, kept] = [await connectAgent(here, me), await connectAgent(there, me)]
    await expectStatus(here.call(here.owner, `/members/${leaving.id}`, 'DELETE'), 204)
    await expectInvalidToken(ended.token)
    expect((await refreshTokens(kept.clientId, kept.tokens.refresh_token!)).status).toBe(200)
  })

  it('limits the agents one person connects, counting only live ones', async () => {
    const org = await organization()
    const busy = await org.member('busy', 'learner')
    for (let index = 0; index < agentLimits.connections; index++) await agentSession(org, busy)
    expect(await agentSession(org, busy)).toBeNull()
    await sql('UPDATE sessions SET expires_at = 1 WHERE token_digest = (SELECT session_digest FROM agent_connections WHERE member_id = ? LIMIT 1)', busy.id)
    await connectAgent(org, busy, null, 'The last one')
    const { challenge } = await pkce()
    const page = await openConsent(busy.cookie, authorizePath(await registerClient('One too many'), challenge))
    expect(await json(await answerConsent(page.cookie, page.handle, { organization: org.id, roles: null }), 409)).toEqual({ error: 'agent_limit' })
    // The refusal leaves the request open: denying it then tells the agent.
    const denied = new URL((await json(await answerConsent(page.cookie, page.handle, null))).redirectTo)
    expect([denied.searchParams.get('error'), denied.searchParams.get('state')]).toEqual(['access_denied', 'agent-state'])
  })
})

describe('agent session trust', () => {
  it('accepts an agent session only from the MCP server\'s own requests, and never mixes the two kinds of session', async () => {
    const [org, other] = [await organization(), await organization()]
    const me = await org.member('trusting', 'learner')
    await other.member('trusting', 'learner')
    const { token } = await agentSession(org, me)
    expect((await asAgent(token, `/orgs/${org.id}/learnings`)).status).toBe(200)
    // It is nobody in another organization of its person.
    expect((await asAgent(token, `/orgs/${other.id}/learnings`)).status).toBe(404)
    // From outside, the site strips the header: the request is anonymous.
    expect((await call(org.path('/learnings'), { headers: { [AGENT_SESSION_HEADER]: token } })).status).toBe(401)
    // An agent's token is not a browser session: it opens nothing of its person's own, even as a cookie.
    const cookie = `${me.cookie.split('=')[0]}=${token}`
    expect((await call(org.path('/practice/attempts'), { cookie })).status).toBe(404)
    expect(await account(cookie)).toBeNull()
    expect(sessionToken(me.cookie)).not.toBe(token)
  })
})
