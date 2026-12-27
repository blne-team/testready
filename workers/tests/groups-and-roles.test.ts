import { newId, type Assignment, type OrganizationAuditEvent, type Permission, type Role } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { sql } from './helpers/fixtures'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'

const give = (org: TestOrganization, who: TestMember, principal: string, role: string, scope = org.id, expiresAt: number | null = null) =>
  org.call(who, `/access/${scope}/${principal}/${role}`, 'PUT', { expiresAt })
const take = (org: TestOrganization, who: TestMember, principal: string, role: string, scope = org.id) => org.call(who, `/access/${scope}/${principal}/${role}`, 'DELETE')
const held = async (org: TestOrganization, who: TestMember, path: string): Promise<Assignment[]> => (await json(await org.call(who, path))).items
const add = (org: TestOrganization, who: TestMember, group: string, member: string) => org.call(who, `/groups/${group}/members`, 'POST', { member })
const session = async (org: TestOrganization, who: TestMember) => json(await org.call(who, '/session'))
/** A role of the organization's own. */
const custom = async (org: TestOrganization, name: string, ...permissions: Permission[]): Promise<Role> => json(await org.call(org.owner, '/roles', 'POST', { name, permissions }), 201)

describe('groups', () => {
  it('are made, renamed and deleted by staff who may, under names of their own', async () => {
    const org = await organization()
    const created = await json(await org.call(org.owner, '/groups', 'POST', { name: 'Readers' }), 201)
    expect(await json(await org.call(org.owner, '/groups', 'POST', { name: 'readers' }), 409)).toEqual({ error: 'name_taken' })
    const other = await json(await org.call(org.owner, '/groups', 'POST', { name: 'Writers' }), 201)
    const rename = (name: string, revision: number) => org.call(org.owner, `/groups/${other.id}`, 'PATCH', { name, revision })
    expect(await json(await rename('READERS', 0), 409)).toEqual({ error: 'name_taken' })
    expect(await json(await rename('Authors', 0))).toMatchObject({ id: other.id, name: 'Authors', revision: 1 })
    expect(await json(await rename('Late', 0), 409)).toMatchObject({ error: 'management_conflict', current: { name: 'Authors', revision: 1 } })
    expect((await json(await org.call(org.owner, '/groups'))).items.map((group: { name: string }) => group.name)).toEqual(['Authors', 'Readers'])
    await expectStatus(org.call(org.owner, `/groups/${created.id}`, 'DELETE'), 204)
    expect((await org.call(org.owner, `/groups/${created.id}`, 'DELETE')).status).toBe(404)
    expect((await org.call(await org.member('people', 'people-manager'), '/groups', 'POST', { name: 'More' })).status).toBe(403)
    expect((await org.audited()).slice(-3).map(entry => [entry.action, JSON.parse(entry.detail!)])).toEqual([
      ['group.created', { name: 'Writers' }], ['group.renamed', { name: 'Authors', before: 'Writers' }], ['group.deleted', { name: 'Readers' }]])
  })

  it('are seen and filled by the manager of one group, who learns nothing of the others', async () => {
    const org = await organization()
    const [mine, other] = [await org.group('Mine'), await org.group('Other')]
    const manager = await org.member('manager')
    await org.give(manager.id, 'group-manager', mine)
    const learner = await org.member('learner')
    await sql('UPDATE memberships SET email = ? WHERE id = ?', 'learner@example.test', learner.id)
    expect((await json(await org.call(manager, '/groups'))).items.map((group: { id: string }) => group.id)).toEqual([mine])
    await expectStatus(add(org, manager, mine, 'LEARNER@example.test'), 204)
    expect(await json(await add(org, manager, mine, learner.id), 409)).toEqual({ error: 'already_member' })
    // The group's page: what this person may do with it, and who is in it. Quotas are for staff who set them.
    expect(await json(await org.call(manager, `/groups/${mine}`))).toEqual({
      group: { id: mine, name: 'Mine', revision: 0, can: ['groups.read', 'groups.members.read', 'groups.members.write'] }, enrol: true, access: null,
      members: { items: [{ id: learner.id, name: 'learner', email: 'learner@example.test', status: 'active' }], nextCursor: null },
    })
    expect((await org.call(manager, `/groups/${other}`)).status).toBe(404)
    expect((await add(org, manager, other, learner.id)).status).toBe(404)
    expect((await add(org, manager, mine, newId())).status).toBe(409)
    expect((await json(await org.call(manager, `/groups/${mine}/members`))).items).toEqual([{ id: learner.id, name: 'learner', email: 'learner@example.test', status: 'active' }])
    // Suspending someone changes nothing about their groups.
    const away = await org.member('away')
    await sql(`UPDATE memberships SET status = 'suspended' WHERE id = ?`, away.id)
    await expectStatus(add(org, manager, mine, away.id), 204)
    await expectStatus(org.call(manager, `/groups/${mine}/members/${learner.id}`, 'DELETE'), 204)
    expect((await org.audited()).slice(-3).map(entry => [entry.action, entry.target, JSON.parse(entry.detail!)])).toEqual([
      ['member.added_to_group', learner.id, { group: mine, groupName: 'Mine' }], ['member.added_to_group', away.id, { group: mine, groupName: 'Mine' }], ['member.removed_from_group', learner.id, { group: mine, groupName: 'Mine' }]])
  })

  it('give their roles, so joining one takes someone who could give those, and nobody adds themself', async () => {
    const org = await organization()
    const leads = await org.group('Leads')
    const collection = await org.collection()
    await org.give(leads, 'author', collection)
    const people = await org.member('people', 'people-manager')
    const learner = await org.member('learner')
    // The group's page says which roles those are, to staff who may see roles.
    const given = [{ principal: { id: leads, kind: 'group', name: 'Leads' }, roleId: 'author', scope: { id: collection, kind: 'collection' } }]
    expect((await json(await org.call(org.owner, `/groups/${leads}`))).access).toMatchObject({ items: given, nextCursor: null })
    expect((await json(await org.call(people, `/groups/${leads}/access`))).items).toMatchObject(given)
    expect((await org.call(learner, `/groups/${leads}/access`)).status).toBe(404)
    expect((await add(org, people, leads, learner.id)).status).toBe(409)
    expect((await add(org, org.owner, leads, org.owner.id)).status).toBe(409)
    await expectStatus(add(org, org.owner, leads, learner.id), 204)
    expect((await session(org, learner)).heldSomewhere).toContain('content.write')
    expect((await org.call(people, `/groups/${leads}/members/${learner.id}`, 'DELETE')).status).toBe(409)
    await expectStatus(org.call(org.owner, `/groups/${leads}`, 'DELETE'), 204)
    expect((await session(org, learner)).heldSomewhere).toEqual([])
  })
})

