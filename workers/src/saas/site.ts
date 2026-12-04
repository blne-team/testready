interface Bindings {
  ASSETS: Fetcher
  APP: Fetcher
  LOGIN_LIMIT: RateLimit
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if (path === '/api/v1/auth/start' && request.method === 'POST') {
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
      if (!(await env.LOGIN_LIMIT.limit({ key: ip })).success) {
        return Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Cache-Control': 'no-store' } })
      }
    }
    const response = path.startsWith('/api/v1/') ? await env.APP.fetch(request)
      : path === '/api' || path.startsWith('/api/') ? Response.json({ error: 'not_found' }, { status: 404 })
      : await env.ASSETS.fetch(request)
    const secured = new Response(response.body, response)
    secured.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    return secured
  },
} satisfies ExportedHandler<Bindings>
