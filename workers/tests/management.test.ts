import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { learnerPermissions, managerPermissions, newId, pageLimits } from '@testready/shared'
import { ManagementRepository } from '../src/management/repository'
import { seedModelProfile, useModelProvider } from './helpers/ai'
import { account, api, call, expectStatus, json, manage } from './helpers/api'
import { auditActions, auditEvents, accessRevision, group, owner, publishedPractice, question, signedIn, sql, type TestAccount, tokenDigest, unique } from './helpers/fixtures'
import { author } from './helpers/learning'

const contentGrants = ['content.read', 'content.write', 'content.audience.write', 'content.publish']
const manager = (subject: string, management: string[] = []) => signedIn(subject, { role: 'manager', management })

const editPermissions = async (actor: TestAccount, id: string, permissions: string[], revision?: number) =>
  manage(actor.cookie, `/accounts/${id}/permissions`, 'PUT', { permissions, revision: revision ?? await accessRevision(id) })
const delegateGroup = async (actor: TestAccount, id: string, groupId: string, permissions: string[], revision?: number) =>
  manage(actor.cookie, `/accounts/${id}/group-delegations/${groupId}`, 'PUT', { permissions, revision: revision ?? await accessRevision(id) })
const changeRole = async (actor: TestAccount, id: string, role: 'manager' | 'learner', revision?: number) =>
  manage(actor.cookie, `/accounts/${id}/role`, 'PUT', { role, revision: revision ?? await accessRevision(id) })
const suspend = (actor: TestAccount, id: string) => manage(actor.cookie, `/accounts/${id}/status`, 'PUT', { suspended: true })
const revokeSessions = (actor: TestAccount, id: string) => manage(actor.cookie, `/accounts/${id}/sessions`, 'DELETE')
const storeOf = (actor: TestAccount, db: D1Database = env.DB) =>
  new ManagementRepository({ db, actor: actor.id, session: tokenDigest(actor.token) })
const workspaceGroup = async (actor: TestAccount, id: string) => (await json(await manage(actor.cookie, '/workspace'))).groups.find((row: { id: string }) => row.id === id)
const directoryEntry = async (actor: TestAccount, id: string) => (await json(await manage(actor.cookie, `/accounts?q=${id}`))).accounts[0]

beforeEach(() => seedModelProfile())

describe('staff roles', () => {
  it('gives managers no access until the owner grants staff permissions', async () => {
    const staff = await owner()
    expect((await account(staff.cookie)).permissions).toEqual(expect.arrayContaining(['accounts.grants.read', 'groups.read', 'groups.members.read', 'groups.policy.read']))
    const learner = await signedIn('alice')
    expect((await manage(learner.cookie, '/workspace')).status).toBe(403)

    const editor = await signedIn('editor')
    await expectStatus(changeRole(staff, editor.id, 'manager'), 200)
    expect((await manage(editor.cookie, '/workspace')).status).toBe(403)
    await expectStatus(editPermissions(staff, editor.id, ['content.read']), 200)
    expect((await manage(editor.cookie, '/workspace')).status).toBe(200)
    expect((await changeRole(editor, learner.id, 'manager')).status).toBe(403)
  })

  it('keeps staff permissions out of learner permission storage', async () => {
    const learner = await signedIn('alice')
    for (const permission of ['accounts.manage', 'content.manage', 'audit.view']) {
      await expect(sql('INSERT INTO account_permissions (user_id, permission) VALUES (?, ?)', learner.id, permission)).rejects.toThrow()
    }
  })

  it('guards role changes with the access revision', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['content.read'])
    const revision = await accessRevision(editor.id)
    await expectStatus(changeRole(staff, editor.id, 'learner', revision), 200)
    expect((await manage(editor.cookie, '/workspace')).status).toBe(403)
    expect((await changeRole(staff, editor.id, 'manager', revision)).status).toBe(409)
    await expectStatus(changeRole(staff, editor.id, 'manager'), 200)
  })

  it('hides owners and unknown accounts from account controls', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['accounts.read', 'accounts.status.write'])
    for (const target of [staff.id, newId()]) {
      expect(await json(await suspend(editor, target), 404)).toEqual({ error: 'not_found' })
    }
  })

  it('revokes sessions idempotently and audits the change once', async () => {
    const editor = await manager('editor', ['accounts.read', 'accounts.sessions.revoke'])
    const learner = await signedIn('revoked-twice')
    const revoke = () => revokeSessions(editor, learner.id)
    await expectStatus(revoke(), 204)
    expect((await call(`${api}/practice/attempts`, { cookie: learner.cookie })).status).toBe(401)
    await expectStatus(revoke(), 204)
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE target_id = ? AND action = 'account.sessions_revoked'")
      .bind(learner.id).first('count')).toBe(1)
  })
})

describe('account permissions', () => {
  it('are set only by the owner, against the access revision, and audited', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['accounts.read', 'accounts.grants.read'])
    const learner = await signedIn('alice')
    expect((await editPermissions(editor, learner.id, ['generate.run'])).status).toBe(403)
    expect((await editPermissions(staff, learner.id, ['accounts.manage'])).status).toBe(400)
    expect((await manage(staff.cookie, `/accounts/${learner.id}/permissions`, 'PUT', { permissions: [], revision: 0, role: 'owner' })).status).toBe(400)

    const revision = await accessRevision(learner.id)
    await expectStatus(editPermissions(staff, learner.id, ['practice.view', 'generate.run'], revision), 200)
    expect((await editPermissions(staff, learner.id, [], revision)).status).toBe(409)
    expect((await directoryEntry(staff, learner.id)).permissions).toEqual(['practice.view', 'generate.run'])
    expect((await account(learner.cookie)).permissions).toEqual(['practice.view', 'generate.run'])

    const audited = () => env.DB.prepare("SELECT detail FROM manager_audit WHERE action = 'account.permissions_changed' AND target_id = ? ORDER BY id")
      .bind(editor.id).all<{ detail: string }>()
    await expectStatus(editPermissions(staff, editor.id, []), 200)
    expect((await env.DB.prepare('SELECT COUNT(*) AS count FROM management_grants WHERE user_id = ?').bind(editor.id).first('count'))).toBe(0)
    expect((await editPermissions(staff, editor.id, ['content.manage'])).status).toBe(400)
    expect((await audited()).results.map(row => JSON.parse(row.detail))).toEqual([{ permissions: [] }])
  })

  it.each([
    ['content.publish', 'content.read'],
    ['accounts.grants.read', 'accounts.read'],
    ['groups.members.read', 'groups.read'],
    ['groups.policy.read', 'groups.read'],
  ])('require %s to come with %s', async (permission, prerequisite) => {
    const staff = await owner()
    const editor = await manager('editor')
    expect((await editPermissions(staff, editor.id, [permission])).status).toBe(400)
    await expectStatus(editPermissions(staff, editor.id, [prerequisite, permission]), 200)
  })

  it('keep staff permissions for managers', async () => {
    const staff = await owner()
    const learner = await signedIn('alice')
    expect((await editPermissions(staff, learner.id, ['ai.config.read'])).status).toBe(409)
    await sql("INSERT INTO management_grants (user_id, permission) VALUES (?, 'ai.config.read')", learner.id)
    expect((await account(learner.cookie)).permissions).not.toContain('ai.config.read')
    expect((await manage(learner.cookie, '/ai')).status).toBe(403)
  })
})

