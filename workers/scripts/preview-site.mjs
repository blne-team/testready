import site from '../src/saas/site.ts'

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.origin !== env.PREVIEW_ORIGIN) return new Response('Open the preview at localhost.', { status: 404 })
    if (url.pathname === env.PREVIEW_AUTHORIZATION_PATH) return env.PREVIEW_IDENTITY.fetch(request)

    const response = await site.fetch(request, env, ctx)
    if (url.pathname !== '/api/v1/auth/start' || request.method !== 'POST' || !response.ok) return response

    // Only the browser navigation needs a reachable URL. The Worker still uses the fixture's HTTPS issuer.
    const authorization = new URL((await response.json()).url)
    const browserUrl = new URL(authorization.pathname + authorization.search, env.PREVIEW_ORIGIN)
    const headers = new Headers(response.headers)
    headers.delete('Content-Length')
    return Response.json({ url: browserUrl.href }, { status: response.status, headers })
  },
}
