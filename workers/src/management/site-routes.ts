import { Hono } from 'hono'
import { hostedRoute, reauthorize, unchanged } from '../platform/authorization'
import { fail, type App } from '../platform/http'
import { editorOf } from '../platform/site-settings'
import { idParam, notFound, parsed } from '../platform/request'
import { readSiteLanguages, siteLanguagesBody, updateSiteLanguages } from '../platform/site-languages'
import { removeSignInProvider, saveSignInProvider, signInProviderBody, siteSignInBody, siteSignInSettings, updateSiteSignIn } from '../sign-in/site-sign-in'

/**
 * Site settings every visitor reads in the session response, owner-only to change: the interface languages offered and
 * the language of the site's content; the sign-in providers the site offers, and whether their sign-ins may create
 * accounts.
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

route('PUT', '/site/sign-in/providers/:id', 'owner', async c => {
  const id = idParam(c, 'id')
  const saved = await saveSignInProvider(c.env, await editorOf(c), id, await parsed(c, signInProviderBody))
  if (saved === 'taken') return fail(c, 'sign_in_provider_taken', 409)
  if (saved === 'unreachable') return fail(c, 'sign_in_provider_unreachable', 400)
  if (saved === 'conflict') return unchanged(c)
  return c.json((await siteSignInSettings(c.env)).providers.find(provider => provider.id === id))
})

route('DELETE', '/site/sign-in/providers/:id', 'owner', async c => {
  if (await removeSignInProvider(c.env.DB, await editorOf(c), idParam(c, 'id'))) return c.body(null, 204)
  return (await reauthorize(c, 'owner')).response ?? notFound(c)
})