describe('staff read scopes', () => {
  it('show directory fields according to account grants', async () => {
    const staff = await owner()
    const editor = await manager('editor')
    const learner = await signedIn('alice', { permissions: ['practice.view'] })
    const learners = await group(unique('Trade learners'), [], [learner.id])

    expect((await manage(editor.cookie, '/accounts')).status).toBe(403)
    await expectStatus(editPermissions(staff, editor.id, ['accounts.read']), 200)
    expect(await directoryEntry(editor, learner.id)).toMatchObject({ id: learner.id, groupIds: null, permissions: null, accessRevision: null, groupDelegations: null })
    expect((await manage(editor.cookie, `/groups/${learners}/members`)).status).toBe(403)

    await expectStatus(editPermissions(staff, editor.id, ['accounts.read', 'accounts.grants.read']), 200)
    expect(await directoryEntry(editor, learner.id)).toMatchObject({ groupIds: null, permissions: ['practice.view'], groupDelegations: [] })

    await expectStatus(editPermissions(staff, editor.id, ['accounts.read', 'groups.read', 'groups.members.read']), 200)
    expect(await directoryEntry(editor, learner.id)).toMatchObject({ groupIds: [learners], permissions: null })
    const { members } = await json(await manage(editor.cookie, `/groups/${learners}/members`))
    expect(members.map((row: { id: string }) => row.id)).toEqual([learner.id])
  })

  it('show group policies only with the policy grant', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['content.read'])
    const name = unique('Trade learners')
    const learners = await group(name, ['practice.view'])
    expect((await json(await manage(editor.cookie, '/workspace'))).groups).toEqual([])
    await expectStatus(editPermissions(staff, editor.id, ['groups.read']), 200)
    expect(await workspaceGroup(editor, learners)).toMatchObject({ name, permissions: null, permissionRevision: null })
    expect((await manage(editor.cookie, '/accounts')).status).toBe(403)
    await expectStatus(editPermissions(staff, editor.id, ['groups.read', 'groups.policy.read']), 200)
    expect(await workspaceGroup(editor, learners)).toMatchObject({ permissions: ['practice.view'], permissionRevision: 1 })
    expect((await manage(editor.cookie, `/groups/${learners}/members`)).status).toBe(403)
  })

  it('separate reading, editing and publishing content and controlling accounts', async () => {
    const staff = await owner()
    const learner = await signedIn('alice')
    const practice = await publishedPractice(staff.cookie, [question()])
    const draft = { collectionId: practice.collection, title: 'Practice set', questions: practice.questions, revision: 0 }
    const editor = await manager('editor', ['accounts.read', 'content.read'])
    expect((await manage(editor.cookie, '/accounts')).status).toBe(200)
    expect((await manage(editor.cookie, '/audit')).status).toBe(403)
    expect((await suspend(editor, learner.id)).status).toBe(403)
    expect((await revokeSessions(editor, learner.id)).status).toBe(403)
    expect((await manage(editor.cookie, `/resources/${practice.resource}`)).status).toBe(200)
    expect((await manage(learner.cookie, `/resources/${practice.resource}`)).status).toBe(403)
    expect((await manage(editor.cookie, `/resources/${practice.resource}`, 'PUT', draft)).status).toBe(403)
    expect((await manage(editor.cookie, `/resources/${practice.resource}/publish`, 'POST', { revision: 0 })).status).toBe(403)

    await expectStatus(editPermissions(staff, editor.id, ['accounts.read', 'accounts.sessions.revoke', 'content.read', 'content.write']), 200)
    expect((await suspend(editor, learner.id)).status).toBe(403)
    await expectStatus(revokeSessions(editor, learner.id), 204)
    await expectStatus(manage(editor.cookie, `/resources/${practice.resource}`, 'PUT', draft), 200)
    expect((await manage(editor.cookie, `/collections/${practice.collection}`, 'PATCH', { action: 'archive', revision: 1 })).status).toBe(403)
  })
})

