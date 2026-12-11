import { AGENT_SESSION_HEADER, agentEndpoints } from './platform/agent-endpoints'

interface Bindings {
  APP: Fetcher
  LOGIN_LIMIT: RateLimit
}

/**
 * The unauthenticated sign-in requests, each limited per address under its own key of the sign-in limit: a person's
 * passkey sign-in, reading and claiming a one-time link, starting a sign-in with an external provider, an agent
 * registering itself, and an agent exchanging or refreshing its tokens.
 */
const signInRequests: Record<string, string> = {
  '/api/v1/auth/passkey/options': 'sign-in-challenge',
  '/api/v1/auth/passkey': 'sign-in',
  '/api/v1/auth/link': 'account-link',
  '/api/v1/auth/link/claim': 'account-link-claim',
  '/api/v1/auth/provider/start': 'provider-sign-in',
  [agentEndpoints.register]: 'agent-registration',
  [agentEndpoints.token]: 'agent-token',
}

/**
 * The site runs before its static assets only for the paths `run_worker_first` names in wrangler.toml: the API, and the
 * well-known paths where agents discover the OAuth authorization server and the MCP resource. Assets carry their own
 * headers (`frontend/public/_headers`).
 */
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    const limited = request.method === 'POST' ? signInRequests[path] : undefined
    if (limited) {
      // Cloudflare sets the client's address on every request it delivers; without one, there is no address to limit.
      const ip = request.headers.get('CF-Connecting-IP')
      if (!ip) return Response.json({ error: 'invalid_request' }, { status: 400, headers: { 'Cache-Control': 'no-store' } })
      if (!(await env.LOGIN_LIMIT.limit({ key: `${limited}:${ip}` })).success) {
        return Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Cache-Control': 'no-store' } })
      }
    }
    // Only the application Worker's own MCP requests may carry an agent's session; never one from outside.
    const headers = new Headers(request.headers)
    headers.delete(AGENT_SESSION_HEADER)
    const forwarded = new Request(request, { headers })
    const response = path.startsWith('/api/v1/') || agentEndpoints.discovery.some(prefix => path.startsWith(prefix)) ? await env.APP.fetch(forwarded)
      : Response.json({ error: 'not_found' }, { status: 404 })
    const secured = new Response(response.body, response)
    secured.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    return secured
  },
} satisfies ExportedHandler<Bindings>