describe('giving access', () => {
  it('takes every permission of the role at that place, and reaches no further', async () => {
    const org = await organization()
    const [physics, maths] = [await org.collection(), await org.collection()]
    const lead = await org.member('lead')
    const role = await custom(org, 'Lead', 'access.read', 'access.assign', 'content.read', 'content.write')
    await org.give(lead.id, role.id, physics)
    const sam = await org.member('sam')
    await expectStatus(give(org, lead, sam.id, 'author', physics), 204)
    expect((await give(org, lead, sam.id, 'publisher', physics)).status).toBe(403)
    expect((await give(org, lead, sam.id, 'author', maths)).status).toBe(404)
    expect((await give(org, lead, sam.id, 'author')).status).toBe(404)
    expect(await held(org, lead, `/access/${physics}`)).toEqual(expect.arrayContaining([
      { principal: { id: sam.id, kind: 'space', name: 'sam' }, scope: { id: physics, kind: 'collection', name: 'Collection' }, roleId: 'author', roleName: 'Author', expiresAt: null, removable: true },
      expect.objectContaining({ principal: { id: org.owner.id, kind: 'space', name: 'Olivia Owner' }, roleId: 'owner', scope: { id: org.id, kind: 'organization', name: 'Acme' }, removable: false })]))
    // The page is offered the roles it can give there, and no other.
    const { place, roles } = await json(await org.call(lead, `/access/${physics}`))
    expect(place).toEqual({ id: physics, kind: 'collection', name: 'Collection' })
    expect(roles.map((entry: Role) => entry.id)).toEqual(['author', role.id])
    expect((await org.call(lead, `/access/${maths}`)).status).toBe(404)
    // Sam may write there, and give nobody anything.
    expect((await give(org, sam, lead.id, 'learner', physics)).status).toBe(403)
    expect((await org.call(sam, `/access/${physics}`)).status).toBe(403)
    await expectStatus(take(org, lead, sam.id, 'author', physics), 204)
    expect((await session(org, sam)).heldSomewhere).toEqual([])
  })

  it('lets staff who decide who learns somewhere give learner roles there, and see only those', async () => {
    const org = await organization()
    const collection = await org.collection()
    const manager = await org.member('manager')
    await org.give(manager.id, 'content-manager', collection)
    const readers = await org.group('Readers')
    await expectStatus(give(org, manager, readers, 'learner-with-tutor', collection), 204)
    await expectStatus(give(org, manager, org.id, 'preview-visitor', collection), 204)
    expect((await give(org, manager, readers, 'author', collection)).status).toBe(403)
    expect((await held(org, manager, `/access/${collection}`)).map(entry => entry.roleId).sort()).toEqual(['learner-with-tutor', 'preview-visitor'])
    expect((await json(await org.call(manager, '/roles'))).items.map((role: Role) => role.id)).toContain('learner')
    expect((await org.call(await org.member('learner', 'learner'), '/roles')).status).toBe(403)
  })

  it('are given to everyone in the organization by staff who may, and are learners\' alone', async () => {
    const org = await organization()
    const [learner, people] = [await org.member('learner'), await org.member('people', 'people-manager')]
    const finds = await custom(org, 'Finder', 'content.discover')
    expect((await session(org, learner)).held).toEqual([])
    for (const role of ['preview-visitor', finds.id]) await expectStatus(give(org, org.owner, org.id, role), 204)
    expect((await session(org, learner)).held).toEqual(['content.discover'])
    // Whoever may see roles reads what everyone holds; to anyone else it is not there to read.
    const given = await held(org, people, '/everyone/access')
    expect(given.map(entry => [entry.principal.kind, entry.roleId, entry.scope.id])).toEqual(['preview-visitor', finds.id].sort().map(role => ['organization', role, org.id]))
    expect((await org.call(learner, '/everyone/access')).status).toBe(403)
    // It is part of what each person can reach, on their own page too, and theirs to see.
    for (const [who, access] of [[learner, await held(org, learner, `/members/${learner.id}/access`)], [people, (await json(await org.call(people, `/members/${learner.id}`))).access.items]] as const) {
      expect(access.map((entry: Assignment) => [entry.principal.kind, entry.roleId]).sort(), who.id).toEqual(['preview-visitor', finds.id].sort().map(role => ['organization', role]))
    }
    // Nobody chose who is among them, so no role gives them staff's work, and none they hold gains it.
    for (const role of ['auditor', 'author', 'administrator']) expect((await give(org, org.owner, org.id, role)).status, role).toBe(403)
    const widened = await org.call(org.owner, `/roles/${finds.id}`, 'PUT', { name: 'Finder', permissions: ['content.discover', 'members.read'], revision: finds.revision })
    expect(widened.status).toBe(403)
    expect((await take(org, learner, org.id, 'preview-visitor')).status).toBe(403)
    for (const role of ['preview-visitor', finds.id]) await expectStatus(take(org, org.owner, org.id, role), 204)
    expect((await session(org, learner)).held).toEqual([])
  })

  it('ends when it was said to, and can be given an end later', async () => {
    const org = await organization()
    const collection = await org.collection()
    const learner = await org.member('learner')
    expect((await give(org, org.owner, learner.id, 'learner', collection, Date.now() - 1)).status).toBe(403)
    const end = Date.now() + 60_000
    for (const expiresAt of [null, end]) await expectStatus(give(org, org.owner, learner.id, 'learner', collection, expiresAt), 204)
    expect((await held(org, learner, `/members/${learner.id}/access`)).map(entry => [entry.roleId, entry.expiresAt])).toEqual([['learner', end]])
    await sql('UPDATE role_assignments SET expires_at = 1 WHERE scope_id = ?', collection)
    expect((await session(org, learner)).heldSomewhere).toEqual([])
    expect(await held(org, learner, `/members/${learner.id}/access`)).toEqual([])
  })

  it('is never to oneself, but anyone may leave a role', async () => {
    const org = await organization()
    const administrator = await org.member('administrator', 'administrator')
    expect((await give(org, administrator, administrator.id, 'auditor')).status).toBe(403)
    const auditor = await org.member('auditor', 'auditor')
    await expectStatus(take(org, auditor, auditor.id, 'auditor'), 204)
    expect((await session(org, auditor)).held).toEqual([])
    // A member's own space is not a role to give or take.
    expect((await take(org, auditor, auditor.id, 'personal', auditor.id)).status).toBe(403)
    expect((await give(org, org.owner, auditor.id, 'board-editor')).status).toBe(403)
  })

  it('keeps owning for people, across the organization, and always leaves one', async () => {
    const org = await organization()
    const [group, collection] = [await org.group('Owners'), await org.collection()]
    const second = await org.member('second')
    const administrator = await org.member('administrator', 'administrator')
    for (const [principal, scope, expiresAt] of [[group, org.id, null], [org.id, org.id, null], [second.id, collection, null], [second.id, org.id, Date.now() + 60_000]] as const) {
      expect((await give(org, org.owner, principal, 'owner', scope, expiresAt)).status).toBe(403)
    }
    expect((await give(org, administrator, second.id, 'owner')).status).toBe(403)
    expect(await json(await take(org, org.owner, org.owner.id, 'owner'), 409)).toEqual({ error: 'last_owner' })
    expect((await take(org, administrator, org.owner.id, 'owner')).status).toBe(403)
    await expectStatus(give(org, org.owner, second.id, 'owner'), 204)
    await expectStatus(take(org, org.owner, org.owner.id, 'owner'), 204)
    expect((await session(org, org.owner)).held).toEqual([])
  })

  it('refuses a role that does nothing there, and one from another organization', async () => {
    const [here, there] = [await organization(), await organization()]
    const [group, member] = [await here.group('Group'), await here.member('member')]
    expect(await json(await give(here, here.owner, member.id, 'learner', group), 400)).toEqual({ error: 'role_does_not_fit' })
    const foreign = await custom(there, 'Theirs', 'learning.view')
    expect((await give(here, here.owner, member.id, foreign.id)).status).toBe(403)
    expect((await give(here, here.owner, there.owner.id, 'learner')).status).toBe(403)
  })

  it('gives the group that registering people join learner roles only', async () => {
    const org = await organization()
    const newcomers = await org.group('Newcomers')
    await sql('UPDATE organization_settings SET registration_group_id = ? WHERE organization_id = ?', newcomers, org.id)
    expect((await give(org, org.owner, newcomers, 'auditor')).status).toBe(403)
    const role = await custom(org, 'Starter', 'learning.view')
    await expectStatus(give(org, org.owner, newcomers, role.id), 204)
    const change = (permissions: Permission[], revision: number) => org.call(org.owner, `/roles/${role.id}`, 'PUT', { name: 'Starter', permissions, revision })
    expect((await change(['learning.view', 'audit.view'], 0)).status).toBe(403)
    await expectStatus(change(['learning.view', 'learning.boards'], 0), 200)
  })
})

