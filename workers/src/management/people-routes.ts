import { Hono } from 'hono'
import { z } from 'zod'
import {
  accountPermissions, accountStatuses, collectionManagementPermissions, groupManagementPermissions, invitedAccountFields, learnerPermissions,
  missingPrerequisites, peopleLimits, requestBodyLimits,
} from '@testready/shared'
import { fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { PeopleRepository } from './people-repository'
import { hostedRoute, reauthorize, unchanged } from '../platform/authorization'
import { revokeAgentGrants } from '../platform/agent-endpoints'
import { idCursor, idParam, idsField, notFound, numberParam, parsed, parseValue, optionalTrimmedField, revisionField, trimmedField } from '../platform/request'

export const peopleRoutes = new Hono<App>()
const route = hostedRoute(peopleRoutes)
const store = (c: RequestContext) => new PeopleRepository(c)
const bodySize = requestBodyLimit(requestBodyLimits.management)

/**
 * The answer to a write that changed the record: what the write returns about it, or 204 when it returns nothing (`true`).
 * A write that changed nothing answers 401/403 if the account lost access, else 409.
 */
async function result(c: RequestContext, saved: object | boolean | null) {
  if (!saved) return unchanged(c)
  return saved === true ? c.body(null, 204) : c.json(saved)
}

/**
 * The answer to an account action that did nothing: 401 or 403 when the actor lost access, else 404, so an account the
 * actor may not control, such as an owner, or one not in the state the action needs, looks like no account.
 */
async function accountNotControlled(c: RequestContext) {
  const authorization = await reauthorize(c, c.get('operation'))
  return authorization.response ?? notFound(c)
}

/**
 * The answer to suspending, reactivating or signing out an account: 204 when done, `accountNotControlled` when the actor
 * may not control it, else 409 for a status that was already so; revoking is idempotent, as an account without sessions
 * has none left to revoke.
 */
async function accountControlResult(c: RequestContext, id: string, permission: 'accounts.status.write' | 'accounts.sessions.revoke', done: boolean) {
  if (done) return c.body(null, 204)
  if (!await store(c).canControlAccount(id, permission)) return accountNotControlled(c)
  return permission === 'accounts.sessions.revoke' ? c.body(null, 204) : fail(c, 'management_conflict', 409)
}

/** A set of distinct permissions among `allowed`, in `allowed` order. */
const permissionsField = <const T extends string>(allowed: readonly T[]) => z.array(z.enum(allowed))
  .refine(permissions => new Set(permissions).size === permissions.length)
  .transform(permissions => allowed.filter(permission => permissions.includes(permission)))
/** Manager permissions to grant: each with the prerequisites it needs. */
const grantable = <const T extends string>(allowed: readonly T[]) => permissionsField(allowed)
  .refine(permissions => !missingPrerequisites(permissions).length)

const groupName = trimmedField(peopleLimits.groupName)

const bodies = {
  group: z.strictObject({ name: groupName }),
  rename: z.strictObject({ expectedName: groupName, name: groupName }),
  enroll: z.strictObject({ account: trimmedField(peopleLimits.accountLookup) }),
  groupPermissions: z.strictObject({ permissions: permissionsField(learnerPermissions), revision: revisionField }),
  accountStatus: z.strictObject({ suspended: z.boolean() }),
  recovery: z.strictObject({ removeSignInMethods: z.boolean() }),
  invitation: z.strictObject({ ...invitedAccountFields, groupIds: idsField(peopleLimits.invitationGroups) }),
  accountRole: z.strictObject({ role: z.enum(['manager', 'learner']), revision: revisionField }),
  accountPermissions: z.strictObject({ permissions: grantable(accountPermissions), revision: revisionField }),
  groupDelegation: z.strictObject({ permissions: grantable(groupManagementPermissions), revision: revisionField }),
  collectionDelegation: z.strictObject({ permissions: grantable(collectionManagementPermissions), revision: revisionField }),
}

route('GET', '/audit', 'audit.view', async c => {
  const cursor = c.req.query('cursor')
  return c.json(await store(c).auditLog(cursor === undefined ? null : numberParam(cursor, 1)))
})
route('GET', '/accounts', 'accounts.read', async c => {
  const query = parseValue(optionalTrimmedField(peopleLimits.accountSearch), c.req.query('q') ?? '')
  const status = parseValue(z.enum(accountStatuses).nullable(), c.req.query('status') ?? null)
  return c.json(await store(c).accounts(query, idCursor(c.req.query('cursor')) ?? '', status))
})

route('POST', '/accounts', 'accounts.invite', bodySize, async c => {
  const input = await parsed(c, bodies.invitation)
  const invitation = await store(c).invite(input, c.env.APP_ORIGIN)
  if (invitation === 'email_taken') return fail(c, 'email_taken', 409)
  return invitation ? c.json(invitation, 201) : unchanged(c)
})

route('POST', '/accounts/:id/invitation', 'accounts.invite', async c => {
  const link = await store(c).renewInvitation(idParam(c, 'id'), c.env.APP_ORIGIN)
  return link ? c.json(link) : accountNotControlled(c)
})

route('DELETE', '/accounts/:id/invitation', 'accounts.invite', async c =>
  await store(c).revokeInvitation(idParam(c, 'id')) ? c.body(null, 204) : accountNotControlled(c))

route('POST', '/accounts/:id/recovery', 'accounts.recovery.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const recovery = await parsed(c, bodies.recovery)
  const link = await store(c).recover(id, recovery, c.env.APP_ORIGIN)
  if (!link) return accountNotControlled(c)
  if (recovery.removeSignInMethods) await revokeAgentGrants(c.env.OAUTH_PROVIDER, id)
  return c.json(link)
})

