import type { LinkedIdentity, Passkey } from './accounts.ts'
import { requestBodyLimits } from './limits.ts'
import { materialBatchBodyBytes } from './material.ts'

/**
 * How much an agent connected through the MCP server may do for its person, within what they may do themself, from least to
 * most: `learning:author` includes `learning:read`. Agents read and propose drafts; only people publish. The levels are also
 * the OAuth scopes agents request, and the person connecting the agent picks one.
 */
export const agentAccessLevels = ['learning:read', 'learning:author'] as const
export type AgentAccess = typeof agentAccessLevels[number]
/**
 * Agent access: `sessionDays` keeps an agent connected without a new sign-in, `connections` caps an account's connected
 * agents, and `accessTokenMinutes` is how long one OAuth access token lasts before the agent refreshes it.
 */
export const agentLimits = { sessionDays: 30, connections: 20, accessTokenMinutes: 60 } as const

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

/** An agent the person connected to one of their organizations, as Settings lists it. `id` names the connection, not its session. */
export interface AgentConnection {
  id: string
  organization: { id: string; name: string }
  clientName: string
  redirectHost: string
  access: AgentAccess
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
  requested: AgentAccess
  organizations: { id: string; name: string }[]
}

/** `POST /oauth/consent`: the person's answer, with the organization and the access they chose when they allow it. */
export type AgentConsentDecision = { handle: string; decision: 'deny' } | { handle: string; decision: 'allow'; organization: string; access: AgentAccess }

/** The answer to a consent decision: where to send the browser, back to the agent. */
export interface AgentConsentOutcome {
  redirectTo: string
}