describe('groups', () => {
  it('deletes a group and its assignments while keeping its former collection restricted', async () => {
    const staff = await owner()
    const editor = await manager('group-editor')
    const reader = await manager('group-reader')
    const learner = await signedIn('alice', { permissions: ['practice.view'] })
    const other = await signedIn('bob', { permissions: ['practice.view'] })
    const name = unique('Trade learners')
    const target = await group(name, ['search.view'], [learner.id])
    const unrelated = await group(unique('Other learners'), [], [learner.id])
    await expectStatus(delegateGroup(staff, editor.id, target, ['groups.read', 'groups.write']), 200)
    await expectStatus(delegateGroup(staff, reader.id, target, ['groups.read']), 200)
    const practice = await publishedPractice(staff.cookie, [question()], { groupIds: [target] })
    const { profile } = await useModelProvider(staff.cookie)
    await sql('INSERT INTO hosted_ai_group_routes (group_id, profile_id, priority) SELECT ?, ?, COALESCE(MAX(priority), 0) + 1 FROM hosted_ai_group_routes', target, profile.profileId)

    const offered = async (cookie: string) => (await json(await call(`${api}/catalog/sets`, { cookie }))).sets
      .some((set: { slug: string }) => set.slug === practice.resource)
    const remove = (actor: TestAccount, id = target) => manage(actor.cookie, `/groups/${id}`, 'DELETE')
    expect(await offered(learner.cookie)).toBe(true)
    expect(await offered(other.cookie)).toBe(false)
    expect((await account(learner.cookie)).permissions).toContain('search.view')
    for (const [actor, id] of [[learner, target], [reader, target], [editor, unrelated], [staff, newId()]] as const) {
      expect(await json(await remove(actor, id), 404)).toEqual({ error: 'not_found' })
    }
    await expectStatus(remove(editor), 204)
    expect(await json(await remove(staff), 404)).toEqual({ error: 'not_found' })
    expect(await env.DB.prepare('SELECT id FROM learner_groups WHERE id = ?').bind(target).first()).toBeNull()
    const { results: foreignKeys } = await env.DB.prepare(`SELECT m.name AS name, f."from" AS columnName, f.on_delete AS onDelete
      FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'learner_groups'`)
      .all<{ name: string; columnName: string; onDelete: string }>()
    expect(foreignKeys.map(key => key.name).sort())
      .toEqual(['collection_groups', 'collection_preview_groups', 'group_members', 'hosted_ai_group_routes', 'management_grants', 'site_sign_in_settings'])
    // Every row that names the group goes with it, except the site's registration group, which is cleared instead.
    for (const { name, columnName, onDelete } of foreignKeys) {
      expect(onDelete, name).toBe(name === 'site_sign_in_settings' ? 'SET NULL' : 'CASCADE')
      expect(await env.DB.prepare(`SELECT 1 FROM ${name} WHERE ${columnName} = ?`).bind(target).first(), name).toBeNull()
    }
    expect((await account(learner.cookie)).permissions).toEqual(['practice.view'])
    expect(await offered(learner.cookie)).toBe(false)
    expect(await offered(other.cookie)).toBe(false)
    expect(await env.DB.prepare('SELECT audience FROM collections WHERE id = ?').bind(practice.collection).first('audience')).toBe('groups')
    expect(await env.DB.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').bind(unrelated, learner.id).first()).not.toBeNull()
    const audit = (await auditEvents(staff.cookie))
      .filter((event: { action: string }) => event.action === 'group.deleted')
    expect(audit).toEqual([expect.objectContaining({ actorId: editor.id, targetId: target, detail: { name } })])
    await expectStatus(remove(staff, unrelated), 204)
  })

  it('are created, renamed and enrolled by managers, with policies left to the owner', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['accounts.read', 'groups.create', 'groups.read', 'groups.write', 'groups.members.write'])
    const learner = await signedIn('alice')
    const id = newId()
    const name = unique('Trade learners')
    await expectStatus(manage(editor.cookie, `/groups/${id}`, 'PUT', { name }), 204)
    await expectStatus(manage(editor.cookie, `/groups/${id}/members/${learner.id}`, 'PUT'), 204)
    expect((await manage(editor.cookie, `/groups/${id}/members/${editor.id}`, 'PUT')).status).toBe(409)
    await expectStatus(manage(editor.cookie, `/groups/${id}`, 'PATCH', { name: unique('Renamed'), expectedName: name }), 204)
    expect((await manage(editor.cookie, `/groups/${id}`, 'PATCH', { name: unique('Stale rename'), expectedName: name })).status).toBe(409)

    const policy = (actor: TestAccount, revision: number, permissions: string[]) => manage(actor.cookie, `/groups/${id}/permissions`, 'PUT', { revision, permissions })
    expect((await policy(editor, 0, ['search.view'])).status).toBe(403)
    expect((await policy(staff, 0, ['accounts.manage'])).status).toBe(400)
    await expectStatus(policy(staff, 0, ['search.view']), 200)
    expect((await policy(staff, 0, [])).status).toBe(409)
    expect(await workspaceGroup(staff, id)).toMatchObject({ permissions: ['search.view'], permissionRevision: 1 })
    expect((await account(learner.cookie)).permissions).toEqual(['search.view'])
    await expectStatus(manage(editor.cookie, `/groups/${id}/members/${learner.id}`, 'DELETE'), 204)
    expect((await account(learner.cookie)).permissions).toEqual([])
    expect(await auditActions(staff.cookie)).toEqual(expect.arrayContaining(['group.created', 'group.member_added', 'group.renamed', 'group.permissions_changed', 'group.member_removed']))
  })

  it('combine their permissions with an account\'s own permissions', async () => {
    const staff = await owner()
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit'] })
    const lab = await group(unique('AI lab'), ['generate.run'], [learner.id])
    const searchers = await group(unique('Searchers'), ['search.view'], [learner.id])
    expect((await account(learner.cookie)).permissions).toEqual(['practice.view', 'practice.submit', 'generate.run', 'search.view'])
    const generate = () => call(`${api}/tools/generate`, { cookie: learner.cookie, method: 'POST', body: { source: 'A series circuit provides one current path.', sourceName: '', typeCounts: { single_choice: 1 }, difficulty: 'medium' } })
    expect((await generate()).status).toBe(200)
    await expectStatus(editPermissions(staff, learner.id, ['generate.run']), 200)
    await expectStatus(manage(staff.cookie, `/groups/${lab}/members/${learner.id}`, 'DELETE'), 204)
    expect((await generate()).status).toBe(200)
    await expectStatus(editPermissions(staff, learner.id, []), 200)
    expect((await generate()).status).toBe(403)
    expect((await call(`${api}/tools/search?q=resistance`, { cookie: learner.cookie })).status).toBe(200)
    await expectStatus(manage(staff.cookie, `/groups/${searchers}/permissions`, 'PUT', { revision: 1, permissions: [] }), 200)
    expect((await call(`${api}/tools/search?q=resistance`, { cookie: learner.cookie })).status).toBe(403)
  })

  it('enroll a learner by unique email address', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['groups.read', 'groups.members.write'])
    const learner = await signedIn('alice')
    const learners = await group(unique('Trade learners'))
    const email = `${newId()}@example.test`
    await sql('UPDATE users SET email = ? WHERE id = ?', email, learner.id)
    await expectStatus(manage(editor.cookie, `/groups/${learners}/members`, 'POST', { account: email }), 204)
    expect(await env.DB.prepare('SELECT user_id FROM group_members WHERE group_id = ?').bind(learners).all()).toMatchObject({ results: [{ user_id: learner.id }] })
    const again = await manage(editor.cookie, `/groups/${learners}/members`, 'POST', { account: learner.id })
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'already_member' })
    const missing = await manage(editor.cookie, `/groups/${learners}/members`, 'POST', { account: `${newId()}@example.test` })
    expect(await missing.json()).toEqual({ error: 'management_conflict' })
    const added = (await auditEvents(staff.cookie)).find((event: { action: string }) => event.action === 'group.member_added')
    expect(added).toMatchObject({ targetId: learner.id, targetEmail: email })
  })

  it('page the directory and a roster by id with cursor and nextCursor', async () => {
    const staff = await owner()
    const ids = Array.from({ length: pageLimits.groupMembers + 1 }, () => newId())
    const domain = `${newId()}.paging.test`
    await env.DB.batch(ids.map(id => env.DB.prepare("INSERT INTO users (id, name, email, status) VALUES (?, ?, ?, 'active')").bind(id, id, `${id}@${domain}`)))
    const learners = await group(unique('Paged learners'), [], ids)
    const pages = async (path: string, rows: 'accounts' | 'members') => {
      const first = await json(await manage(staff.cookie, path))
      expect(first[rows]).toHaveLength(pageLimits[rows === 'accounts' ? 'accounts' : 'groupMembers'])
      expect(first.nextCursor).toBe(first[rows].at(-1).id)
      const separator = path.includes('?') ? '&' : '?'
      const last = await json(await manage(staff.cookie, `${path}${separator}cursor=${first.nextCursor}`))
      expect(last.nextCursor).toBeNull()
      return [...first[rows], ...last[rows]].map((row: { id: string }) => row.id)
    }
    expect(await pages(`/accounts?q=${domain}`, 'accounts')).toEqual(ids)
    expect(await pages(`/groups/${learners}/members`, 'members')).toEqual(ids)
    expect((await manage(staff.cookie, `/groups/${learners}/members?cursor=not-an-id`)).status).toBe(400)
  })
})

