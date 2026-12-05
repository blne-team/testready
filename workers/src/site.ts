import { AGENT_SESSION_HEADER, agentEndpoints } from './platform/agent-endpoints'

interface Bindings {
  ASSETS: Fetcher
  APP: Fetcher
  LOGIN_LIMIT: RateLimit
}

/**
 * The unauthenticated requests that start a sign-in, each limited per address under its own key of the sign-in limit:
 * a person's sign-in, an agent registering itself, and an agent exchanging or refreshing its tokens.
 */
const signInRequests: Record<string, string> = {
  '/api/v1/auth/start': 'sign-in',
  [agentEndpoints.register]: 'agent-registration',
  [agentEndpoints.token]: 'agent-token',
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    const limited = request.method === 'POST' ? signInRequests[path] : undefined
    if (limited) {
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
      if (!(await env.LOGIN_LIMIT.limit({ key: `${limited}:${ip}` })).success) {
        return Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Cache-Control': 'no-store' } })
      }
    }
    // Only the application Worker's own MCP requests may carry an agent's session; never one from outside.
    const headers = new Headers(request.headers)
    headers.delete(AGENT_SESSION_HEADER)
    const forwarded = new Request(request, { headers })
    // Agents discover the OAuth authorization server and the MCP resource at the origin's well-known paths.
    const response = path.startsWith('/api/v1/') || agentEndpoints.discovery.some(prefix => path.startsWith(prefix)) ? await env.APP.fetch(forwarded)
      : path === '/api' || path.startsWith('/api/') ? Response.json({ error: 'not_found' }, { status: 404 })
      : await env.ASSETS.fetch(request)
    const secured = new Response(response.body, response)
    secured.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    return secured
  },
} satisfies ExportedHandler<Bindings>