route('PUT', '/groups/:id', 'groups.create', bodySize, async c => {
  const id = idParam(c, 'id')
  const { name } = await parsed(c, bodies.group)
  return result(c, await store(c).createGroup(id, name))
})

route('DELETE', '/groups/:id/members/:userId', 'groups.members.write', async c =>
  result(c, await store(c).removeMember(idParam(c, 'id'), idParam(c, 'userId'))))

route('PATCH', '/groups/:id', 'groups.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { expectedName, name } = await parsed(c, bodies.rename)
  return result(c, await store(c).renameGroup(id, expectedName, name))
})

route('DELETE', '/groups/:id', 'groups.write', async c => {
  if (await store(c).deleteGroup(idParam(c, 'id'))) return c.body(null, 204)
  return (await reauthorize(c, 'groups.write')).response ?? notFound(c)
})

route('GET', '/groups/:id/members', 'groups.members.read', async c => {
  return c.json(await store(c).members(idParam(c, 'id'), idCursor(c.req.query('cursor')) ?? ''))
})

route('POST', '/groups/:id/members', 'groups.members.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { account } = await parsed(c, bodies.enroll)
  const enrolled = await store(c).enrollMember(id, account)
  if (enrolled === 'member') return fail(c, 'already_member', 409)
  return result(c, enrolled === 'added')
})

route('PUT', '/groups/:id/permissions', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const { permissions, revision } = await parsed(c, bodies.groupPermissions)
  return result(c, await store(c).setGroupPermissions(id, permissions, revision))
})

route('PUT', '/accounts/:id/status', 'accounts.status.write', bodySize, async c => {
  const id = idParam(c, 'id')
  const { suspended } = await parsed(c, bodies.accountStatus)
  const done = await store(c).accountStatus(id, suspended)
  if (done && suspended) await revokeAgentGrants(c.env.OAUTH_PROVIDER, id)
  return accountControlResult(c, id, 'accounts.status.write', done)
})

route('DELETE', '/accounts/:id/sessions', 'accounts.sessions.revoke', async c => {
  const id = idParam(c, 'id')
  const done = await store(c).revokeSessions(id)
  if (done) await revokeAgentGrants(c.env.OAUTH_PROVIDER, id)
  return accountControlResult(c, id, 'accounts.sessions.revoke', done)
})

route('PUT', '/accounts/:id/role', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const { role, revision } = await parsed(c, bodies.accountRole)
  return result(c, await store(c).accountRole(id, role, revision))
})

route('DELETE', '/accounts/:id', 'owner', async c => {
  const id = idParam(c, 'id')
  const accounts = store(c)
  if (await accounts.deleteAccount(id)) {
    await revokeAgentGrants(c.env.OAUTH_PROVIDER, id)
    return c.body(null, 204)
  }
  const authorization = await reauthorize(c, 'owner')
  if (authorization.response) return authorization.response
  return await accounts.accountExists(id) ? fail(c, 'cannot_delete_account', 409) : notFound(c)
})

route('PUT', '/accounts/:id/permissions', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const { permissions, revision } = await parsed(c, bodies.accountPermissions)
  return result(c, await store(c).setPermissions(id, permissions, revision))
})

route('PUT', '/accounts/:id/group-delegations/:groupId', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const groupId = idParam(c, 'groupId')
  const { permissions, revision } = await parsed(c, bodies.groupDelegation)
  return result(c, await store(c).setGroupDelegation(id, { groupId, permissions }, revision))
})

route('PUT', '/accounts/:id/collection-delegations/:collectionId', 'owner', bodySize, async c => {
  const id = idParam(c, 'id')
  const collectionId = idParam(c, 'collectionId')
  const { permissions, revision } = await parsed(c, bodies.collectionDelegation)
  return result(c, await store(c).setCollectionDelegation(id, { collectionId, permissions }, revision))
})
