import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { integer, payload, type App } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { parseSiteLanguages, readSiteLanguages, updateSiteLanguages } from '../platform/site-languages'

/**
 * Site language settings: the interface languages offered to visitors and the language of the site's content. Owner-only;
 * every visitor reads them in the session response.
 */
export const siteRoutes = new Hono<App>()
const route = hostedRoute(siteRoutes)

route('GET', '/site/languages', 'owner', async c => c.json(await readSiteLanguages(c.env.DB)))

route('PUT', '/site/languages', 'owner', async c => {
  const { revision, ...body } = await payload(c)
  const languages = parseSiteLanguages(body)
  const saved = await updateSiteLanguages(c.env.DB, languages, integer(revision, 0), c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  if (!saved) return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await readSiteLanguages(c.env.DB))
})
