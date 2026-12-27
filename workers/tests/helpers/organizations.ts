import { env } from 'cloudflare:workers'
import { newId, type CreatedOrganization, type MemberInvitation, type Opening } from '@testready/shared'
import { digest } from '../../src/platform/crypto/digest'
import { api, call, claimLink, directSession, expectStatus, json, linkToken, sessionToken } from './api'

const run = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args).run()

/** An operator of the platform, signed in. */
export async function operator(subject = 'operator') {
  const account = await directSession(subject)
  await run('UPDATE accounts SET operator = 1 WHERE id = ?', account.id)
  return account
}

/** A person in an organization: their account, their member id and space (one id), and a browser signed in to it. */
export interface TestMember { account: string; id: string; cookie: string }

/**
 * An organization of its own for a test, with an owner, made through the API, and ways to set people up in it directly. What
 * everyone holds in a new one is taken away, so that people have what the test gives them and nothing else.
 */
export async function organization(name = 'Acme') {
  const slug = `org-${newId().slice(-12)}`
  const created: CreatedOrganization = await json(await call(`${api}/platform/organizations`, {
    cookie: (await operator()).cookie, method: 'POST', body: { name, slug, owner: { name: 'Olivia Owner', email: null } },
  }), 201)
  const { id } = created.organization
  await run('DELETE FROM role_assignments WHERE organization_id = ?1 AND principal_id = ?1', id)
  const { response, cookie } = await claimLink(linkToken(created.ownerLink.url))
  await expectStatus(response, 204)
  const joined = (await env.DB.prepare('SELECT id, account_id AS account FROM memberships WHERE organization_id = ?').bind(id).first<{ id: string; account: string }>())!
  const owner: TestMember = { ...joined, cookie: cookie! }

  const give = (principal: string, role: string, scope = id) =>
    run('INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, created_at) VALUES (?, ?, ?, ?, 0)', id, principal, scope, role)
  return {
    ...created.organization, owner, give,
    /** The address of `path` in the organization, for a request that is not JSON. */
    path: (path: string) => `${api}/orgs/${id}${path}`,
    call: (who: { cookie?: string }, path: string, method = 'GET', body?: unknown) => call(`${api}/orgs/${id}${path}`, { cookie: who.cookie, method, body }),
    /** An active member named `subject` who holds `roles` across the organization. Someone signed in elsewhere in the test is the same person here. */
    async member(subject: string, ...roles: string[]): Promise<TestMember> {
      const account = await directSession(subject)
      const space = newId()
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO resources (organization_id, id, kind) VALUES (?, ?, 'space')`).bind(id, space),
        env.DB.prepare(`INSERT INTO memberships (organization_id, id, account_id, name, status, created_at) VALUES (?, ?, ?, ?, 'active', 0)`).bind(id, space, account.id, subject),
      ])
      await give(space, 'personal', space)
      for (const role of roles) await give(space, role)
      return { account: account.id, id: space, cookie: account.cookie }
    },
    /** Changes who can open an item, from what it was. */
    async opening(item: string, opening: Opening | null, expected: Opening | null = null) {
      await expectStatus(call(`${api}/orgs/${id}/access/${item}/opening`, { cookie: owner.cookie, method: 'PUT', body: { opening, expected } }), 200)
    },
    /** Lets a member open one item and nothing else: it is free, and they may know of it. */
    async letIn(who: string, item: string) {
      await this.opening(item, 'free')
      await give(who, 'preview-visitor', item)
    },
    async group(groupName: string, ...members: string[]) {
      const group = newId()
      await run(`INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'group', ?)`, id, group, id)
      await run('INSERT INTO groups (organization_id, id, name) VALUES (?, ?, ?)', id, group, groupName)
      for (const member of members) await run('INSERT INTO group_members (organization_id, member_id, group_id) VALUES (?, ?, ?)', id, member, group)
      return group
    },
    /** A collection made through the API, not yet open to learners. */
    async collection(title = 'Collection') {
      return (await json(await call(`${api}/orgs/${id}/collections`, { cookie: owner.cookie, method: 'POST', body: { title } }), 201)).collection.id as string
    },
    /** A published learning of a collection, or one member `owner` made from it, written directly. */
    async learning(collection: string, owner: string | null = null) {
      const learning = newId()
      await run(`INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'learning', ?)`, id, learning, owner ?? collection)
      await run(`INSERT INTO learnings (organization_id, id, collection_id, owner_id, draft, published_revision, publication) VALUES (?1, ?2, ?3, ?4, '{}', 0, '{}')`, id, learning, collection, owner)
      return learning
    },
    /** Opens a collection to its learners, or closes it to them. */
    async open(collection: string, opened = true) {
      await expectStatus(call(`${api}/orgs/${id}/collections/${collection}/publication`, { cookie: owner.cookie, method: opened ? 'PUT' : 'DELETE' }), 200)
    },
    /** Connects an agent of `member` as the consent page will, and returns the digest of its session. */
    async agent(member: TestMember) {
      const [agent, session] = [newId(), await digest(newId())]
      await env.DB.batch([
        env.DB.prepare('INSERT INTO sessions (token_digest, account_id, expires_at, agent) VALUES (?, ?, ?, 1)').bind(session, member.account, Date.now() + 86_400_000),
        env.DB.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'agent', ?)`).bind(id, agent, member.id),
        env.DB.prepare(`INSERT INTO agent_connections (organization_id, id, member_id, session_digest, client_name, redirect_host, created_at) VALUES (?, ?, ?, ?, 'Agent', 'agent.example', 0)`).bind(id, agent, member.id, session),
      ])
      return session
    },
    /** Invites a person through the API as `staff`. */
    async invite(staff: TestMember, person: { name?: string; email?: string | null; groupIds?: string[] } = {}): Promise<MemberInvitation> {
      return json(await call(`${api}/orgs/${id}/members`, { cookie: staff.cookie, method: 'POST', body: { name: 'Alice', email: null, groupIds: [], ...person } }), 201)
    },
    /** The actions the organization's audit log holds, oldest first. */
    async audited() {
      return (await env.DB.prepare('SELECT action, actor_id AS actor, target_id AS target, detail FROM audit_log WHERE organization_id = ? ORDER BY id').bind(id)
        .all<{ action: string; actor: string; target: string; detail: string | null }>()).results
    },
  }
}
export type TestOrganization = Awaited<ReturnType<typeof organization>>

/** The digest of a member's session, for a repository a test calls itself. */
export const sessionDigestOf = (who: { cookie: string }) => digest(sessionToken(who.cookie))
