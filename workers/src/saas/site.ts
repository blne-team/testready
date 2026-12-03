interface Bindings {
  ASSETS: Fetcher
  APP: Fetcher
  LOGIN_LIMIT: RateLimit
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if (path === '/api/v1/auth/start' && request.method === 'POST') {
      const ip = request.headers.get('CF-Connecting-IP')
      if (ip && !(await env.LOGIN_LIMIT.limit({ key: ip })).success) {
        return Response.json({ error: 'rate_limited' }, { status: 429, headers: { 'Cache-Control': 'no-store' } })
      }
    }
    if (path.startsWith('/api/v1/')) return env.APP.fetch(request)
    if (path === '/api' || path.startsWith('/api/')) return Response.json({ error: 'not_found' }, { status: 404 })
    return env.ASSETS.fetch(request)
  },
} satisfies ExportedHandler<Bindings>
