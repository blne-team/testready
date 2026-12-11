import { Hono } from 'hono'
import { hostedRoute, reauthorize } from '../platform/authorization'
import type { App } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { idParam, notFound, parsed } from '../platform/request'
import { readSiteLanguages, siteLanguagesBody, updateSiteLanguages } from '../platform/site-languages'
import { removeSignInProvider, saveSignInProvider, signInProviderBody, siteSignInBody, siteSignInSettings, updateSiteSignIn } from '../platform/site-sign-in'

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
  const saved = await updateSiteLanguages(c.env.DB, languages, revision, c.get('actor').id, await sessionDigest(c))
  if (!saved) return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await readSiteLanguages(c.env.DB))
})

route('GET', '/site/sign-in', 'owner', async c => c.json(await siteSignInSettings(c.env)))

route('PUT', '/site/sign-in', 'owner', async c => {
  const { signIn, revision } = await parsed(c, siteSignInBody)
  const saved = await updateSiteSignIn(c.env.DB, signIn, revision, c.get('actor').id, await sessionDigest(c))
  if (!saved) return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await siteSignInSettings(c.env))
})

route('PUT', '/site/sign-in/providers/:id', 'owner', async c => {
  const id = idParam(c, 'id')
  const saved = await saveSignInProvider(c.env, id, await parsed(c, signInProviderBody), c.get('actor').id, await sessionDigest(c))
  if (saved === 'taken') return c.json({ error: 'sign_in_provider_taken' }, 409)
  if (saved === 'unreachable') return c.json({ error: 'sign_in_provider_unreachable' }, 400)
  if (saved === 'conflict') return (await reauthorize(c, 'owner')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json((await siteSignInSettings(c.env)).providers.find(provider => provider.id === id))
})

route('DELETE', '/site/sign-in/providers/:id', 'owner', async c => {
  if (await removeSignInProvider(c.env.DB, idParam(c, 'id'), c.get('actor').id, await sessionDigest(c))) return c.body(null, 204)
  return (await reauthorize(c, 'owner')).response ?? notFound(c)
})
