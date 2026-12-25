import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'

/**
 * The header that carries an agent's session on the requests the MCP server makes to the application Worker on its
 * behalf. The public site removes it from every incoming request, so only those in-process requests can carry it.
 */
export const AGENT_SESSION_HEADER = 'X-TestReady-Agent-Session'

/**
 * Where agents connect: the MCP endpoint, the OAuth endpoints the library serves or advertises, and the well-known
 * discovery paths at the origin's root (the protected resource's metadata path ends with the resource's path).
 */
export const agentEndpoints = {
  mcp: '/api/v1/mcp',
  authorize: '/api/v1/oauth/authorize',
  token: '/api/v1/oauth/token',
  register: '/api/v1/oauth/register',
  discovery: { authorizationServer: '/.well-known/oauth-authorization-server', protectedResource: '/.well-known/oauth-protected-resource' },
} as const

/**
 * Revokes the OAuth grants the library holds for account `userId`'s agents, with every token issued under them: those of
 * `agents` when given, else all of them. Whatever ends an agent's session (disconnecting it, ending the account's
 * sessions, deleting the member or the account, recovery that removes its sign-in methods) calls it after the session's
 * end is written, so no refresh token outlives the session it was issued for.
 */
export async function revokeAgentGrants(oauth: OAuthHelpers, userId: string, agents?: readonly string[]) {
  let cursor: string | undefined
  do {
    const page = await oauth.listUserGrants(userId, { cursor })
    await Promise.all(page.items.filter(grant => !agents || agents.includes(String(grant.metadata?.agentId)))
      .map(grant => oauth.revokeGrant(grant.id, userId)))
    cursor = page.cursor
  } while (cursor)
}
