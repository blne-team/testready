import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { dayMs, newId, permissions, type Opening, type Permission, type ResourceKind } from '@testready/shared'
import { authorize, capabilities, type Scope } from '../src/access/access'
import { allowed } from '../src/access/rule'

const db = env.DB
const run = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).run()

async function organization() {
  const id = newId()
  await run('INSERT INTO organizations (id, slug, name, created_at) VALUES (?, ?, ?, 0)', id, id, 'Organization')
  await run(`INSERT INTO organization_settings (organization_id, enabled_locales, default_locale, content_locale, trace_days, upload_bytes, tutor_board_tokens, tutor_object_chars, file_bytes, text_bytes, learnings, boards, answer_chars)
    VALUES (?, '["en"]', 'en', 'en', 30, 1, 1, 1, 1, 1, 1, 1, 1)`, id)
  const resource = async (kind: ResourceKind, parent: string | null = id) => {
    const created = newId()
    await run('INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, ?, ?)', id, created, kind, parent)
    return created
  }
  return {
    id, resource,
    give: (principal: string, scope: string, role: string, expires: number | null = null) =>
      run('INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 0)', id, principal, scope, role, expires),
    /** A member with a live session; `account` joins a person who is in another organization. */
    async member(account?: { account: string; session: string }) {
      const space = await resource('space', null)
      const person = account ?? { account: newId(), session: newId() }
      if (!account) await db.batch([
        db.prepare('INSERT INTO accounts (id, name, created_at) VALUES (?, ?, 0)').bind(person.account, 'Person'),
        db.prepare('INSERT INTO sessions (token_digest, account_id, expires_at) VALUES (?, ?, ?)').bind(person.session, person.account, Date.now() + dayMs),
      ])
      await run(`INSERT INTO memberships (organization_id, id, account_id, name, status, created_at) VALUES (?, ?, ?, 'Member', 'active', 0)`, id, space, person.account)
      await run(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, created_at) VALUES (?1, ?2, ?2, 'personal', 0)`, id, space)
      return { ...person, space, scope: { db, organization: id, session: person.session } satisfies Scope }
    },
    async group(...members: string[]) {
      const group = await resource('group')
      await run('INSERT INTO groups (organization_id, id, name) VALUES (?, ?, ?)', id, group, group)
      for (const member of members) await run('INSERT INTO group_members (organization_id, member_id, group_id) VALUES (?, ?, ?)', id, member, group)
      return group
    },
    /** An agent `member` connected, acting in a session of its own. */
    async agent(member: { account: string; space: string }) {
      const [connection, session] = [await resource('agent', member.space), newId()]
      await run('INSERT INTO sessions (token_digest, account_id, expires_at, agent) VALUES (?, ?, ?, 1)', session, member.account, Date.now() + dayMs)
      await run(`INSERT INTO agent_connections (organization_id, id, member_id, session_digest, client_name, redirect_host, created_at) VALUES (?, ?, ?, ?, 'Agent', 'agent.example', 0)`,
        id, connection, member.space, session)
      return { id: connection, scope: { db, organization: id, session } satisfies Scope }
    },
  }
}
/** Whether `permission` is allowed on `resource`, or the status that refuses it. */
async function may(scope: Scope, permission: Permission, resource: string) {
  const decision = await authorize(scope, permission, resource)
  return decision.allowed || decision.status
}

describe('the access rule', () => {
  it('applies a role where it is given and beneath, and nowhere else', async () => {
    const org = await organization()
    const { space, scope } = await org.member()
    const [algebra, physics] = [await org.resource('collection'), await org.resource('collection')]
    const learning = await org.resource('learning', algebra)
    const module = await org.resource('module', learning)
    const lecture = await org.resource('lecture', module)
    await org.give(space, learning, 'learner')
    expect(await may(scope, 'learning.view', lecture)).toBe(true)
    expect(await may(scope, 'learning.view', algebra)).toBe(404)
    expect(await may(scope, 'learning.view', physics)).toBe(404)
    // They know the lecture exists, so what they may not do there is refused rather than hidden.
    expect(await may(scope, 'content.write', lecture)).toBe(403)
    expect(await may(scope, 'learning.view', newId())).toBe(404)
  })

  it('adds up what a member, their groups and everyone are given, on the same resource only', async () => {
    const org = await organization()
    const { space, scope } = await org.member()
    const [open, closed] = [await org.resource('collection'), await org.resource('collection')]
    const readers = await org.group(space)
    const others = await org.group()
    await org.give(org.id, open, 'practice-learner')
    await org.give(readers, open, 'learner')
    await org.give(others, closed, 'learner')
    expect(await may(scope, 'practice.answers', open)).toBe(true)
    expect(await may(scope, 'practice.view', closed)).toBe(404)
  })

  it('counts a permission only with what it needs, whichever roles give them', async () => {
    const org = await organization()
    const { space, scope } = await org.member()
    const set = await org.resource('set', await org.resource('collection'))
    const role = newId()
    await run(`INSERT INTO roles (id, organization_id, name) VALUES (?, ?, 'Answering')`, role, org.id)
    await run(`INSERT INTO role_permissions (role_id, permission) VALUES (?, 'practice.submit')`, role)
    await org.give(space, set, role)
    expect(await may(scope, 'practice.submit', set)).toBe(403)
    await org.give(space, set, 'practice-learner')
    expect(await may(scope, 'practice.submit', set)).toBe(true)
  })

  it('follows who an item opens to, by the nearest item that says so', async () => {
    const org = await organization()
    const course = await org.resource('collection')
    const learning = await org.resource('learning', course)
    const [basics, rest] = [await org.resource('module', learning), await org.resource('module', learning)]
    const [first, second] = [await org.resource('lecture', basics), await org.resource('lecture', rest)]
    const set = await org.resource('set', course)
    const items = { first, second, set }
    const open = (item: string, opening: Opening | null) => run('UPDATE resources SET opening = ? WHERE organization_id = ? AND id = ?', opening, org.id, item)
    const [visitor, everywhere, day, evening, both, part, ended, owner, author, nobody] = await Promise.all(Array.from({ length: 10 }, () => org.member()))
    await org.give(visitor!.space, org.id, 'preview-visitor')
    await org.give(everywhere!.space, org.id, 'learner')
    // Two classes that overlap: one has the course, and the other a module of it.
    await org.give(await org.group(day!.space, both!.space), course, 'learner')
    const evenings = await org.group(evening!.space, both!.space)
    await org.give(evenings, rest, 'learner')
    await org.give(evenings, course, 'preview-visitor')
    await org.give(part!.space, second, 'learner')
    await org.give(ended!.space, course, 'learner', Date.now() - 1)
    await org.give(owner!.space, org.id, 'owner')
    await org.give(author!.space, course, 'author')
    const agent = await org.agent(both!)
    await org.give(agent.id, org.id, 'learner')
    const people = { visitor, everywhere, day, evening, both, part, ended, owner, author, nobody, agent }
    /** What each person may study and practise, by the names of the items. */
    const opens = async () => Object.fromEntries(await Promise.all(Object.entries(people).map(async ([name, person]) => [name, (await Promise.all(Object.entries(items).map(async ([item, id]) =>
      await may(person!.scope, item === 'set' ? 'practice.view' : 'learning.view', id) === true ? [item] : []))).flat().join(' ')])))
    const shut = { ended: '', author: '', nobody: '' }
    const all = 'first second set'
    expect(await opens()).toEqual({ ...shut, visitor: '', everywhere: all, day: all, evening: 'second', both: all, part: 'second', owner: all, agent: all })
    // The course is for those given it: a role in the whole organization no longer reaches it, but its staff are not shut out.
    await open(course, 'given')
    expect(await opens()).toEqual({ ...shut, visitor: '', everywhere: '', day: all, evening: 'second', both: all, part: 'second', owner: all, agent: '' })
    // A free module in it opens to whoever may know of it, and to nobody else.
    await open(basics, 'free')
    expect(await opens()).toEqual({ ...shut, visitor: 'first', everywhere: 'first', day: all, evening: 'first second', both: all, part: 'second', owner: all, agent: 'first' })
    expect(await may(visitor!.scope, 'practice.submit', first)).toBe(true)
    // What is free gives no more than studying and practising: boards, the tutor and answers take a role.
    for (const permission of ['learning.boards', 'learning.explain', 'practice.answers', 'content.write'] as const) expect(await may(visitor!.scope, permission, first), permission).toBe(403)
    // A module of the course for one class shuts out the class that has the course.
    await open(rest, 'given')
    expect(await opens()).toMatchObject({ day: 'first set', evening: 'first second', both: all, part: 'second', owner: all })
    // The nearest decides: a free lecture there, then the lecture in a free module.
    await open(second, 'free')
    expect(await opens()).toMatchObject({ visitor: 'first second', everywhere: 'first second', day: all })
    await open(second, null)
    await run('UPDATE resources SET parent_id = ? WHERE organization_id = ? AND id = ?', basics, org.id, second)
    expect(await opens()).toMatchObject({ visitor: 'first second', day: all, evening: 'first second' })
    await run('UPDATE resources SET parent_id = ? WHERE organization_id = ? AND id = ?', rest, org.id, second)
    expect(await opens()).toMatchObject({ visitor: 'first', day: 'first set' })
    // They still know what is closed to them, and taking the openings away brings back what there was.
    expect(await may(visitor!.scope, 'content.discover', second)).toBe(true)
    expect(await may(visitor!.scope, 'learning.view', second)).toBe(403)
    expect(await may(nobody!.scope, 'learning.view', first)).toBe(404)
    for (const item of [rest, basics, course]) await open(item, null)
    expect(await opens()).toEqual({ ...shut, visitor: '', everywhere: all, day: all, evening: 'second', both: all, part: 'second', owner: all, agent: all })
    expect((await db.prepare('SELECT COUNT(*) AS odd FROM resource_scopes WHERE organization_id = ? AND (closed <> 0 OR settled <> 0 OR free <> 0)').bind(org.id).first())).toEqual({ odd: 0 })
  })

  it('opens what is free to the members of its organization alone', async () => {
    const [here, there] = [await organization(), await organization()]
    const [course, member, person] = [await here.resource('collection'), await here.member(), await there.member()]
    await run("UPDATE resources SET opening = 'free' WHERE organization_id = ? AND id = ?", here.id, course)
    await here.give(here.id, here.id, 'preview-visitor')
    await there.give(there.id, there.id, 'learner')
    expect(await may(member.scope, 'learning.view', course)).toBe(true)
    expect(await may(person.scope, 'learning.view', course)).toBe(404)
    expect(await may({ ...person.scope, organization: here.id }, 'learning.view', course)).toBe(404)
    // Someone in both has it in the organization it is in.
    const both = await here.member(person)
    expect([await may(both.scope, 'learning.view', course), await may(person.scope, 'learning.view', course)]).toEqual([true, 404])
  })

  it('keeps in the schema what each role opens, as the catalogue of permissions has it', async () => {
    const role = newId()
    const org = await organization()
    const learners = (Object.keys(permissions) as Permission[]).filter(name => permissions[name].class === 'learner').sort()
    await run("INSERT INTO roles (id, organization_id, name) VALUES (?, ?, 'Everything')", role, org.id)
    const opened = async () => (await db.prepare('SELECT permission, group_concat(state, \'\') AS states FROM (SELECT * FROM role_opens WHERE role_id = ? ORDER BY permission, state) GROUP BY permission ORDER BY permission').bind(role).all<{ permission: Permission; states: string }>()).results
    const states = (name: Permission, beyond: string) => name === 'content.discover' ? '0123' : beyond.includes('drafts') ? '0123' : ['learning.view', 'practice.view', 'practice.submit'].includes(name) && beyond.includes('known') ? '013' : '01'
    for (const name of Object.keys(permissions)) if (name !== 'content.read') await run('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)', role, name)
    expect(await opened()).toEqual(learners.map(permission => ({ permission, states: states(permission, 'known') })))
    await run("INSERT INTO role_permissions (role_id, permission) VALUES (?, 'content.read')", role)
    expect(await opened()).toEqual(learners.map(permission => ({ permission, states: states(permission, 'known drafts') })))
    await run("DELETE FROM role_permissions WHERE role_id = ? AND permission IN ('content.read', 'content.discover')", role)
    expect(await opened()).toEqual(learners.filter(name => name !== 'content.discover').map(permission => ({ permission, states: '01' })))
    await run('DELETE FROM roles WHERE id = ?', role)
    expect(await opened()).toEqual([])
  })

  it('ends with the role, the session, the membership, the account and the organization', async () => {
    const org = await organization()
    const { space, account, session, scope } = await org.member()
    const collection = await org.resource('collection')
    await org.give(space, collection, 'learner', Date.now() - 1)
    expect(await may(scope, 'practice.view', collection)).toBe(404)
    await run('UPDATE role_assignments SET expires_at = ? WHERE organization_id = ? AND scope_id = ?', Date.now() + dayMs, org.id, collection)
    for (const [end, restore, id, refused] of [
      [`UPDATE memberships SET status = 'suspended' WHERE id = ?`, `UPDATE memberships SET status = 'active' WHERE id = ?`, space, 404],
      [`UPDATE organizations SET status = 'suspended' WHERE id = ?`, `UPDATE organizations SET status = 'active' WHERE id = ?`, org.id, 404],
      [`UPDATE accounts SET status = 'suspended' WHERE id = ?`, `UPDATE accounts SET status = 'active' WHERE id = ?`, account, 401],
      ['UPDATE sessions SET expires_at = 0 WHERE token_digest = ?', `UPDATE sessions SET expires_at = ${Date.now() + dayMs} WHERE token_digest = ?`, session, 401],
    ] as const) {
      expect(await may(scope, 'practice.view', collection)).toBe(true)
      await run(end, id)
      expect(await may(scope, 'practice.view', collection), end).toBe(refused)
      await run(restore, id)
    }
    expect(await may({ ...scope, session: 'no such session' }, 'practice.view', collection)).toBe(401)
  })

  it('keeps organizations apart, also for a person in both', async () => {
    const [here, there] = [await organization(), await organization()]
    const person = await here.member()
    const elsewhere = await there.member(person)
    await here.give(person.space, here.id, 'owner')
    const theirs = await there.resource('collection')
    expect(await may(person.scope, 'content.read', theirs)).toBe(404)
    expect(await may(elsewhere.scope, 'content.read', theirs)).toBe(404)
    await there.give(elsewhere.space, theirs, 'learner')
    expect(await may(elsewhere.scope, 'learning.view', theirs)).toBe(true)
    // Naming the other organization's resource from this one still finds nothing.
    expect(await may(person.scope, 'learning.view', theirs)).toBe(404)
  })

  it('leaves a personal space to its member, whoever owns the organization', async () => {
    const org = await organization()
    const [learner, owner] = [await org.member(), await org.member()]
    await org.give(owner.space, org.id, 'owner')
    const board = await org.resource('board', learner.space)
    expect(await may(learner.scope, 'board.edit', board)).toBe(true)
    expect(await may(owner.scope, 'board.view', board)).toBe(404)
    await org.give(owner.space, board, 'board-viewer')
    expect(await may(owner.scope, 'board.view', board)).toBe(true)
    expect(await may(owner.scope, 'board.edit', board)).toBe(403)
  })

  it('allows an agent only what both it and its person may do', async () => {
    const org = await organization()
    const person = await org.member()
    const collection = await org.resource('collection')
    await org.give(person.space, collection, 'content-manager')
    const agent = await org.agent(person)
    expect(await may(agent.scope, 'content.read', collection)).toBe(404)
    await org.give(agent.id, org.id, 'author')
    expect(await may(agent.scope, 'content.write', collection)).toBe(true)
    expect(await may(agent.scope, 'content.publish', collection)).toBe(403)
    // The agent's role reaches the whole organization; its person's does not.
    expect(await may(agent.scope, 'content.read', await org.resource('collection'))).toBe(404)
    await run('DELETE FROM role_assignments WHERE organization_id = ? AND principal_id = ? AND scope_id = ?', org.id, person.space, collection)
    expect(await may(agent.scope, 'content.read', collection)).toBe(404)
  })

  it('lets an agent do everything its person may, once they say so, and never more', async () => {
    const org = await organization()
    const person = await org.member()
    const collection = await org.resource('collection')
    await org.give(person.space, collection, 'content-manager')
    const agent = await org.agent(person)
    await run('UPDATE agent_connections SET unlimited = 1 WHERE id = ?', agent.id)
    expect(await may(agent.scope, 'content.publish', collection)).toBe(true)
    expect(await may(agent.scope, 'personal.manage', person.space)).toBe(true)
    expect(await may(agent.scope, 'access.assign', collection)).toBe(403)
    await run('DELETE FROM role_assignments WHERE organization_id = ? AND principal_id = ? AND scope_id = ?', org.id, person.space, collection)
    expect(await may(agent.scope, 'content.publish', collection)).toBe(404)
  })

  it('keeps agents to what the organization lets them do of staff\'s work, or out', async () => {
    const org = await organization()
    const person = await org.member()
    const collection = await org.resource('collection')
    await org.give(person.space, org.id, 'owner')
    const agent = await org.agent(person)
    await run('UPDATE agent_connections SET unlimited = 1 WHERE id = ?', agent.id)
    const limit = (role: string | null, agents = 1) => run('UPDATE organization_settings SET agent_role_id = ?, agents = ? WHERE organization_id = ?', role, agents, org.id)
    const does = async (scope: Scope) => Promise.all((['content.write', 'content.publish', 'groups.create', 'learning.view'] as const).map(permission => may(scope, permission, permission === 'groups.create' ? org.id : collection)))
    expect(await does(agent.scope)).toEqual([true, true, true, true])
    await limit('author')
    expect(await does(agent.scope)).toEqual([true, 403, 403, true])
    expect((await capabilities(agent.scope, [collection])).get(collection)).toEqual(expect.not.arrayContaining(['content.publish']))
    await limit(null, 0)
    expect(await does(agent.scope)).toEqual([404, 404, 404, 404])
    // Its person is not an agent.
    await limit('author')
    expect(await does(person.scope)).toEqual([true, true, true, true])
  })

  it('gives an agent nothing in another organization of its person', async () => {
    const [here, there] = [await organization(), await organization()]
    const person = await here.member()
    const elsewhere = await there.member(person)
    const collection = await there.resource('collection')
    await there.give(elsewhere.space, collection, 'learner')
    const agent = await here.agent(person)
    await here.give(agent.id, here.id, 'learner')
    expect(await may({ ...agent.scope, organization: there.id }, 'learning.view', collection)).toBe(404)
  })

  it('filters a list and guards a write as it decides one resource', async () => {
    const org = await organization()
    const { space, scope } = await org.member()
    const collections = [await org.resource('collection'), await org.resource('collection'), await org.resource('collection')]
    await org.give(space, collections[0]!, 'learner')
    await org.give(space, collections[2]!, 'author')
    const listed = async (permission: Permission) => (await db.prepare(`SELECT c.id FROM resources c WHERE c.organization_id = ?1 AND c.kind = 'collection'
      AND ${allowed(permission, 'c.id')} ORDER BY c.id`).bind(org.id, scope.session).all<{ id: string }>()).results.map(row => row.id)
    expect(await listed('learning.view')).toEqual([collections[0]])
    expect(await listed('content.write')).toEqual([collections[2]])
    const write = (collection: string) => db.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?4, 'learning', ?3 WHERE ${allowed('content.write', '?3')}`)
      .bind(org.id, scope.session, collection, newId()).run()
    // The triggers write the new resource's scopes too, so what counts is whether anything was written.
    expect((await write(collections[0]!)).meta.changes).toBe(0)
    expect((await write(collections[2]!)).meta.changes).toBeGreaterThan(0)
  })

  it('reads a page of a long list, or one resource, without reading the whole organization', async () => {
    const org = await organization()
    const { space, scope } = await org.member()
    const mine = await org.resource('collection')
    const other = await org.resource('collection')
    const sets = Array.from({ length: 1500 }, (_, index) => ({ id: newId(), parent: index % 3 ? other : mine }))
    await run(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?, value->>'id', 'set', value->>'parent' FROM json_each(?)`, org.id, JSON.stringify(sets))
    await org.give(await org.group(space), mine, 'learner')
    const page = await db.prepare(`SELECT s.id FROM resources s WHERE s.organization_id = ?1 AND s.kind = 'set' AND ${allowed('practice.submit', 's.id')} ORDER BY s.id LIMIT 51`)
      .bind(org.id, scope.session).all()
    expect(page.results).toHaveLength(51)
    const one = await db.prepare(`SELECT ${allowed('practice.submit', '?3')}`).bind(org.id, scope.session, sets[0]!.id).all()
    expect(page.meta.rows_read).toBeLessThan(800)
    expect(one.meta.rows_read).toBeLessThan(120)
    // Changing who one item opens to reads that item's places, and not the other items of its course.
    const changed = await run("UPDATE resources SET opening = 'free' WHERE organization_id = ? AND id = ?", org.id, sets[0]!.id)
    expect(changed.meta.rows_read).toBeLessThan(60)
  })

  it('tells the browser what may be done on each resource, an agent\'s limit included', async () => {
    const org = await organization()
    const person = await org.member()
    const [mine, hidden] = [await org.resource('collection'), await org.resource('collection')]
    await org.give(person.space, mine, 'author')
    await org.give(person.space, mine, 'preview-visitor')
    expect(await capabilities(person.scope, [mine, hidden])).toEqual(new Map([[mine, ['content.discover', 'content.read', 'content.write', 'content.tutor.preview']]]))
    const agent = await org.agent(person)
    await org.give(agent.id, org.id, 'preview-visitor')
    await org.give(agent.id, org.id, 'publisher')
    expect(await capabilities(agent.scope, [mine])).toEqual(new Map([[mine, ['content.discover', 'content.read']]]))
  })
})
