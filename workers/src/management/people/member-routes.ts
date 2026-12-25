import { Hono } from 'hono'
import { z } from 'zod'
import { memberInvitationInput, membershipStatuses, peopleLimits, permissionsOfStaffPages, requestBodyLimits, type MemberDetail, type OrganizationSession } from '@testready/shared'
import { authorize, capabilities, heldSomewhere } from '../../access/access'
import { organizationRoute, unchanged } from '../../access/routes'
import { actingMember } from '../../access/sql/rule'
import { MemberAllowances } from '../../ai/text/allowance'
import { offeredCapabilitiesRead } from '../../ai/media/capabilities'
import { tutorModelRead } from '../../ai/text/learner-model'
import { revokeAgentGrants } from '../../platform/web/agent-endpoints'
import { fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { readBatch } from '../../platform/storage/reads'
import { idCursor, idParam, notFound, optionalTrimmedField, parsed, parseValue } from '../../platform/web/request'
import { languageFields, languagesOf, type LanguageRow } from '../../sign-in/links/organization-door'
import { MemberRepository } from './members'
import { AccessRepository } from './roles'
import { SettingsRepository } from '../organizations/settings'
import { AccessRequests } from './requests'

/** An organization as its members open it, and its people as staff manage them. */
export const memberRoutes = new Hono<App>()
const route = organizationRoute(memberRoutes)
const store = (c: RequestContext) => new MemberRepository(c.get('scope'))
const bodySize = requestBodyLimit(requestBodyLimits.management)

const bodies = {
  preferences: z.strictObject({ saveConversations: z.boolean() }),
  status: z.strictObject({ suspended: z.boolean() }),
  recovery: z.strictObject({ removeSignInMethods: z.boolean() }),
}

route('GET', '/session', 'member', 'organization', async c => {
  const scope = c.get('scope')
  const [row, held, somewhere, [media, tutorModel]] = await Promise.all([
    scope.db.prepare(`SELECT organization.id, organization.slug, organization.name, member.id AS memberId, member.name AS memberName, member.email, member.save_conversations AS saves, settings.upload_bytes AS uploadBytes, ${languageFields}
      FROM organizations organization JOIN organization_settings settings ON settings.organization_id = organization.id
      JOIN memberships member ON member.organization_id = organization.id AND member.id = ${actingMember} WHERE organization.id = ?1`).bind(scope.organization, scope.session)
      .first<LanguageRow & { id: string; slug: string; name: string; memberId: string; memberName: string; email: string | null; saves: number; uploadBytes: number }>(),
    capabilities(scope, [scope.organization]), heldSomewhere(scope), readBatch(scope.db, [offeredCapabilitiesRead(c.env, scope.organization), tutorModelRead(c.env, scope)]),
  ])
  if (!row) return notFound(c)
  const answers = permissionsOfStaffPages.requests.some(permission => somewhere.includes(permission))
  return c.json({
    organization: { id: row.id, slug: row.slug, name: row.name },
    member: { id: row.memberId, name: row.memberName, email: row.email, saveConversations: row.saves === 1 },
    held: held.get(scope.organization) ?? [], heldSomewhere: somewhere, accessRequests: answers ? await new AccessRequests(scope).count() : 0, languages: languagesOf(row), media, tutorModel, uploadBytes: row.uploadBytes,
  } satisfies OrganizationSession)
})

route('PUT', '/preferences', 'member', 'organization', async c => {
  await store(c).setSaveConversations((await parsed(c, bodies.preferences)).saveConversations)
  return c.body(null, 204)
})

route('GET', '/members', 'members.read', 'organization', async c => {
  const query = parseValue(optionalTrimmedField(peopleLimits.accountSearch), c.req.query('q') ?? '')
  const status = parseValue(z.enum(membershipStatuses).nullable(), c.req.query('status') ?? null)
  return c.json(await store(c).page(query, idCursor(c.req.query('cursor')) ?? '', status))
})

route('GET', '/members/:id', 'members.read', 'organization', async c => {
  const [id, scope] = [idParam(c, 'id'), c.get('scope')]
  const [detail, seesRoles] = await Promise.all([store(c).detail(id), authorize(scope, 'access.read', scope.organization)])
  if (!detail) return notFound(c)
  const [access, storage, ai] = await Promise.all([seesRoles.allowed ? new AccessRepository(scope).of(id, null) : null, new SettingsRepository(scope).storage(id), new MemberAllowances(scope).of(id)])
  return c.json({ ...detail, access, storage, ai } satisfies MemberDetail)
})

route('POST', '/members', 'members.invite', 'organization', bodySize, async c => {
  const invitation = await store(c).invite(await parsed(c, memberInvitationInput), c.env.APP_ORIGIN)
  if (invitation === 'email_taken') return fail(c, 'email_taken', 409)
  return invitation ? c.json(invitation, 201) : unchanged(c)
})

/** The answer to an action on a member that did nothing: what stands in its way, or that they are not the actor's to change. */
async function notDone(c: RequestContext, id: string, action: 'status' | 'account') {
  const decision = await c.get('decide')()
  if (!decision.allowed) return unchanged(c)
  const reason = await store(c).refusal(id, action)
  if (reason === 'not_found') return notFound(c)
  return reason === 'changed' ? fail(c, 'management_conflict', 409) : fail(c, reason, 409)
}

route('POST', '/members/:id/invitation', 'members.invite', 'organization', async c => {
  const id = idParam(c, 'id')
  const link = await store(c).renewInvitation(id, c.env.APP_ORIGIN)
  return link ? c.json(link) : notDone(c, id, 'status')
})
route('DELETE', '/members/:id/invitation', 'members.invite', 'organization', async c => {
  const id = idParam(c, 'id')
  return await store(c).withdrawInvitation(id) ? c.body(null, 204) : notDone(c, id, 'status')
})

route('PUT', '/members/:id/status', 'members.suspend', 'organization', async c => {
  const id = idParam(c, 'id')
  const { suspended } = await parsed(c, bodies.status)
  return await store(c).setSuspended(id, suspended) ? c.body(null, 204) : notDone(c, id, 'status')
})

route('DELETE', '/members/:id', 'members.delete', 'organization', async c => {
  const id = idParam(c, 'id')
  // Read first: the member takes their agents along.
  const connected = await store(c).agentsOf(id)
  if (!await store(c).remove(id)) return notDone(c, id, 'status')
  if (connected?.agents.length) await revokeAgentGrants(c.env.OAUTH_PROVIDER, connected.account, connected.agents)
  return c.body(null, 204)
})

route('POST', '/members/:id/recovery', 'members.recover', 'organization', async c => {
  const id = idParam(c, 'id')
  const { removeSignInMethods } = await parsed(c, bodies.recovery)
  const link = await store(c).recover(id, removeSignInMethods, c.env.APP_ORIGIN)
  if (!link) return notDone(c, id, 'account')
  if (removeSignInMethods) await endAgents(c, id)
  return c.json(link)
})

route('DELETE', '/members/:id/sessions', 'members.sessions.revoke', 'organization', async c => {
  const id = idParam(c, 'id')
  if (!await store(c).endSessions(id)) return notDone(c, id, 'account')
  await endAgents(c, id)
  return c.body(null, 204)
})

route('DELETE', '/members/:id/agents/:agent', 'members.sessions.revoke', 'organization', async c => {
  const [id, agent] = [idParam(c, 'id'), idParam(c, 'agent')]
  const connected = await store(c).agentsOf(id)
  if (!await store(c).endAgent(id, agent)) return notFound(c)
  if (connected) await revokeAgentGrants(c.env.OAUTH_PROVIDER, connected.account, [agent])
  return c.body(null, 204)
})

/** An agent's OAuth grant ends with its session, so no refresh token outlives it. */
async function endAgents(c: RequestContext, member: string) {
  const connected = await store(c).agentsOf(member)
  if (connected) await revokeAgentGrants(c.env.OAUTH_PROVIDER, connected.account)
}
