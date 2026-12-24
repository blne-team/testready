import { Hono } from 'hono'
import { hostedRoute, unchanged } from '../platform/authorization'
import type { App } from '../platform/http'
import { editorOf } from '../platform/site-settings'
import { parsed } from '../platform/request'
import { readSiteLanguages, siteLanguagesBody, updateSiteLanguages } from '../platform/site-languages'
import { siteSignInBody, siteSignInSettings, updateSiteSignIn } from '../sign-in/site-sign-in'

/**
 * Site settings every visitor reads in the session response, owner-only to change: the interface languages offered and
 * the language of the site's content, and whether sign-ins with a provider may create accounts.
 */
export const siteRoutes = new Hono<App>()
const route = hostedRoute(siteRoutes)

route('GET', '/site/languages', 'owner', async c => c.json(await readSiteLanguages(c.env.DB)))

route('PUT', '/site/languages', 'owner', async c => {
  const { languages, revision } = await parsed(c, siteLanguagesBody)
  const saved = await updateSiteLanguages(c.env.DB, await editorOf(c), languages, revision)
  if (!saved) return unchanged(c)
  return c.json(await readSiteLanguages(c.env.DB))
})

route('GET', '/site/sign-in', 'owner', async c => c.json(await siteSignInSettings(c.env)))

route('PUT', '/site/sign-in', 'owner', async c => {
  const { signIn, revision } = await parsed(c, siteSignInBody)
  const saved = await updateSiteSignIn(c.env.DB, await editorOf(c), signIn, revision)
  if (!saved) return unchanged(c)
  return c.json(await siteSignInSettings(c.env))
})
