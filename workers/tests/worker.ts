import { WorkerEntrypoint } from 'cloudflare:workers'
import site from '../src/site'
import { browserDouble } from './helpers/browser'

// The private app Worker is the default export, so the site's `APP` service binding reaches it.
export { default, ConversationRun } from '../src/app'

/**
 * The public site Worker, reached through the `SITE` binding the way browsers reach the deployed site: with the client's
 * address, which Cloudflare sets on every request it delivers.
 */
export class PublicSite extends WorkerEntrypoint<Cloudflare.Env> {
  fetch(request: Request<unknown, IncomingRequestCfProperties>) {
    const headers = new Headers(request.headers)
    headers.set('CF-Connecting-IP', '192.0.2.1')
    return site.fetch(new Request(request, { headers }) as typeof request, this.env)
  }
}

/** Browser Run, reached through the `BROWSER` binding. */
export class Browser extends WorkerEntrypoint<Cloudflare.Env> {
  quickAction(_action: 'screenshot', options: Parameters<typeof browserDouble.take>[0]) {
    return browserDouble.take(options)
  }
}
