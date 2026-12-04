import { HostedAiConfiguration } from '../ai/settings'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { HostedSession } from '@testready/shared'
import { hostedRoute, sessionAccount } from './authorization'
import type { App, RequestContext } from './http'
import { IdentityRepository, LOGIN_COOKIE, LOGIN_TTL, SESSION_COOKIE, SESSION_TTL } from './identity'
import { OidcProvider, randomToken } from './oidc'
import { readSiteLanguages } from './site-languages'

export const authRoutes = new Hono<App>()
const route = hostedRoute(authRoutes)
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/' } as const

const redirectToPractice = (c: RequestContext, status: 'success' | 'failed') =>
  c.redirect(`/#/my-practice?sign-in=${status}`, 303)

route('POST', '/start', 'public', async c => {
  const browser = randomToken()
  const { url, state, nonce, verifier } = await new OidcProvider(c.env).begin()
  await new IdentityRepository(c.env.DB).beginLogin(state, browser, { nonce, verifier })
  setCookie(c, LOGIN_COOKIE, browser, { ...cookieOptions, maxAge: LOGIN_TTL })
  return c.json({ url })
})

route('GET', '/callback', 'public', async c => {
  const state = c.req.query('state')
  const browser = getCookie(c, LOGIN_COOKIE)
  if (!state || !browser) return redirectToPractice(c, 'failed')

  const identities = new IdentityRepository(c.env.DB)
  const challenge = await identities.consumeLogin(state, browser)
  if (!challenge) return redirectToPractice(c, 'failed')
  setCookie(c, LOGIN_COOKIE, '', { ...cookieOptions, maxAge: 0 })

  const provider = new OidcProvider(c.env)
  const identity = await provider.complete(new URL(c.req.url).search, state, challenge).catch((error: unknown) => {
    // The callback query carries the authorization code, so only the error class and the request ID are logged.
    const failure = error instanceof Error ? { error: error.name, code: (error as Error & { code?: string }).code } : { error: typeof error }
    console.warn('TestReady sign-in callback failed', { requestId: c.req.header('CF-Ray'), ...failure })
    return null
  })
  if (!identity) return redirectToPractice(c, 'failed')
  const token = randomToken()
  if (!(await identities.signIn(identity.issuer, identity.subject, identity.email, token))) return redirectToPractice(c, 'failed')
  const previous = getCookie(c, SESSION_COOKIE)
  if (previous) await identities.revoke(previous)
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL })
  return redirectToPractice(c, 'success')
})

/** The caller's account, if signed in, and the site settings every visitor needs, such as the languages. */
route('GET', '/session', 'public', async c => {
  const [account, { enabled, defaultLocale, contentLocale }] = await Promise.all([sessionAccount(c), readSiteLanguages(c.env.DB)])
  const tutorAcceptsImages = account ? (await HostedAiConfiguration.forLearner(c.env, account.id)).acceptsImages : false
  return c.json({ account: account && { ...account, tutorAcceptsImages }, site: { languages: { enabled, defaultLocale, contentLocale } } } satisfies HostedSession)
})

route('POST', '/logout', 'public', async c => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await new IdentityRepository(c.env.DB).revoke(token)
  setCookie(c, SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 })
  return c.body(null, 204)
})