describe('an organization\'s own roles', () => {
  it('hold permissions of learners and staff, and change for everyone who holds them', async () => {
    const org = await organization()
    const role = await custom(org, 'Helper', 'groups.read', 'members.read')
    expect(role).toEqual({ id: role.id, name: 'Helper', builtIn: false, permissions: ['groups.read', 'members.read'], revision: 0, given: 0 })
    const helper = await org.member('helper')
    await expectStatus(give(org, org.owner, helper.id, role.id), 204)
    expect((await session(org, helper)).held).toEqual(['members.read', 'groups.read'])
    // How often it is given is counted here, without what has ended, and never across organizations.
    await give(org, org.owner, await org.group('Helpers'), role.id)
    await sql('UPDATE role_assignments SET expires_at = 1 WHERE role_id = ? AND principal_id <> ?', role.id, helper.id)
    await (await organization()).member('elsewhere', 'auditor')
    const { items }: { items: Role[] } = await json(await org.call(org.owner, '/roles'))
    expect(items.flatMap(entry => entry.given ? [[entry.name, entry.given]] : [])).toEqual([['Owner', 1], ['Helper', 1]])
    const change = (who: TestMember, body: object) => org.call(who, `/roles/${role.id}`, 'PUT', { name: 'Helper', permissions: ['members.read'], revision: 0, ...body })
    expect(await json(await change(org.owner, {}))).toMatchObject({ permissions: ['members.read'], revision: 1 })
    expect((await session(org, helper)).held).toEqual(['members.read'])
    expect((await change(org.owner, {})).status).toBe(409)
    expect((await org.audited()).find(entry => entry.action === 'role.changed')?.detail).toContain('"before":{"name":"Helper","permissions":["groups.read","members.read"]}')
    for (const body of [{ permissions: ['board.edit'] }, { permissions: [] }, { permissions: ['no.such'] }]) expect((await change(org.owner, body)).status, JSON.stringify(body)).toBe(400)
  })

  it('gain only what the staff member could give wherever the role is held', async () => {
    const org = await organization()
    const role = await custom(org, 'Helper', 'members.read')
    await org.give((await org.member('helper')).id, role.id)
    const administrator = await org.member('administrator', 'administrator')
    const change = (permissions: Permission[], revision = 0) => org.call(administrator, `/roles/${role.id}`, 'PUT', { name: 'Helper', permissions, revision })
    // An administrator does not hold it, so cannot hand it out by widening a role.
    expect((await change(['members.read', 'members.delete'])).status).toBe(403)
    await expectStatus(change(['members.read', 'members.suspend']), 200)
  })

  it('stay as they are when a save is refused, also one made over the revision before', async () => {
    const org = await organization()
    const role = await custom(org, 'Desk', 'members.read')
    const keeper = await org.member('keeper')
    for (const id of [(await custom(org, 'Keeper', 'roles.manage', 'access.read')).id, role.id]) await org.give(keeper.id, id)
    const change = (who: TestMember, permissions: Permission[], revision: number) => org.call(who, `/roles/${role.id}`, 'PUT', { name: 'Desk', permissions, revision })
    await expectStatus(change(org.owner, ['members.read'], 0), 200)
    const before = (await org.audited()).length
    // It would give its keeper what they do not hold, and the owner what they no longer mean to.
    expect((await change(keeper, ['members.read', 'members.delete'], 1)).status).toBe(403)
    for (const who of [keeper, org.owner]) expect((await change(who, ['members.read', 'members.delete'], 0)).status).toBe(409)
    expect((await json(await org.call(org.owner, '/roles'))).items.find(({ id }: Role) => id === role.id)).toMatchObject({ permissions: ['members.read'], revision: 1 })
    expect((await session(org, keeper)).held).not.toContain('members.delete')
    expect(await org.audited()).toHaveLength(before)
  })

  it('are deleted once nobody holds them; the platform\'s are not theirs to change', async () => {
    const org = await organization()
    const role = await custom(org, 'Helper', 'members.read')
    expect(await json(await org.call(org.owner, '/roles', 'POST', { name: 'helper', permissions: ['audit.view'] }), 409)).toEqual({ error: 'name_taken' })
    const helper = await org.member('helper')
    await expectStatus(give(org, org.owner, helper.id, role.id), 204)
    expect(await json(await org.call(org.owner, `/roles/${role.id}`, 'DELETE'), 409)).toEqual({ error: 'role_in_use' })
    await expectStatus(take(org, org.owner, helper.id, role.id), 204)
    await expectStatus(org.call(org.owner, `/roles/${role.id}`, 'DELETE'), 204)
    const elsewhere = await custom(await organization(), 'Theirs', 'audit.view')
    expect((await org.call(org.owner, `/roles/${elsewhere.id}`, 'DELETE')).status).toBe(404)
    expect((await json(await org.call(org.owner, '/roles'))).items.every((entry: Role) => entry.builtIn)).toBe(true)
  })
})

