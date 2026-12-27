import { Hono } from 'hono'
import { z } from 'zod'
import { accessRefusalInput, accessRequestInput, assignmentInput, groupInput, openingInput, peopleLimits, permissionsOfStaffPages, requestBodyLimits, roleFits, roleInput, type AccessRequestPage, type GroupDetail, type ItemPage, type OwnAccessRequest, type Permission, type Role } from '@testready/shared'
import { authorize, heldSomewhere } from '../../access/access'
import { organizationRoute, unchanged, unsaved } from '../../access/routes'
import { fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { idCursor, idParam, notFound, numberParam, parsed, revisionField, sortCursor, trimmedField } from '../../platform/web/request'
import { GroupRepository } from './groups'
import { AccessRequests } from './requests'
import { AccessRepository } from './roles'
import { SettingsRepository } from '../organizations/settings'

/** Groups, roles, who holds them where, and the audit log of an organization. */
export const accessRoutes = new Hono<App>()
const route = organizationRoute(accessRoutes)
const groups = (c: RequestContext) => new GroupRepository(c.get('scope'))
const access = (c: RequestContext) => new AccessRepository(c.get('scope'))
const requests = (c: RequestContext) => new AccessRequests(c.get('scope'))
const bodySize = requestBodyLimit(requestBodyLimits.management)
const group = { param: 'id' }

const bodies = {
  rename: groupInput.extend({ revision: revisionField }),
  add: z.strictObject({ member: trimmedField(peopleLimits.accountLookup) }),
}

route('GET', '/groups', 'guarded', 'organization', async c => c.json(await groups(c).page(sortCursor(c.req.query('cursor'), 2))))
route('POST', '/groups', 'groups.create', 'organization', bodySize, async c => {
  const created = await groups(c).create((await parsed(c, groupInput)).name)
  if (created === 'name_taken') return fail(c, created, 409)
  return created ? c.json(created, 201) : unchanged(c)
})
/** A group as its own page opens: the first page of its members and of the roles it gives, and its quotas, each for staff who may see them. */
route('GET', '/groups/:id', 'groups.read', group, async c => {
  const id = idParam(c, 'id')
  const found = await groups(c).group(id)
  if (!found) return notFound(c)
  const may = (permission: Permission) => found.group.can.includes(permission)
  const [members, given, quotas] = await Promise.all([
    may('groups.members.read') ? groups(c).members(id, '') : null, may('access.read') ? access(c).givenTo(id, null) : null, new SettingsRepository(c.get('scope')).groupQuotas(id),
  ])
  return c.json({ ...found, members, access: given, ...quotas && { quotas: quotas.quotas } } satisfies GroupDetail)
})
route('PATCH', '/groups/:id', 'groups.write', group, bodySize, async c => {
  const { name, revision } = await parsed(c, bodies.rename)
  const renamed = await groups(c).rename(idParam(c, 'id'), name, revision)
  if (renamed === 'name_taken') return fail(c, renamed, 409)
  return renamed ? c.json(renamed) : unsaved(c, 'groups.write', idParam(c, 'id'), { revision, current: async () => (await groups(c).group(idParam(c, 'id')))?.group ?? null })
})
route('DELETE', '/groups/:id', 'groups.write', group, async c => await groups(c).remove(idParam(c, 'id')) ? c.body(null, 204) : unchanged(c))
route('GET', '/groups/:id/members', 'groups.members.read', group, async c => c.json(await groups(c).members(idParam(c, 'id'), idCursor(c.req.query('cursor')) ?? '')))
route('GET', '/groups/:id/access', 'access.read', group, async c => c.json(await access(c).givenTo(idParam(c, 'id'), sortCursor(c.req.query('cursor'), 3))))
route('POST', '/groups/:id/members', 'groups.members.write', group, bodySize, async c => {
  const added = await groups(c).add(idParam(c, 'id'), (await parsed(c, bodies.add)).member)
  if (added === 'already_member') return fail(c, added, 409)
  return added ? c.body(null, 204) : unchanged(c)
})
route('DELETE', '/groups/:id/members/:member', 'groups.members.write', group, async c =>
  await groups(c).take(idParam(c, 'id'), idParam(c, 'member')) ? c.body(null, 204) : unchanged(c))

/** The roles everyone in the organization holds, and where. */
route('GET', '/everyone/access', 'access.read', 'organization', async c => c.json(await access(c).givenTo(c.get('scope').organization, sortCursor(c.req.query('cursor'), 3))))

/** What roles contain is for whoever gives them, sees who holds them or defines them. */
route('GET', '/roles', 'guarded', 'organization', async c => {
  const held = await heldSomewhere(c.get('scope'))
  return permissionsOfStaffPages.roles.some(permission => held.includes(permission)) ? c.json({ items: await access(c).roles(), nextCursor: null } satisfies ItemPage<Role>) : fail(c, 'not_allowed', 403)
})
route('POST', '/roles', 'roles.manage', 'organization', bodySize, async c => {
  const created = await access(c).createRole(await parsed(c, roleInput))
  if (created === 'name_taken') return fail(c, created, 409)
  return created ? c.json(created, 201) : unchanged(c)
})
route('PUT', '/roles/:id', 'roles.manage', 'organization', bodySize, async c => {
  const { revision, ...role } = await parsed(c, roleInput.extend({ revision: revisionField }))
  const id = idParam(c, 'id')
  const changed = await access(c).changeRole(id, role, revision)
  if (changed === 'name_taken') return fail(c, changed, 409)
  if (changed) return c.json(changed)
  const current = (await access(c).roles()).find(entry => entry.id === id && !entry.builtIn)
  // As the page read it, the role would gain what the staff member may not give somewhere it is held.
  return current?.revision === revision ? fail(c, 'not_allowed', 403) : unchanged(c, async () => !!current, current)
})
route('DELETE', '/roles/:id', 'roles.manage', 'organization', async c => {
  const deleted = await access(c).deleteRole(idParam(c, 'id'))
  if (deleted === 'role_in_use') return fail(c, deleted, 409)
  return deleted ? c.body(null, 204) : unchanged(c, async () => false)
})

/** The answer when nothing was given or taken: `not_found` to those who hold nothing at the place, `not_allowed` to the rest. */
async function notGiven(c: RequestContext, resource: string) {
  const decision = await authorize(c.get('scope'), 'access.assign', resource)
  return !decision.allowed && decision.status === 404 ? notFound(c) : fail(c, 'not_allowed', 403)
}

route('GET', '/access/:resource', 'guarded', 'organization', async c => {
  const resource = idParam(c, 'resource')
  const scope = c.get('scope')
  const decisions = await Promise.all([authorize(scope, 'access.read', resource), authorize(scope, 'content.audience.write', resource)])
  if (!decisions.some(decision => decision.allowed)) return notGiven(c, resource)
  const held = await access(c).at(resource, sortCursor(c.req.query('cursor'), 3))
  return held ? c.json(held) : notFound(c)
})
/** Changes who can open an item. */
route('PUT', '/access/:resource/opening', 'content.audience.write', { param: 'resource' }, bodySize, async c => {
  const resource = idParam(c, 'resource')
  const { opening, expected } = await parsed(c, openingInput)
  const changed = await access(c).open(resource, opening, expected)
  const current = await access(c).opening(resource)
  return changed && current ? c.json({ opening: current }) : unchanged(c, async () => !!current, current)
})
/** A role's id in an address: a built-in role's name, or a UUID. */
const roleParam = (c: RequestContext) => c.req.param('role')!
route('PUT', '/access/:resource/:principal/:role', 'guarded', 'organization', bodySize, async c => {
  const [resource, principal, role] = [idParam(c, 'resource'), idParam(c, 'principal'), roleParam(c)]
  const { expiresAt } = await parsed(c, assignmentInput)
  const place = await access(c).place(principal, resource, role)
  if (place && !roleFits(place.role.permissions, place.scope)) {
    const decision = await authorize(c.get('scope'), 'access.assign', resource)
    return decision.allowed ? fail(c, 'role_does_not_fit', 400) : notGiven(c, resource)
  }
  return await access(c).give(principal, resource, role, expiresAt) ? c.body(null, 204) : notGiven(c, resource)
})
route('DELETE', '/access/:resource/:principal/:role', 'guarded', 'organization', async c => {
  const resource = idParam(c, 'resource')
  const taken = await access(c).take(idParam(c, 'principal'), resource, roleParam(c))
  if (taken === 'last_owner') return fail(c, taken, 409)
  return taken ? c.body(null, 204) : notGiven(c, resource)
})
/** Every role a member holds, for staff who may see roles and for the member. */
route('GET', '/members/:id/access', 'member', 'organization', async c => c.json(await access(c).of(idParam(c, 'id'), sortCursor(c.req.query('cursor'), 3))))

/** The requests for access that wait for this person, who gives learner roles somewhere. */
route('GET', '/requests', 'guarded', 'organization', async c => {
  const held = await heldSomewhere(c.get('scope'))
  return permissionsOfStaffPages.requests.some(permission => held.includes(permission)) ? c.json(await requests(c).page(sortCursor(c.req.query('cursor'), 3)) satisfies AccessRequestPage) : fail(c, 'not_allowed', 403)
})
/** What opening an item takes for the member, and what became of their request for it. */
route('GET', '/requests/:item', 'member', 'organization', async c => {
  const own = await requests(c).own(idParam(c, 'item'))
  return own ? c.json(own satisfies OwnAccessRequest) : notFound(c)
})
route('PUT', '/requests/:item', 'member', 'organization', bodySize, async c => {
  const [item, { words }] = [idParam(c, 'item'), await parsed(c, accessRequestInput)]
  await requests(c).ask(item, words)
  const own = await requests(c).own(item)
  if (!own) return notFound(c)
  return own.place && !own.request ? fail(c, 'requests_full', 409) : c.json(own)
})
route('DELETE', '/requests/:item', 'member', 'organization', async c => {
  await requests(c).withdraw(idParam(c, 'item'))
  return c.body(null, 204)
})
route('PUT', '/requests/:item/:member/refusal', 'guarded', 'organization', bodySize, async c => {
  const [item, { reason }] = [idParam(c, 'item'), await parsed(c, accessRefusalInput)]
  return await requests(c).decline(item, idParam(c, 'member'), reason) ? c.body(null, 204) : notGiven(c, item)
})

route('GET', '/audit', 'audit.view', 'organization', async c => {
  const cursor = c.req.query('cursor')
  return c.json(await access(c).audited(cursor === undefined ? null : numberParam(cursor, 1)))
})
