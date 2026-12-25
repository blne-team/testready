import { getPath } from 'hono/utils/url'
import { dayMs, secondMs, type HostedErrorCode } from '@testready/shared'
import { AGENT_SESSION_HEADER, agentEndpoints } from './platform/web/agent-endpoints'
import { apiBase, signInLimits } from './platform/web/auth-endpoints'

interface Bindings {
  APP: Fetcher
  LOGIN_LIMIT: RateLimit
}

/**
 * HSTS for everything the site serves: a year, with subdomains. Static assets declare the same header in
 * `frontend/public/_headers`, which the security tests keep equal to this.
 */
const strictTransportSecurity = `max-age=${365 * dayMs / secondMs}; includeSubDomains`

/** An error the site answers itself, in the application Worker's shape. */
const failure = (error: HostedErrorCode, status: number) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })

/**
 * The site runs before its static assets only for the paths `run_worker_first` names in wrangler.toml: the API, and the
 * well-known paths where agents discover the OAuth authorization server and the MCP resource. Assets carry their own
 * headers (`frontend/public/_headers`).
 */
export default {
  async fetch(request, env) {
    // As the application Worker reads it to find the route, so a path written another way is the same path here.
    const path = getPath(request)
    const limited = request.method === 'POST' && Object.hasOwn(signInLimits, path) ? signInLimits[path] : undefined
    if (limited) {
      // Cloudflare sets the client's address on every request it delivers; without one, there is no address to limit.
      const ip = request.headers.get('CF-Connecting-IP')
      if (!ip) return failure('invalid_request', 400)
      if (!(await env.LOGIN_LIMIT.limit({ key: `${limited}:${ip}` })).success) return failure('rate_limited', 429)
    }
    // Only the application Worker's own MCP requests may carry an agent's session; never one from outside.
    const headers = new Headers(request.headers)
    headers.delete(AGENT_SESSION_HEADER)
    const forwarded = new Request(request, { headers })
    const response = path.startsWith(`${apiBase}/`) || Object.values(agentEndpoints.discovery).some(prefix => path.startsWith(prefix)) ? await env.APP.fetch(forwarded)
      : failure('not_found', 404)
    const secured = new Response(response.body, response)
    secured.headers.set('Strict-Transport-Security', strictTransportSecurity)
    return secured
  },
} satisfies ExportedHandler<Bindings>
