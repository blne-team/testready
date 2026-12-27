import { env } from 'cloudflare:workers'
import { newId, siteLimitDefaults, type ItemPage, type ListedOrganization, type Member, type MemberDetail } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { api, call, claimLink, expectStatus, json, linkToken, openLink, passkeySignIn } from './helpers/api'
import { count, sql } from './helpers/fixtures'
import { operator, organization, type TestMember, type TestOrganization } from './helpers/organizations'

const members = async (org: TestOrganization, who: TestMember, query = ''): Promise<Member[]> => (await json(await org.call(who, `/members${query}`))).items
const suspend = (org: TestOrganization, who: TestMember, id: string, suspended = true) => org.call(who, `/members/${id}/status`, 'PUT', { suspended })
const recover = (org: TestOrganization, who: TestMember, id: string, removeSignInMethods = false) => org.call(who, `/members/${id}/recovery`, 'POST', { removeSignInMethods })

describe('creating an organization', () => {
  const create = (cookie: string | undefined, body: object = {}) =>
    call(`${api}/platform/organizations`, { cookie, method: 'POST', body: { name: 'Acme', slug: `acme-${newId().slice(-12)}`, owner: { name: 'Olivia', email: null }, ...body } })

  it('is an operator\'s, who gets no access to it', async () => {
    const { cookie } = await operator()
    const { organization: created, ownerLink } = await json(await create(cookie), 201)
    expect((await call(`${api}/orgs/${created.id}/session`, { cookie })).status).toBe(404)
    const owner = await claimLink(linkToken(ownerLink.url))
    const opened = await json(await call(`${api}/orgs/${created.id}/session`, { cookie: owner.cookie }))
    expect(opened).toMatchObject({ organization: created, member: { name: 'Olivia' }, languages: { default: 'en' }, media: [], uploadBytes: siteLimitDefaults.uploadBytes })
    expect(opened.held).toEqual(expect.arrayContaining(['organization.close', 'content.write', 'learning.view']))
    expect((await create(owner.cookie)).status).toBe(403)
    // Operators find every organization, with whom to ask about it.
    const listed: ListedOrganization[] = []
    for (let cursor: string | null = ''; cursor !== null;) {
      const page: ItemPage<ListedOrganization> = await json(await call(`${api}/platform/organizations${cursor && `?cursor=${encodeURIComponent(cursor)}`}`, { cookie }))
      listed.push(...page.items)
      cursor = page.nextCursor
    }
    expect(listed.find(entry => entry.id === created.id)).toMatchObject({ name: 'Acme', status: 'active', members: 1, owners: [{ name: 'Olivia', email: null, status: 'active' }] })
    expect((await call(`${api}/platform/organizations`, { cookie: owner.cookie })).status).toBe(403)
    expect((await create(undefined)).status).toBe(401)
  })

  it('lets everyone who joins know of every course and open none, until staff decide otherwise', async () => {
    const { organization: created, ownerLink } = await json(await create((await operator()).cookie), 201)
    const owner = await claimLink(linkToken(ownerLink.url))
    const as = (cookie: string | undefined, path: string, method = 'GET', body?: unknown) => call(`${api}/orgs/${created.id}${path}`, { cookie, method, body })
    const { collection } = await json(await as(owner.cookie, '/collections', 'POST', { title: 'Physics' }), 201)
    const { link } = await json(await as(owner.cookie, '/members', 'POST', { name: 'Newcomer', email: null, groupIds: [] }), 201)
    const newcomer = await claimLink(linkToken(link.url))
    const courses = async () => (await json(await as(newcomer.cookie, '/courses'))).items.map((course: { title: string; opens: string }) => [course.title, course.opens])
    // One that is not open to learners yet is not theirs to know of.
    expect(await courses()).toEqual([])
    await expectStatus(as(owner.cookie, `/collections/${collection.id}/publication`, 'PUT'), 200)
    expect(await courses()).toEqual([['Physics', 'none']])
    expect((await json(await as(newcomer.cookie, '/session'))).held).toEqual(['content.discover'])
    await expectStatus(as(owner.cookie, `/access/${created.id}/${created.id}/preview-visitor`, 'DELETE'), 204)
    expect(await courses()).toEqual([])
  })

  it('needs an address no other organization has, in the form of an address', async () => {
    const { cookie } = await operator()
    const slug = `taken-${newId().slice(-12)}`
    await expectStatus(create(cookie, { slug }), 201)
    expect(await json(await create(cookie, { slug }), 409)).toEqual({ error: 'slug_taken' })
    for (const bad of ['A', 'Upper', 'two words', '-edge', 'edge-', 'a--b', 'x'.repeat(41)]) expect((await create(cookie, { slug: bad })).status, bad).toBe(400)
  })
})

