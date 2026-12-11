import site from '../src/site.ts'

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).origin !== env.PREVIEW_ORIGIN) return new Response('Open the preview at localhost.', { status: 404 })
    return site.fetch(request, env, ctx)
  },
}