describe('group delegations', () => {
  it('scope a manager to the delegated group', async () => {
    const staff = await owner()
    const editor = await manager('editor')
    const learner = await signedIn('alice')
    const tradeName = unique('Trade learners')
    const otherName = unique('AI lab')
    const trade = await group(tradeName, ['practice.view'], [learner.id])
    const other = await group(otherName)
    const delegate = (permissions: string[], revision?: number) => delegateGroup(staff, editor.id, trade, permissions, revision)

    expect((await delegate(['groups.members.write'])).status).toBe(400)
    expect((await delegate(['ai.config.read'])).status).toBe(400)
    const revision = await accessRevision(editor.id)
    await expectStatus(delegate(['groups.read'], revision), 200)
    expect((await delegate([], revision)).status).toBe(409)
    expect((await delegateGroup(editor, editor.id, trade, ['groups.read', 'groups.write'])).status).toBe(403)
    const scoped = await json(await manage(editor.cookie, '/workspace'))
    expect(scoped.groups.map((row: { id: string }) => row.id)).toEqual([trade])
    expect(scoped.groups[0]).toMatchObject({ permissions: null, permissionRevision: null })
    expect(scoped.collections).toEqual([])
    expect((await manage(editor.cookie, '/accounts')).status).toBe(403)
    expect((await manage(editor.cookie, `/groups/${trade}/members`)).status).toBe(403)

    await expectStatus(delegate(['groups.read', 'groups.members.read', 'groups.policy.read']), 200)
    expect((await manage(editor.cookie, `/groups/${trade}/members`)).status).toBe(200)
    expect((await manage(editor.cookie, `/groups/${other}/members`)).status).toBe(403)
    expect((await workspaceGroup(editor, trade)).permissions).toEqual(['practice.view'])
    await expectStatus(editPermissions(staff, editor.id, ['accounts.read', 'accounts.grants.read']), 200)
    expect((await directoryEntry(editor, editor.id)).groupDelegations).toEqual([{ groupId: trade, permissions: ['groups.read', 'groups.members.read', 'groups.policy.read'] }])

    await expectStatus(delegate(['groups.read', 'groups.write', 'groups.members.write']), 200)
    await expectStatus(manage(editor.cookie, `/groups/${trade}`, 'PATCH', { name: unique('Scoped rename'), expectedName: tradeName }), 204)
    expect((await manage(editor.cookie, `/groups/${other}`, 'PATCH', { name: unique('Outside scope'), expectedName: otherName })).status).toBe(403)
    await expectStatus(manage(editor.cookie, `/groups/${trade}/members/${learner.id}`, 'DELETE'), 204)
    expect((await manage(editor.cookie, `/groups/${other}/members/${learner.id}`, 'PUT')).status).toBe(403)
    expect((await manage(editor.cookie, `/groups/${trade}/permissions`, 'PUT', { revision: 0, permissions: [] })).status).toBe(403)
    await expectStatus(delegate([]), 200)
    expect((await manage(editor.cookie, `/groups/${trade}/members`)).status).toBe(403)
    expect((await json(await manage(editor.cookie, '/workspace'))).groups).toEqual([])
  })
})

describe('management writes', () => {
  it('answer the record as saved, so editors continue from its new revision without reading it again', async () => {
    const staff = await owner()
    const editor = await manager('saved-editor')
    const revision = await accessRevision(editor.id)
    expect(await json(await editPermissions(staff, editor.id, ['content.read'], revision))).toEqual({ accessRevision: revision + 1 })
    const groupId = await group(unique('Saved group'))
    expect(await json(await delegateGroup(staff, editor.id, groupId, ['groups.read'], revision + 1))).toEqual({ accessRevision: revision + 2 })
    expect(await json(await manage(staff.cookie, `/groups/${groupId}/permissions`, 'PUT', { permissions: ['practice.view'], revision: 0 })))
      .toEqual({ permissionRevision: 1 })

    const collection = newId()
    const created = await json(await manage(staff.cookie, `/collections/${collection}`, 'PUT', { title: 'Saved', audience: 'groups', groupIds: [groupId], revision: null }))
    expect(created).toEqual({ collection: { id: collection, title: 'Saved', audience: 'groups', groupIds: [groupId], revision: 0, status: 'draft', hasPublishedContent: false } })
    expect((await json(await manage(staff.cookie, '/workspace'))).collections).toContainEqual(created.collection)

    // The practice set comes back in the form it was stored in: options trimmed and choice letters in order.
    const resource = newId()
    const saved = { ...question('Which two?'), type: 'multi_choice', options: [' First ', 'Second', 'Third'], answer: 'CA' }
    const { resource: draft } = await json(await manage(staff.cookie, `/resources/${resource}`, 'PUT', { collectionId: collection, title: 'Set', questions: [saved], revision: null }))
    expect(draft).toEqual({ id: resource, collectionId: collection, title: 'Set', revision: 0, publishedRevision: null,
      questions: [{ ...saved, options: ['First', 'Second', 'Third'], answer: 'AC' }] })
    expect(await json(await manage(staff.cookie, `/resources/${resource}`))).toEqual({ resource: draft })
    expect(await json(await manage(staff.cookie, `/resources/${resource}/publish`, 'POST', { revision: 0 })))
      .toEqual({ resource: { id: resource, collectionId: collection, title: 'Set', revision: 0, publishedRevision: 0 } })
    expect((await json(await manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }))).collection)
      .toMatchObject({ revision: 1, status: 'published', hasPublishedContent: true })

    const exam = newId()
    const terms = { title: 'Saved exam', minutes: 20, passPercent: 50, sections: [{ slug: resource, count: 1 }] }
    const { exam: savedExam } = await json(await manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, revision: null }))
    expect(savedExam).toEqual({ id: exam, collectionId: collection, ...terms, revision: 0, publishedRevision: null, questionCount: 1 })
    expect(await json(await manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 0 })))
      .toEqual({ exam: { id: exam, collectionId: collection, title: 'Saved exam', minutes: 20, passPercent: 50, revision: 0, publishedRevision: 0, questionCount: 1 } })

    const material = newId()
    const sections = [{ id: newId(), locator: 'Page 1', text: 'Saved material text.' }]
    const { material: savedMaterial } = await json(await manage(staff.cookie, `/materials/${material}`, 'PUT',
      { collectionId: collection, title: 'Saved material', edition: '', sourceUrl: '', bankSlugs: [], sections, revision: null }))
    expect(savedMaterial).toEqual({ id: material, collectionId: collection, title: 'Saved material', edition: '', sourceUrl: '', bankSlugs: [],
      sections, document: null, revision: 0, publishedRevision: null })
    expect(await json(await manage(staff.cookie, `/materials/${material}`, 'PATCH', { action: 'publish', revision: 0 })))
      .toEqual({ material: { id: material, collectionId: collection, title: 'Saved material', revision: 0, publishedRevision: 0 } })
  })
})