describe('members', () => {
  it('are listed to staff who may read them, a page at a time, and to nobody else', async () => {
    const org = await organization()
    const people = await org.member('people', 'people-manager')
    const learner = await org.member('learner', 'learner')
    const elsewhere = await (await organization()).member('elsewhere', 'administrator')
    await org.invite(org.owner, { name: 'Ines Invited', email: 'ines@example.test' })
    expect((await members(org, people)).map(member => [member.name, member.status])).toEqual([['Olivia Owner', 'active'], ['people', 'active'], ['learner', 'active'], ['Ines Invited', 'invited']])
    expect((await members(org, people, '?q=INES@')).map(member => member.name)).toEqual(['Ines Invited'])
    expect(await members(org, people, '?status=suspended')).toEqual([])
    expect((await org.call(learner, '/members')).status).toBe(403)
    expect((await org.call(elsewhere, '/members')).status).toBe(404)
  })

  it('have a page of their own, offering staff what they may do to them and no more', async () => {
    const [org, elsewhere] = [await organization(), await organization()]
    const [people, support] = [await org.member('people', 'people-manager'), await org.member('support', 'account-recovery')]
    const learner = await org.member('learner', 'learner')
    const group = await org.group('Readers', learner.id)
    await org.give(group, 'practice-learner', await org.collection('Physics'))
    await org.agent(learner)
    const page = async (who: TestMember, id = learner.id): Promise<MemberDetail> => json(await org.call(who, `/members/${id}`))
    const seen = await page(org.owner)
    expect(seen).toMatchObject({ member: { id: learner.id, name: 'learner' }, actions: ['suspend', 'recover', 'end_sessions', 'delete'], groups: [{ id: group, name: 'Readers' }], agents: [{ name: 'Agent' }],
      storage: { own: null, source: 'organization', used: { fileBytes: 0 } } })
    expect(seen.access!.items.map(entry => [entry.roleId, entry.scope.name, entry.principal.name]).sort()).toEqual([['learner', 'Acme', 'learner'], ['practice-learner', 'Physics', 'Readers']])
    expect(await page(people)).toMatchObject({ actions: ['suspend'], storage: null })
    expect(await page(support)).toMatchObject({ actions: ['recover', 'end_sessions'], groups: null, access: null, storage: null })
    // What would be refused is not offered: the last owner, someone with more rights, an account that belongs elsewhere too.
    expect((await page(org.owner, org.owner.id)).actions).toEqual([])
    expect((await page(people, org.owner.id)).actions).toEqual([])
    await elsewhere.member('learner')
    expect((await page(support)).actions).toEqual([])
    const { member: invited } = await org.invite(org.owner)
    expect((await page(org.owner, invited.id)).actions).toEqual(['renew_invitation', 'withdraw_invitation', 'delete'])
    expect((await org.call(learner, `/members/${learner.id}`)).status).toBe(403)
  })

  it('are invited into groups only by staff who could give the groups\' roles', async () => {
    const org = await organization()
    const people = await org.member('people', 'people-manager')
    const [readers, leads] = [await org.group('Readers'), await org.group('Leads')]
    await org.give(readers, 'learner')
    await org.give(leads, 'author', await org.collection())
    const invite = (who: TestMember, groupIds: string[], email: string | null = null) => org.call(who, '/members', 'POST', { name: 'Bob', email, groupIds })
    await expectStatus(invite(people, [readers]), 201)
    expect(await json(await invite(people, [leads]), 409)).toEqual({ error: 'management_conflict' })
    expect((await invite(people, [newId()])).status).toBe(409)
    await expectStatus(invite(org.owner, [leads], 'bob@example.test'), 201)
    expect(await json(await invite(org.owner, [], 'BOB@example.test'), 409)).toEqual({ error: 'email_taken' })
    expect((await invite(await org.member('support', 'account-recovery'), [])).status).toBe(403)
    // The same address is free in another organization.
    const other = await organization()
    await other.invite(other.owner, { email: 'bob@example.test' })
  })

  it('leave nothing when an invitation is withdrawn, which only an unused one can be', async () => {
    const org = await organization()
    const people = await org.member('people', 'people-manager')
    const { member, link } = await org.invite(people, { email: 'alice@example.test' })
    await expectStatus(org.call(people, `/members/${member.id}/invitation`, 'DELETE'), 204)
    expect((await openLink(linkToken(link.url))).response.status).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM resources WHERE id = ?', member.id)).toBe(0)
    expect((await org.audited()).at(-1)).toMatchObject({ action: 'member.invitation_revoked', actor: people.id, target: member.id, detail: JSON.stringify({ name: 'Alice', email: 'alice@example.test' }) })
    expect((await org.call(people, `/members/${member.id}/invitation`, 'DELETE')).status).toBe(404)
    const learner = await org.member('learner', 'learner')
    expect((await org.call(people, `/members/${learner.id}/invitation`, 'DELETE')).status).toBe(409)
  })

  it('lose this organization at once when suspended, and nothing else', async () => {
    const [here, there] = [await organization(), await organization()]
    const alice = await here.member('alice', 'learner')
    const elsewhere = await there.member('alice', 'learner')
    await expectStatus(suspend(here, here.owner, alice.id), 204)
    expect((await here.call(alice, '/session')).status).toBe(404)
    expect((await there.call(elsewhere, '/session')).status).toBe(200)
    const { memberships } = await json(await call(`${api}/auth/session`, { cookie: alice.cookie }))
    expect(memberships.map((entry: { organization: { id: string }; status: string }) => [entry.organization.id, entry.status]).sort()).toEqual([[here.id, 'suspended'], [there.id, 'active']].sort())
    expect(await json(await suspend(here, here.owner, alice.id), 409)).toEqual({ error: 'management_conflict' })
    await expectStatus(suspend(here, here.owner, alice.id, false), 204)
    expect((await here.call(alice, '/session')).status).toBe(200)
  })

  it('are managed only by staff who could give them every staff permission they hold, and never by themselves', async () => {
    const org = await organization()
    const people = await org.member('people', 'people-manager')
    const [learner, auditor, lead] = [await org.member('learner', 'learner'), await org.member('auditor', 'auditor'), await org.member('lead')]
    await org.give(await org.group('Leads', lead.id), 'author', await org.collection())
    await expectStatus(suspend(org, people, learner.id), 204)
    for (const who of [auditor, lead, org.owner, people]) expect((await suspend(org, people, who.id)).status, who.id).toBe(who === org.owner ? 409 : 404)
    // An administrator could give both of those roles, but not an owner's.
    const administrator = await org.member('administrator', 'administrator')
    for (const who of [auditor, lead]) await expectStatus(suspend(org, administrator, who.id), 204)
    await org.give((await org.member('second owner')).id, 'owner')
    expect((await suspend(org, administrator, org.owner.id)).status).toBe(404)
  })

  it('always include an owner', async () => {
    const org = await organization()
    const second = await org.member('second', 'owner')
    await expectStatus(suspend(org, second, org.owner.id), 204)
    expect((await org.call(second, `/members/${second.id}`, 'DELETE')).status).toBe(409)
    // A suspended owner does not count.
    const third = await org.member('third', 'owner')
    await expectStatus(org.call(third, `/members/${second.id}`, 'DELETE'), 204)
    expect(await json(await suspend(org, third, third.id), 409)).toEqual({ error: 'last_owner' })
  })

  it('are deleted with their records here, while their account and its other memberships stay', async () => {
    const [here, there] = [await organization(), await organization()]
    const alice = await here.member('alice', 'learner')
    const elsewhere = await there.member('alice', 'learner')
    await here.agent(alice)
    await sql("INSERT INTO conversations (organization_id, id, member_id, title, updated_at) VALUES (?, ?, ?, 'Mine', 0)", here.id, newId(), alice.id)
    const administrator = await here.member('administrator', 'administrator')
    expect((await here.call(administrator, `/members/${alice.id}`, 'DELETE')).status).toBe(403)
    expect((await there.call(there.owner, `/members/${alice.id}`, 'DELETE')).status).toBe(404)
    await expectStatus(here.call(here.owner, `/members/${alice.id}`, 'DELETE'), 204)
    for (const [table, column] of [['memberships', 'id'], ['conversations', 'member_id'], ['agent_connections', 'member_id'], ['resource_scopes', 'scope_id'], ['role_assignments', 'principal_id']]) {
      expect(await count(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`, alice.id), table).toBe(0)
    }
    expect(await count('SELECT COUNT(*) AS count FROM sessions WHERE account_id = ? AND agent = 1', alice.account)).toBe(0)
    expect((await there.call(elsewhere, '/session')).status).toBe(200)
    expect((await here.audited()).at(-1)).toMatchObject({ action: 'member.deleted', detail: JSON.stringify({ name: 'alice', email: null }) })
  })
})

describe('recovering an account', () => {
  it('gives a member a new passkey and replaces every way in, when the account belongs here alone', async () => {
    const org = await organization()
    const support = await org.member('support', 'account-recovery')
    const { member, link } = await org.invite(org.owner)
    const alice = await claimLink(linkToken(link.url))
    const { account } = (await env.DB.prepare('SELECT account_id AS account FROM memberships WHERE id = ?').bind(member.id).first<{ account: string }>())!
    await org.agent({ account, id: member.id, cookie: alice.cookie! })
    const recovery = await json(await recover(org, support, member.id, true))
    expect(await count('SELECT COUNT(*) AS count FROM sessions WHERE account_id = ?', account)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM agent_connections WHERE member_id = ?', member.id)).toBe(0)
    expect((await passkeySignIn(alice.passkey)).response.status).toBe(400)
    expect((await json((await openLink(linkToken(recovery.url))).response)).link).toEqual({ purpose: 'recovery', name: 'Alice' })
    const recovered = await claimLink(linkToken(recovery.url))
    await expectStatus(recovered.response, 204)
    expect((await json(await org.call({ cookie: recovered.cookie }, '/session'))).member.id).toBe(member.id)
    expect((await openLink(linkToken(recovery.url))).response.status).toBe(404)
    expect((await org.audited()).map(entry => entry.action).slice(-2)).toEqual(['member.sign_in_methods_removed', 'member.link_issued'])
  })

  it('helps a suspended member too, who signs in only to download their records', async () => {
    const org = await organization()
    const alice = await org.member('alice', 'learner')
    await expectStatus(suspend(org, org.owner, alice.id), 204)
    const link = await json(await recover(org, org.owner, alice.id))
    const recovered = await claimLink(linkToken(link.url))
    await expectStatus(recovered.response, 204)
    expect((await org.call({ cookie: recovered.cookie }, '/groups')).status).toBe(404)
  })

  it('is an operator\'s when the account belongs elsewhere too, whatever its standing there', async () => {
    const [here, there] = [await organization(), await organization()]
    const alice = await here.member('alice', 'learner')
    const elsewhere = await there.member('alice', 'learner')
    await expectStatus(suspend(there, there.owner, elsewhere.id), 204)
    expect(await json(await recover(here, here.owner, alice.id, true), 409)).toEqual({ error: 'operator_required' })
    expect(await json(await here.call(here.owner, `/members/${alice.id}/sessions`, 'DELETE'), 409)).toEqual({ error: 'operator_required' })
    expect((await here.call(alice, '/session')).status).toBe(200)
    const byOperator = (cookie: string, id = alice.account) => call(`${api}/platform/accounts/${id}/recovery`, { cookie, method: 'POST', body: { removeSignInMethods: false } })
    expect((await byOperator(here.owner.cookie)).status).toBe(403)
    const root = await operator()
    const link = await json(await byOperator(root.cookie))
    await expectStatus((await claimLink(linkToken(link.url))).response, 204)
    expect((await byOperator(root.cookie, root.id)).status).toBe(404)
  })

  it('never reaches an operator through an organization they belong to', async () => {
    const org = await organization()
    const root = await org.member('operator')
    await operator()
    expect(await json(await recover(org, org.owner, root.id), 409)).toEqual({ error: 'operator_required' })
  })

  it('ends with a link staff issued when the person joins another organization before using it', async () => {
    const [here, there] = [await organization(), await organization()]
    const alice = await here.member('alice', 'learner')
    const recovery = await json(await recover(here, here.owner, alice.id))
    const { link } = await there.invite(there.owner)
    await expectStatus(call(`${api}/account/memberships`, { method: 'POST', cookie: alice.cookie, body: { token: linkToken(link.url) } }), 201)
    expect((await openLink(linkToken(recovery.url))).response.status).toBe(404)
  })

  it('ends sessions for staff who may, and refuses the rest', async () => {
    const org = await organization()
    const [support, people] = [await org.member('support', 'account-recovery'), await org.member('people', 'people-manager')]
    const alice = await org.member('alice', 'learner')
    expect((await org.call(people, `/members/${alice.id}/sessions`, 'DELETE')).status).toBe(403)
    expect((await org.call(support, `/members/${people.id}/sessions`, 'DELETE')).status).toBe(404)
    await expectStatus(org.call(support, `/members/${alice.id}/sessions`, 'DELETE'), 204)
    expect((await org.call(alice, '/session')).status).toBe(401)
  })
})

describe('a member\'s own settings', () => {
  it('clears the conversation copies already kept when they stop saving them, in this organization only', async () => {
    const [here, there] = [await organization(), await organization()]
    const [alice, elsewhere] = [await here.member('alice', 'learner'), await there.member('alice', 'learner')]
    for (const [org, member] of [[here, alice], [there, elsewhere]] as const) {
      await sql(`INSERT INTO assistant_runs (organization_id, id, member_id, job, conversation_id, started_at, content) VALUES (?, ?, ?, 'guide', ?, 0, '{}')`, org.id, newId(), member.id, newId())
    }
    const kept = (member: TestMember) => count('SELECT COUNT(*) AS count FROM assistant_runs WHERE member_id = ? AND content IS NOT NULL', member.id)
    await expectStatus(here.call(alice, '/preferences', 'PUT', { saveConversations: false }), 204)
    expect((await json(await here.call(alice, '/session'))).member.saveConversations).toBe(false)
    expect([await kept(alice), await kept(elsewhere)]).toEqual([0, 1])
  })
})
