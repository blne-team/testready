import { z } from 'zod'
import type { LinkedIdentity, Passkey } from './accounts.ts'
import type { ItemPage } from '../content/authored.ts'
import { requestBodyLimits } from '../base/limits.ts'
import { materialBatchBodyBytes } from '../content/material.ts'
import type { Permission } from './permissions.ts'
import type { NamedResource } from './roles.ts'

/**
 * The one OAuth scope an agent asks for. What it may do is not in its token: the person gives it roles as they connect it
 * and may change them at any time (`AgentRole`), and the access rule reads them on every request.
 */
export const agentScope = 'organization'
/**
 * Agent access: `sessionDays` keeps an agent connected without a new sign-in, `connections` caps an account's connected
 * agents, `roles` how many roles one is given, and `accessTokenMinutes` is how long one OAuth access token lasts before the agent refreshes it.
 */
export const agentLimits = { sessionDays: 30, connections: 20, roles: 20, accessTokenMinutes: 60 } as const

/** The base64 characters that carry `bytes` bytes, padded. */
const base64Chars = (bytes: number) => Math.ceil(bytes / 3) * 4

const agentImageBytes = 1_000_000
const agentAnimationBytes = 400_000
/**
 * What one MCP request carries. MCP has no binary transport, so a file an author has goes inline in a tool's arguments, an
 * image as base64 (at most `imageBytes` decoded) and an animation as its JSON (at most `animationBytes` serialized); a
 * larger one is refused as `agent_file_too_large` with `maxBytes`. Each bound keeps the request's CPU well inside the 10 ms
 * the Workers Free plan gives a request (`workers/tests/cpu-budget.test.ts`): reading the request, checking it, decoding
 * an image and hashing it take about 3 ms per MB, while parsing, checking and serializing an animation's object tree take
 * about 7 ms per MB. The lecture editor streams larger files, up to the size the site stores. `requestBytes` is the
 * largest MCP request (larger is refused as `agent_request_too_large` with `maxBytes`): the largest body a tool sends, a
 * save of a lesson's pages, a batch of a material's sections or a file inline, with room for the JSON-RPC envelope.
 */
export const agentRequestLimits = {
  imageBytes: agentImageBytes,
  animationBytes: agentAnimationBytes,
  requestBytes: Math.max(requestBodyLimits.lesson, materialBatchBodyBytes, base64Chars(agentImageBytes), agentAnimationBytes) + requestBodyLimits.default,
} as const

/**
 * What stays with people, whatever roles their agent holds (design/platform/agents.md): answering, which is the learner's own
 * work, links that let someone in, and what cannot be undone. So does saying what agents may do (`OrganizationSettings`).
 */
export const peoplesAlone: readonly Permission[] = ['practice.submit', 'members.invite', 'members.recover', 'members.delete', 'organization.close']

/** The role that covers a member's own space, their private learnings and materials, which they may give an agent there. */
export const personalRole = 'personal'
/**
 * A role an agent holds, where, and until when (null for no end). It holds the roles people hold, and reaches nothing its
 * person does not: when they lose a permission, so does their agent.
 */
export interface AgentRole { scope: NamedResource; roleId: string; roleName: string; expiresAt: number | null }
/** The roles a person gives an agent, by the ids of role and place, or null to let it do everything they may do themself. */
export const agentRolesInput = z.array(z.strictObject({ scope: z.uuid(), role: z.string().min(1).max(64), expiresAt: z.number().int().positive().nullable() })).min(1).max(agentLimits.roles)
  .refine(roles => new Set(roles.map(({ scope, role }) => `${scope} ${role}`)).size === roles.length).nullable()
export type AgentRolesInput = z.infer<typeof agentRolesInput>

/** `GET /account/agent-places/:organization`: where the person may let an agent work, a page at a time, their own space among them on the first. */
export type AgentPlaces = ItemPage<NamedResource>

/** An agent the person connected to one of their organizations, as Settings lists it. `id` names the connection, not its session. */
export interface AgentConnection {
  id: string
  organization: { id: string; name: string }
  clientName: string
  redirectHost: string
  /** The roles it was given, or null when it may do everything the person may. */
  roles: AgentRole[] | null
  createdAt: number
}

/**
 * `GET /account/sign-in-methods`: how the signed-in account is reached, as Settings shows it in one read: its passkeys, the
 * identities it linked at sign-in providers, and the agents it connected.
 */
export interface AccountSignInMethods {
  passkeys: Passkey[]
  identities: LinkedIdentity[]
  agents: AgentConnection[]
}

/**
 * `GET /oauth/consent?<the agent's authorization request>`: what the person is asked to allow. `client.name` is the name
 * the agent registered itself with, unverified; access goes to `client.redirectHost`, and `client.loopback` marks an app on
 * the person's own computer. An agent works in one organization, one of `organizations`, where the person is an active
 * member. `handle` answers the request once, from this browser.
 */
export interface AgentConsentRequest {
  handle: string
  client: { name: string; redirectHost: string; loopback: boolean }
  organizations: { id: string; name: string }[]
}

/** `POST /oauth/consent`: the person's answer, with the organization and the roles they give the agent there when they allow it. */
export type AgentConsentDecision = { handle: string; decision: 'deny' } | { handle: string; decision: 'allow'; organization: string; roles: AgentRolesInput }

/** The answer to a consent decision: where to send the browser, back to the agent. */
export interface AgentConsentOutcome {
  redirectTo: string
}