describe('content publishing', () => {
  it('publishes reviewed revisions and audits every change exactly once', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['groups.create', 'groups.read', 'groups.members.write', ...contentGrants])
    const learner = await signedIn('alice', { permissions: ['practice.view'] })
    const learners = newId()
    const collection = newId()
    const resource = newId()
    await expectStatus(manage(editor.cookie, `/groups/${learners}`, 'PUT', { name: unique('Trade learners') }), 204)
    await expectStatus(manage(editor.cookie, `/groups/${learners}/members/${learner.id}`, 'PUT'), 204)
    await expectStatus(manage(editor.cookie, `/collections/${collection}`, 'PUT', { title: 'Trade cohort', audience: 'groups', groupIds: [learners], revision: null }), 200)
    const publishCollection = () => manage(editor.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 })
    const publishable = async () => (await json(await manage(editor.cookie, '/workspace'))).collections
      .find((row: { id: string }) => row.id === collection).hasPublishedContent
    expect(await publishable()).toBe(false)
    expect((await publishCollection()).status).toBe(409)

    const draft = { collectionId: collection, title: 'Private trade practice', questions: [question()], revision: null }
    await expectStatus(manage(editor.cookie, `/resources/${resource}`, 'PUT', draft), 200)
    const publishResource = (revision: number) => manage(editor.cookie, `/resources/${resource}/publish`, 'POST', { revision })
    expect(await publishable()).toBe(false)
    await expectStatus(publishResource(0), 200)
    expect(await publishable()).toBe(true)
    expect((await publishResource(0)).status).toBe(409)
    const offered = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets.some((set: { slug: string }) => set.slug === resource)
    expect(await offered()).toBe(false)
    await expectStatus(publishCollection(), 200)
    expect(await offered()).toBe(true)
    await expectStatus(manage(editor.cookie, `/collections/${collection}`, 'PATCH', { action: 'archive', revision: 1 }), 200)
    expect(await offered()).toBe(false)

    expect((await auditActions(staff.cookie)).sort()).toEqual([
      'group.created', 'group.member_added', 'collection.created', 'resource.created', 'resource.published', 'collection.published', 'collection.archived',
    ].sort())
    // Audit entries name the account or the content they changed, content only for readers who may read it.
    const names = async (actor: TestAccount) => Object.fromEntries((await auditEvents(actor.cookie))
      .map((event: { action: string; targetName: string | null }) => [event.action, event.targetName]))
    expect(await names(staff)).toEqual({
      'group.created': null, 'group.member_added': 'alice', 'collection.created': 'Trade cohort', 'collection.published': 'Trade cohort',
      'collection.archived': 'Trade cohort', 'resource.created': 'Private trade practice', 'resource.published': 'Private trade practice',
    })
    const auditor = await manager('auditor', ['audit.view'])
    // Without content access, an auditor sees who an entry is about, as with emails, but no content names.
    expect(Object.entries(await names(auditor)).filter(([, name]) => name !== null)).toEqual([['group.member_added', 'alice']])
  })

  it('publishes nothing when the publication fails', async () => {
    const editor = await manager('editor', contentGrants)
    const collection = newId()
    const resource = newId()
    await expectStatus(manage(editor.cookie, `/collections/${collection}`, 'PUT', { title: 'Collection', audience: 'signed_in', groupIds: [], revision: null }), 200)
    await expectStatus(manage(editor.cookie, `/resources/${resource}`, 'PUT', { collectionId: collection, title: 'Set', questions: [question()], revision: null }), 200)
    await sql("CREATE TRIGGER fail_publication BEFORE INSERT ON catalog_questions BEGIN SELECT RAISE(ABORT, 'publication failure'); END")
    const failures = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await json(await manage(editor.cookie, `/resources/${resource}/publish`, 'POST', { revision: 0 }), 500)).toEqual({ error: 'internal_error' })
    // The log names the route pattern and the failure, never the request's identifiers.
    expect(failures).toHaveBeenCalledWith('TestReady request failed', expect.objectContaining({
      method: 'POST', route: '/api/v1/manager/resources/:id/publish', error: 'Error', message: expect.stringContaining('publication failure'),
    }))
    expect(JSON.stringify(failures.mock.calls)).not.toContain(resource)
    failures.mockRestore()
    await sql('DROP TRIGGER fail_publication')
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM catalog_releases WHERE slug = ?').bind(resource).first('count')).toBe(0)
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'resource.published' AND target_id = ?").bind(resource).first('count')).toBe(0)
    await expectStatus(manage(editor.cookie, `/resources/${resource}/publish`, 'POST', { revision: 0 }), 200)
  })
})

