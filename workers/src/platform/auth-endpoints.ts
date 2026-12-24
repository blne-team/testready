import { agentEndpoints } from './agent-endpoints'

/** The base path of the application Worker's API: the public site forwards it, and `app.ts` mounts every route under it. */
export const apiBase = '/api/v1'

type ApiEndpoint = `${typeof apiBase}/${string}`

/**
 * Where people sign in: the session, passkey sign-in, one-time links, sign-in with an external provider (its start, and
 * the callback every provider's client registers as its redirect URI) and sign-out. The routes register these paths and
 * the public site limits the unauthenticated ones (`signInLimits`).
 */
export const authEndpoints = {
  session: '/api/v1/auth/session',
  logout: '/api/v1/auth/logout',
  organizations: '/api/v1/auth/organizations',
  passkeyOptions: '/api/v1/auth/passkey/options',
  passkey: '/api/v1/auth/passkey',
  link: '/api/v1/auth/link',
  linkClaim: '/api/v1/auth/link/claim',
  providerStart: '/api/v1/auth/provider/start',
  providerCallback: '/api/v1/auth/provider/callback',
} as const satisfies Record<string, ApiEndpoint>

/** The path a route registers for `endpoint` under the API's base path. */
export const apiRoute = (endpoint: ApiEndpoint) => endpoint.slice(apiBase.length)

/**
 * The unauthenticated sign-in requests the public site limits per address, each under its own key of the sign-in limit:
 * a person's passkey sign-in, reading and claiming a one-time link, starting a sign-in with an external provider, an agent
 * registering itself, and an agent exchanging or refreshing its tokens. All are POST requests.
 */
export const signInLimits: Readonly<Record<string, string>> = {
  [authEndpoints.passkeyOptions]: 'sign-in-challenge',
  [authEndpoints.passkey]: 'sign-in',
  [authEndpoints.link]: 'account-link',
  [authEndpoints.linkClaim]: 'account-link-claim',
  [authEndpoints.providerStart]: 'provider-sign-in',
  [agentEndpoints.register]: 'agent-registration',
  [agentEndpoints.token]: 'agent-token',
}
