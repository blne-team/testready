import { Hono } from 'hono'
import { hostedRoute, reauthorize } from '../platform/authorization'
import type { App } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { parsed } from '../platform/request'
import { readSiteLanguages, siteLanguagesBody, updateSiteLanguages } from '../platform/site-languages'

/**
 * Site language settings: the interface languages offered to visitors and the language of the site's content. Owner-only;
 * every visitor reads them in the session response.
 */
export const siteRoutes = new Hono<App>()
const route = hostedRoute(siteRoutes)

route('GET', '/site/languages', 'owner', async c => c.json(await readSiteLanguages(c.env.DB)))

route('PUT', '/site/languages', 'owner', async c => {
  const { languages, revision } = await parsed(c, siteLanguagesBody)
  const saved = await updateSiteLanguages(c.env.DB, languages, revision, c.get('actor').id, await sessionDigest(c))
  if (!saved) return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await readSiteLanguages(c.env.DB))
})