describe('the audit log', () => {
  it('names who did what to whom, also once they are gone, to staff who may read it', async () => {
    const org = await organization()
    const group = await org.group('Readers')
    const leaver = await org.member('leaver')
    await expectStatus(give(org, org.owner, group, 'learner'), 204)
    await expectStatus(give(org, org.owner, leaver.id, 'auditor'), 204)
    await expectStatus(take(org, org.owner, leaver.id, 'auditor'), 204)
    await expectStatus(org.call(org.owner, `/members/${leaver.id}`, 'DELETE'), 204)
    const { items: events }: { items: OrganizationAuditEvent[] } = await json(await org.call(await org.member('auditor', 'auditor'), '/audit'))
    expect(events.slice(0, 4).map(event => [event.action, event.actorName, event.targetName])).toEqual([
      ['member.deleted', 'Olivia Owner', 'leaver'], ['access.removed', 'Olivia Owner', 'leaver'], ['access.given', 'Olivia Owner', 'leaver'], ['access.given', 'Olivia Owner', 'Readers']])
    expect(events[3]!.detail).toEqual({ role: 'learner', roleName: 'Learner', scope: org.id, scopeName: 'Acme', expiresAt: null })
    expect((await org.call(await org.member('learner', 'learner'), '/audit')).status).toBe(403)
  })
})
