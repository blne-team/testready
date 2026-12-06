import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { HostedSession, TutorModel } from '@testready/shared'
import { hostedRoute, sessionAccount } from './authorization'
import type { App, RequestContext } from './http'
import { IdentityRepository, LOGIN_COOKIE, LOGIN_TTL, SESSION_COOKIE, SESSION_TTL } from './identity'
import { OidcProvider, randomToken } from './oidc'
import { readSiteLanguages } from './site-languages'

/** The model an account's AI help runs on, or null when it has none; the AI layer provides it (`ai/learner-model.ts`). */
export type TutorModelOf = (c: RequestContext, userId: string) => Promise<TutorModel | null>

/** Sign-in, sign-out and the session, which reports the account's tutor model as `tutorModelOf` resolves it. */
export function authRoutes(tutorModelOf: TutorModelOf) {
  const routes = new Hono<App>()
  const route = hostedRoute(routes)
  const cookieOptions = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/' } as const

  /** Every sign-in returns to one neutral page of the app, which then goes back to where the person started signing in. */
  const signedInPage = (c: RequestContext, result: 'success' | 'failed') =>
    c.redirect(`/#/signed-in?result=${result}`, 303)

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
    if (!state || !browser) return signedInPage(c, 'failed')

    const identities = new IdentityRepository(c.env.DB)
    const challenge = await identities.consumeLogin(state, browser)
    if (!challenge) return signedInPage(c, 'failed')
    setCookie(c, LOGIN_COOKIE, '', { ...cookieOptions, maxAge: 0 })

    const provider = new OidcProvider(c.env)
    const identity = await provider.complete(new URL(c.req.url).search, state, challenge).catch((error: unknown) => {
      // The callback query carries the authorization code, so only the error class and the request ID are logged.
      const failure = error instanceof Error ? { error: error.name, code: (error as Error & { code?: string }).code } : { error: typeof error }
      console.warn('TestReady sign-in callback failed', { requestId: c.req.header('CF-Ray'), ...failure })
      return null
    })
    if (!identity) return signedInPage(c, 'failed')
    const token = randomToken()
    if (!(await identities.signIn(identity.issuer, identity.subject, identity.email, token))) return signedInPage(c, 'failed')
    const previous = getCookie(c, SESSION_COOKIE)
    if (previous) await identities.revoke(previous)
    setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL })
    return signedInPage(c, 'success')
  })

  /** The caller's account, if signed in, and the site settings every visitor needs, such as the languages. */
  route('GET', '/session', 'public', async c => {
    const [actor, { enabled, defaultLocale, contentLocale }] = await Promise.all([sessionAccount(c), readSiteLanguages(c.env.DB)])
    // Only a browser's own session is shown; an agent's session and its access stay inside the Worker.
    const signedIn = actor && !actor.agentAccess ? (({ agentAccess: _access, ...account }) => account)(actor) : null
    return c.json({ account: signedIn && { ...signedIn, tutorModel: await tutorModelOf(c, signedIn.id) }, site: { languages: { enabled, defaultLocale, contentLocale } } } satisfies HostedSession)
  })

  route('POST', '/logout', 'public', async c => {
    const token = getCookie(c, SESSION_COOKIE)
    if (token) await new IdentityRepository(c.env.DB).revoke(token)
    setCookie(c, SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 })
    return c.body(null, 204)
  })

  return routes
}
