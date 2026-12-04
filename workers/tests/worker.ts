import { WorkerEntrypoint } from 'cloudflare:workers'
import site from '../src/site'

// The private app Worker is the default export, so the site's `APP` service binding reaches it.
export { default } from '../src/app'
export { WorkersAiDouble } from './helpers/workers-ai'

/** The public site Worker, reached through the `SITE` binding the way browsers reach the deployed site. */
export class PublicSite extends WorkerEntrypoint<Cloudflare.Env> {
  fetch(request: Request<unknown, IncomingRequestCfProperties>) {
    return site.fetch(request, this.env)
  }
}

/** Static assets the site serves outside `/api`. */
export class StaticAssets extends WorkerEntrypoint<Cloudflare.Env> {
  fetch() {
    return new Response('<!doctype html><title>TestReady</title>', { headers: { 'Content-Type': 'text/html' } })
  }
}