describe('collection audiences', () => {
  async function audienceFixture() {
    const staff = await owner()
    const editor = await manager('collection-editor')
    const [first, second] = [await group(unique('Trade learners')), await group(unique('AI lab'))]
    const target = newId()
    const input = { title: 'Two groups', audience: 'groups', groupIds: [first, second], revision: null as number | null }
    await expectStatus(manage(staff.cookie, `/collections/${target}`, 'PUT', input), 200)
    const row = async (actor: TestAccount) => (await json(await manage(actor.cookie, '/workspace'))).collections.find((item: { id: string }) => item.id === target)
    const save = (body: object) => manage(editor.cookie, `/collections/${target}`, 'PUT', { ...input, ...body })
    return { staff, editor, first, second, target, input, row, save }
  }

  it('hide groups a manager cannot see and keep them on a rename', async () => {
    const { staff, editor, first, second, input, row, save } = await audienceFixture()
    const audienceWrite = ['content.read', 'content.write', 'content.audience.write']
    await expectStatus(editPermissions(staff, editor.id, ['content.read']), 200)
    expect((await row(editor)).groupIds).toBeNull()
    expect((await save({ revision: 0, groupIds: null })).status).toBe(403)

    await expectStatus(editPermissions(staff, editor.id, audienceWrite), 200)
    await expectStatus(delegateGroup(staff, editor.id, first, ['groups.read']), 200)
    expect((await row(editor)).groupIds).toBeNull()
    expect((await save({ revision: 0, title: 'Guess' })).status).toBe(409)
    expect((await save({ revision: 0, audience: 'signed_in', groupIds: [] })).status).toBe(409)
    await expectStatus(save({ revision: 0, groupIds: null, title: 'Safe rename' }), 200)
    expect(new Set((await row(staff)).groupIds)).toEqual(new Set(input.groupIds))
    expect((await save({ revision: 1, audience: 'signed_in', groupIds: null })).status).toBe(400)
    expect((await manage(editor.cookie, `/collections/${newId()}`, 'PUT', { ...input, groupIds: null })).status).toBe(400)

    await expectStatus(delegateGroup(staff, editor.id, second, ['groups.read']), 200)
    expect(new Set((await row(editor)).groupIds)).toEqual(new Set(input.groupIds))
    await expectStatus(save({ revision: 1, groupIds: [first] }), 200)
    expect((await row(staff)).groupIds).toEqual([first])
  })

  it('change only with the audience grant', async () => {
    const { staff, editor, first, second, row, save } = await audienceFixture()
    await expectStatus(editPermissions(staff, editor.id, ['content.read', 'content.write', 'groups.read']), 200)
    await expectStatus(save({ revision: 0, title: 'Visible rename' }), 200)
    expect((await save({ revision: 1, groupIds: [first] })).status).toBe(409)
    expect((await manage(editor.cookie, `/collections/${newId()}`, 'PUT', { title: 'New', audience: 'groups', groupIds: [second], revision: null })).status).toBe(409)
    await expectStatus(editPermissions(staff, editor.id, ['content.read', 'content.write', 'content.audience.write', 'groups.read']), 200)
    await expectStatus(save({ revision: 1, groupIds: [first] }), 200)
    expect((await row(staff)).groupIds).toEqual([first])
  })

  it('are read with the access the manager has at the time of reading', async () => {
    const { staff, editor, second, target } = await audienceFixture()
    const draft = newId()
    await expectStatus(manage(staff.cookie, `/resources/${draft}`, 'PUT', { collectionId: target, title: 'Draft', questions: [question()], revision: null }), 200)
    await sql('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)', editor.id,
      JSON.stringify(['content.read', 'content.write', 'groups.read']))
    const repository = storeOf(editor)
    expect((await repository.workspace()).groups.map(row => row.id)).toContain(second)
    expect(await repository.draft(draft)).not.toBeNull()
    await sql("DELETE FROM management_grants WHERE user_id = ? AND permission = 'groups.read'", editor.id)
    const withoutGroups = await repository.workspace()
    expect(withoutGroups.collections.find(row => row.id === target)!.groupIds).toBeNull()
    expect(JSON.stringify(withoutGroups)).not.toContain(second)
    await sql('DELETE FROM management_grants WHERE user_id = ?', editor.id)
    expect((await repository.workspace()).collections).toEqual([])
    expect(await repository.draft(draft)).toBeNull()
    expect(await repository.drafts(target)).toEqual([])
    const ownerStore = storeOf(staff)
    await sql("UPDATE users SET status = 'suspended' WHERE id = ?", staff.id)
    expect(await ownerStore.workspace()).toEqual({ groups: [], collections: [] })
  })

  it.each([
    { name: 'content.read', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.read'", changesAudience: false },
    { name: 'content.write', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.write'", changesAudience: false },
    { name: 'content.audience.write', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'content.audience.write'", changesAudience: true },
    { name: 'groups.read', sql: "DELETE FROM management_grants WHERE user_id = ? AND permission = 'groups.read'", changesAudience: true },
    { name: 'active account', sql: "UPDATE users SET status = 'suspended' WHERE id = ?", changesAudience: false },
    { name: 'manager role', sql: "UPDATE users SET role = 'learner' WHERE id = ?", changesAudience: false },
  ])('are not saved after the manager loses the $name', async scenario => {
    const { editor, first, target } = await audienceFixture()
    await sql('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)', editor.id,
      JSON.stringify(['content.read', 'content.write', 'content.audience.write', 'groups.read']))
    const repository = storeOf(editor)
    const input = scenario.changesAudience
      ? { title: 'Everyone', audience: 'signed_in' as const, groupIds: [] }
      : { title: 'Renamed', audience: 'groups' as const, groupIds: [first] }
    const snapshot = () => env.DB.prepare(`SELECT title, audience, revision, (SELECT json_group_array(group_id) FROM collection_groups WHERE collection_id = ?1) AS groups,
      (SELECT COUNT(*) FROM manager_audit WHERE target_id = ?1) AS audits FROM collections WHERE id = ?1`).bind(target).first()
    const before = await snapshot()
    await sql(scenario.sql, editor.id)
    expect(await repository.saveCollection(target, input, 0)).toBeNull()
    expect(await snapshot()).toEqual(before)
    expect(await repository.saveCollection(newId(), { title: 'New', audience: 'groups', groupIds: [first] }, null)).toBeNull()
  })
})

describe('collection delegations', () => {
  it('scope a manager to one collection\'s content, sources and tutor preview', async () => {
    const staff = await owner()
    const examiner = await manager('collection-examiner')
    const assigned = await publishedPractice(staff.cookie, [question()])
    const other = await publishedPractice(staff.cookie, [question()], { title: 'Other collection' })
    const material = newId()
    await expectStatus(manage(staff.cookie, `/materials/${material}`, 'PUT', {
      collectionId: other.collection, title: 'Restricted source', edition: '', sourceUrl: '', bankSlugs: [], revision: null,
      sections: [{ id: newId(), locator: 'Page 1', text: 'Outside the assignment.' }],
    }), 200)
    const assignment = `/accounts/${examiner.id}/collection-delegations/${assigned.collection}`
    const grants = ['content.read', 'content.write', 'content.publish', 'content.tutor.preview']
    const revision = await accessRevision(examiner.id)
    expect((await manage(examiner.cookie, assignment, 'PUT', { permissions: grants, revision })).status).toBe(403)
    expect((await manage(staff.cookie, assignment, 'PUT', { permissions: ['content.publish'], revision })).status).toBe(400)
    await expectStatus(manage(staff.cookie, assignment, 'PUT', { permissions: grants, revision }), 200)
    expect((await manage(staff.cookie, assignment, 'PUT', { permissions: [], revision })).status).toBe(409)

    expect((await json(await manage(examiner.cookie, '/workspace'))).collections.map((row: { id: string }) => row.id)).toEqual([assigned.collection])
    // Learnings follow the collection assignment: the examiner authors in theirs and cannot reach another collection's.
    const [mine, theirs] = [newId(), newId()]
    const learning = (collectionId: string) => ({ collectionId, title: 'Learning', description: '', references: [], revision: null, owned: false })
    expect((await json(await author(examiner.cookie, `/learnings/${mine}`, 'PUT', learning(assigned.collection)))).learning).toMatchObject({ id: mine, owned: false })
    expect((await json(await author(examiner.cookie, `/learnings/${mine}`))).workspace)
      .toMatchObject({ can: { edit: true, plan: true, publish: true, previewGuide: true }, materials: [], learning: { owned: false } })
    expect((await author(examiner.cookie, `/learnings/${newId()}`, 'PUT', learning(other.collection))).status).toBe(404)
    await expectStatus(author(staff.cookie, `/learnings/${theirs}`, 'PUT', learning(other.collection)), 200)
    expect((await author(examiner.cookie, `/learnings/${theirs}`)).status).toBe(404)
    expect((await author(examiner.cookie, `/learnings/${theirs}`, 'PUT', { title: 'Learning', description: '', references: [], revision: 0 })).status).toBe(404)
    expect((await json(await author(examiner.cookie, `/collections/${other.collection}/learnings`))).learnings).toEqual([])
    expect((await json(await author(examiner.cookie, `/collections/${assigned.collection}/learnings`))).learnings)
      .toEqual([{ id: mine, title: 'Learning', revision: 0, publishedRevision: null }])
    expect((await manage(examiner.cookie, `/resources/${assigned.resource}`)).status).toBe(200)
    expect((await manage(examiner.cookie, `/resources/${other.resource}`)).status).toBe(404)
    expect((await manage(examiner.cookie, `/materials/${material}`)).status).toBe(404)
    expect((await manage(examiner.cookie, `/materials/${material}`, 'PATCH', { action: 'publish', revision: 0 })).status).toBe(404)
    expect((await manage(examiner.cookie, `/collections/${other.collection}/materials`)).status).toBe(404)
    const preview = { instructions: 'Preview test only.', question: 'What should I study?', locale: 'en' }
    expect((await author(examiner.cookie, `/learnings/${mine}/guide/preview`, 'POST', preview)).status).toBe(200)
    expect((await author(examiner.cookie, `/learnings/${theirs}/guide/preview`, 'POST', preview)).status).toBe(404)

    await expectStatus(manage(staff.cookie, assignment, 'PUT', { permissions: [], revision: revision + 1 }), 200)
    expect((await manage(examiner.cookie, '/workspace')).status).toBe(403)
  })
})

describe('management writes recheck access atomically', () => {
  async function raceFixture() {
    const staff = await signedIn('management-owner-race', { role: 'owner' })
    const editor = await signedIn('management-write-race', { role: 'manager' })
    const subject = await signedIn('management-subject-race')
    const scopedName = unique('Race group')
    const scoped = await group(scopedName)
    const otherGroup = await group(unique('Race other group'))
    const collection = newId()
    const draft = newId()
    const raceQuestion = question()
    await env.DB.batch([
      env.DB.prepare('INSERT INTO collections (id, title, audience, published_at) VALUES (?, ?, ?, ?)').bind(collection, 'Race collection', 'signed_in', Date.now()),
      env.DB.prepare('INSERT INTO resource_drafts (id, collection_id, title, questions) VALUES (?, ?, ?, ?)')
        .bind(draft, collection, 'Race draft', JSON.stringify([raceQuestion])),
      env.DB.prepare('INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (?, ?, 1, ?)').bind(collection, newId(), 'Race release'),
      env.DB.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)').bind(editor.id, JSON.stringify([
        'accounts.read', 'accounts.status.write', 'accounts.sessions.revoke', 'groups.read', 'groups.create', ...contentGrants,
      ])),
      env.DB.prepare('INSERT INTO management_grants (user_id, group_id, permission) SELECT ?, ?, value FROM json_each(?)')
        .bind(editor.id, scoped, JSON.stringify(['groups.read', 'groups.write', 'groups.members.write'])),
    ])
    const tables = ['users', 'sessions', 'learner_groups', 'group_members', 'management_grants', 'account_permissions', 'collections',
      'collection_groups', 'resource_drafts', 'catalog_releases', 'catalog_questions', 'catalog_answer_keys', 'manager_audit']
    const snapshot = () => Promise.all(tables.map(async table => (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results))
    return {
      staff, editor, subject, scoped, scopedName, otherGroup, collection, draft, snapshot,
      editorStore: storeOf(editor),
      ownerStore: storeOf(staff),
      collectionInput: { title: 'Updated race collection', audience: 'signed_in' as const, groupIds: [] },
      draftInput: { collectionId: collection, title: 'Updated race draft', questions: JSON.stringify([raceQuestion]) },
      editorDigest: await tokenDigest(editor.token),
      ownerDigest: await tokenDigest(staff.token),
    }
  }

  type Race = Awaited<ReturnType<typeof raceFixture>>
  const removeGrant = (race: Race, permission: string) =>
    sql('DELETE FROM management_grants WHERE user_id = ? AND permission = ? AND group_id IS NULL', race.editor.id, permission)

  /** Whether a repository write committed: it answers what it saved, or true. */
  const committed = async (write: Promise<unknown>) => ![null, false].includes(await write as null | boolean)

  async function expectDenied(race: Race, change: () => Promise<unknown>, operation: () => Promise<unknown>) {
    await change()
    const before = await race.snapshot()
    expect(await committed(operation())).toBe(false)
    expect(await race.snapshot()).toEqual(before)
  }

  const operations = [
    { name: 'create a group', grant: 'groups.create', run: (race: Race) => race.editorStore.createGroup(newId(), unique('Denied group')) },
    { name: 'revoke sessions', grant: 'accounts.sessions.revoke', run: (race: Race) => race.editorStore.revokeSessions(race.subject.id) },
    { name: 'suspend an account', grant: 'accounts.status.write', run: (race: Race) => race.editorStore.accountStatus(race.subject.id, true) },
    { name: 'create a collection', grant: 'content.write', run: (race: Race) => race.editorStore.saveCollection(newId(), race.collectionInput, null) },
    { name: 'update a collection', grant: 'content.read', run: (race: Race) => race.editorStore.saveCollection(race.collection, race.collectionInput, 0) },
    { name: 'archive a collection', grant: 'content.publish', run: (race: Race) => race.editorStore.collectionStatus(race.collection, 0, false) },
    { name: 'save a draft', grant: 'content.write', run: (race: Race) => race.editorStore.saveDraft(race.draft, race.draftInput, 0) },
    { name: 'publish a draft', grant: 'content.publish', run: (race: Race) => race.editorStore.publishDraft(race.draft, 0) },
    { name: 'rename a group', grant: 'groups.write', scoped: true, run: (race: Race) => race.editorStore.renameGroup(race.scoped, race.scopedName, unique('Denied rename')) },
    { name: 'delete a group', grant: 'groups.write', scoped: true, run: (race: Race) => race.editorStore.deleteGroup(race.scoped) },
    { name: 'add a member', grant: 'groups.members.write', scoped: true, run: (race: Race) => race.editorStore.membership(race.scoped, race.subject.id, true) },
  ]

  it.each(operations)('a manager can $name only with the current $grant grant', async operation => {
    const race = await raceFixture()
    const revoke = operation.scoped
      ? () => sql('DELETE FROM management_grants WHERE user_id = ? AND group_id = ? AND permission = ?', race.editor.id, race.scoped, operation.grant)
      : () => removeGrant(race, operation.grant)
    await expectDenied(race, revoke, () => operation.run(race))
    await sql('INSERT INTO management_grants (user_id, group_id, permission) VALUES (?, ?, ?)', race.editor.id, operation.scoped ? race.scoped : null, operation.grant)
    expect(await committed(operation.run(race))).toBe(true)
  })

  it.each([
    { name: 'session revoked', change: (race: Race) => sql('DELETE FROM sessions WHERE token_digest = ?', race.editorDigest) },
    { name: 'session expired', change: (race: Race) => sql('UPDATE sessions SET expires_at = 0 WHERE token_digest = ?', race.editorDigest) },
    { name: 'session reassigned', change: (race: Race) => sql('UPDATE sessions SET user_id = ? WHERE token_digest = ?', race.subject.id, race.editorDigest) },
    { name: 'account suspended', change: (race: Race) => sql("UPDATE users SET status = 'suspended' WHERE id = ?", race.editor.id) },
    { name: 'manager demoted', change: (race: Race) => sql("UPDATE users SET role = 'learner' WHERE id = ?", race.editor.id) },
  ])('no manager write commits after the $name', async ({ change }) => {
    const race = await raceFixture()
    await change(race)
    for (const operation of operations) await expectDenied(race, async () => {}, () => operation.run(race))
  })

  it('a group grant does not apply to another group', async () => {
    const race = await raceFixture()
    await expectDenied(race, () => sql('UPDATE management_grants SET group_id = ? WHERE user_id = ? AND group_id = ?', race.otherGroup, race.editor.id, race.scoped),
      () => race.editorStore.renameGroup(race.scoped, race.scopedName, unique('Denied rename')))
  })

  it.each([
    { name: 'owner role revoked', change: (race: Race) => sql("UPDATE users SET role = 'manager' WHERE id = ?", race.staff.id) },
    { name: 'owner suspended', change: (race: Race) => sql("UPDATE users SET status = 'suspended' WHERE id = ?", race.staff.id) },
    { name: 'owner session revoked', change: (race: Race) => sql('DELETE FROM sessions WHERE token_digest = ?', race.ownerDigest) },
  ])('no owner write commits after the $name', async ({ change }) => {
    const race = await raceFixture()
    await change(race)
    for (const operation of [
      () => race.ownerStore.setGroupPermissions(race.scoped, ['practice.view'], 0),
      async () => race.ownerStore.accountRole(race.subject.id, 'manager', await accessRevision(race.subject.id)),
      async () => race.ownerStore.setPermissions(race.subject.id, ['practice.view'], await accessRevision(race.subject.id)),
      async () => race.ownerStore.setGroupDelegation(race.editor.id, { groupId: race.scoped, permissions: ['groups.read'] }, await accessRevision(race.editor.id)),
    ]) await expectDenied(race, async () => {}, operation)
  })

  it('a demoted owner cannot control another manager even with account grants', async () => {
    const race = await raceFixture()
    await sql("UPDATE users SET role = 'manager' WHERE id = ?", race.staff.id)
    await sql('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)', race.staff.id,
      JSON.stringify(['accounts.read', 'accounts.status.write', 'accounts.sessions.revoke', 'groups.read', 'groups.members.write']))
    for (const operation of [
      () => race.ownerStore.accountStatus(race.editor.id, true),
      () => race.ownerStore.revokeSessions(race.editor.id),
      () => race.ownerStore.membership(race.scoped, race.editor.id, true),
    ]) await expectDenied(race, async () => {}, operation)
  })

  it.each([
    { name: 'manager session revoked', actor: 'editor' as const, change: (race: Race) => sql('DELETE FROM sessions WHERE token_digest = ?', race.editorDigest),
      run: (race: Race, store: ManagementRepository) => store.saveDraft(race.draft, race.draftInput, 0) },
    { name: 'scoped group grant revoked', actor: 'editor' as const, change: (race: Race) => sql("DELETE FROM management_grants WHERE group_id = ? AND permission = 'groups.write'", race.scoped),
      run: (race: Race, store: ManagementRepository) => store.renameGroup(race.scoped, race.scopedName, unique('Denied rename')) },
    { name: 'scoped group deletion grant revoked', actor: 'editor' as const, change: (race: Race) => sql("DELETE FROM management_grants WHERE group_id = ? AND permission = 'groups.write'", race.scoped),
      run: (race: Race, store: ManagementRepository) => store.deleteGroup(race.scoped) },
    { name: 'owner role revoked', actor: 'staff' as const, change: (race: Race) => sql("UPDATE users SET role = 'manager' WHERE id = ?", race.staff.id),
      run: async (race: Race, store: ManagementRepository) => store.setPermissions(race.subject.id, ['practice.view'], await accessRevision(race.subject.id)) },
  ])('access is rechecked inside the committing batch: $name', async ({ actor, change, run }) => {
    const race = await raceFixture()
    let before: unknown
    // The change lands after the repository's reads, immediately before its write batch.
    const intercepted = {
      prepare: (query: string) => env.DB.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        await change(race)
        before = await race.snapshot()
        return env.DB.batch(statements)
      },
    } as unknown as D1Database
    expect(await committed(run(race, storeOf(race[actor], intercepted)))).toBe(false)
    expect(await race.snapshot()).toEqual(before)
  })

  it('commits a permission change whose authorizing session expires mid-write, with its audit entry', async () => {
    const race = await raceFixture()
    const revision = await accessRevision(race.subject.id)
    await sql(`CREATE TRIGGER expire_owner_during_access_replace AFTER DELETE ON account_permissions WHEN OLD.user_id = '${race.subject.id}'
      BEGIN UPDATE sessions SET expires_at = 0 WHERE user_id = '${race.staff.id}'; END`)
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'practice.view')", race.subject.id)
    expect(await race.ownerStore.setPermissions(race.subject.id, ['generate.run'], revision)).toEqual({ accessRevision: revision + 1 })
    expect(await accessRevision(race.subject.id)).toBe(revision + 1)
    expect((await env.DB.prepare('SELECT permission FROM account_permissions WHERE user_id = ?').bind(race.subject.id).all()).results).toEqual([{ permission: 'generate.run' }])
    expect(JSON.parse((await env.DB.prepare("SELECT detail FROM manager_audit WHERE target_id = ? AND action = 'account.permissions_changed'")
      .bind(race.subject.id).first<string>('detail'))!)).toEqual({ permissions: ['generate.run'] })
  })
})

describe('learner policies', () => {
  it('save every learner permission on a group and on an account', async () => {
    const staff = await owner()
    const learner = await signedIn('learner')
    const everything = [...learnerPermissions]
    const id = newId()
    await expectStatus(manage(staff.cookie, `/groups/${id}`, 'PUT', { name: unique('Full access') }), 204)
    await expectStatus(manage(staff.cookie, `/groups/${id}/permissions`, 'PUT', { permissions: everything, revision: 0 }), 200)
    await expectStatus(manage(staff.cookie, `/groups/${id}/members/${learner.id}`, 'PUT'), 204)
    expect(await workspaceGroup(staff, id)).toMatchObject({ permissions: everything, permissionRevision: 1 })
    expect((await account(learner.cookie)).permissions).toEqual(everything)

    const editor = await signedIn('editor')
    await expectStatus(changeRole(staff, editor.id, 'manager'), 200)
    await expectStatus(editPermissions(staff, editor.id, [...everything, ...managerPermissions]), 200)
    expect(new Set((await account(editor.cookie)).permissions)).toEqual(new Set([...everything, ...managerPermissions]))
  })
})
