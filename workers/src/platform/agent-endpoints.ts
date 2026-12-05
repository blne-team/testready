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
  discovery: ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource'],
} as const
