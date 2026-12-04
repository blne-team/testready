import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { hostedRoute, sessionAccount } from './authorization'
import type { App, RequestContext } from './http'
import { IdentityRepository, LOGIN_COOKIE, LOGIN_TTL, SESSION_COOKIE, SESSION_TTL } from './identity'
import { OidcProvider, randomToken } from './oidc'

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
  const identity = await provider.complete(new URL(c.req.url).search, state, challenge).catch(() => null)
  if (!identity) return redirectToPractice(c, 'failed')
  const token = randomToken()
  if (!(await identities.signIn(identity.issuer, identity.subject, identity.email, token))) return redirectToPractice(c, 'failed')
  const previous = getCookie(c, SESSION_COOKIE)
  if (previous) await identities.revoke(previous)
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL })
  return redirectToPractice(c, 'success')
})

route('GET', '/session', 'public', async c => c.json({ account: await sessionAccount(c) }))

route('POST', '/logout', 'public', async c => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await new IdentityRepository(c.env.DB).revoke(token)
  setCookie(c, SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 })
  return c.body(null, 204)
})
