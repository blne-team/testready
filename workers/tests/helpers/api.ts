import { env } from 'cloudflare:workers'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { expect } from 'vitest'
import { newId } from '@testready/shared'
import { issueLinkStatement } from '../../src/sign-in/account-links'
import { digest, randomToken } from '../../src/platform/digest'
import { IdentityRepository } from '../../src/platform/identity'
import { type IdentityClaims, identityProvider } from './identity-provider'
import { type CeremonyFault, TestPasskey } from './passkeys'

export const origin = env.APP_ORIGIN
export const api = '/api/v1'

export interface CallOptions {
  cookie?: string
  method?: string
  /** Sent as JSON. */
  body?: unknown
  /** The `Origin` header; browsers send the site's own origin, which is the default. */
  from?: string
  headers?: Record<string, string>
}

/**
 * Sends a browser request to the public site Worker. A streamed tutor reply is read to its end and returned as the
 * JSON response it settles to: the `reply` event with 200, or the `error` event with its status.
 */
export async function call(path: string, options?: CallOptions) {
  const response = await rawCall(path, options)
  return response.headers.get('Content-Type')?.startsWith('text/event-stream') ? settledTutorReply(response) : response
}

export function rawCall(path: string, { cookie, method = 'GET', body, from = origin, headers = {} }: CallOptions = {}) {
  return env.SITE.fetch(new Request(`${origin}${path}`, {
    method,
    redirect: 'manual',
    headers: { Origin: from, ...(cookie && { Cookie: cookie }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }))
}

export async function settledTutorReply(response: Response) {
  const events = response.body!.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())
  for await (const { event, data } of events) {
    if (event === 'reply') return Response.json(JSON.parse(data))
    if (event === 'error') {
      const { status, ...error } = JSON.parse(data)
      return Response.json(error, { status })
    }
  }
  throw new Error('The tutor stream ended without a reply or an error')
}

/** Sends a non-JSON request body, such as an upload or a recording. */
export async function upload(path: string, cookie: string, type: string, body: BodyInit, method = 'POST') {
  // A stored file's bytes go with their SHA-256, as the browser sends them and R2 verifies them.
  const digest: Record<string, string> = body instanceof Uint8Array ? { 'X-Content-SHA256': Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body.slice())),
    byte => byte.toString(16).padStart(2, '0')).join('') } : {}
  return env.SITE.fetch(new Request(`${origin}${path}`, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': type, ...digest }, body }))
}

/** Calls a staff route under `/api/v1/manager`. */
export function manage(cookie: string, path: string, method = 'GET', body?: unknown) {
  return call(`${api}/manager${path}`, { cookie, method, body })
}

/** Opens the section a tutor reply's citation names, from its `source`, as the browser's citation sheet does. */
export function openCitation(cookie: string, source: unknown) {
  return call(`${api}/tools/citations`, { cookie, method: 'POST', body: source })
}

/** Reads a JSON response body after checking its status, so a failure shows the response. */
export async function json(response: Response, status = 200): Promise<any> {
  const text = await response.text()
  expect(response.status, text).toBe(status)
  return JSON.parse(text)
}

/** The status of a streamed response, such as a media file, after draining the body so no stream outlives the test. */
export async function streamStatus(response: Promise<Response>) {
  const resolved = await response
  await resolved.arrayBuffer()
  return resolved.status
}

/**
 * Checks a response status, showing the body when it differs (as text when it is text, else its size and type), and
 * drains the body.
 */
export async function expectStatus(response: Response | Promise<Response>, status: number) {
  const resolved = await response
  const type = resolved.headers.get('Content-Type')
  const shown = !type || /^(text\/|application\/json)/.test(type) ? await resolved.text() : `${(await resolved.arrayBuffer()).byteLength} bytes of ${type}`
  expect(resolved.status, shown).toBe(status)
}

const sessionCookieName = '__Host-testready_session='
const loginCookieName = '__Host-testready_login='
const providerCookieName = '__Host-testready_provider='
/** The `name=value` of the cookie whose name starts with `name` that `response` sets, when it sets one with a value. */
export const cookieOf = (response: Response, name: string) =>
  response.headers.getSetCookie().map(value => value.split(';')[0]!).find(value => value.startsWith(name) && value.length > name.length)
/** One Cookie header value of the cookies given. */
export const cookies = (...values: (string | undefined)[]) => values.filter(Boolean).join('; ') || undefined

/** The token in one-time link `url`. */
export const linkToken = (url: string) => url.slice(url.indexOf('#/join/') + '#/join/'.length)

/** Reads one-time link `token`: the response and the sign-in cookie its registration ceremony is bound to. */
export async function openLink(token: string) {
  const response = await call(`${api}/auth/link`, { method: 'POST', body: { token } })
  return { response, login: cookieOf(response, loginCookieName) }
}

/**
 * Claims link `token` with a new passkey, from a browser holding session `cookie` if given: the claim response, the
 * passkey and the new session cookie.
 */
export async function claimLink(token: string, { name = 'Test passkey', cookie, synced, ...fault }: { name?: string; cookie?: string; synced?: boolean } & CeremonyFault = {}) {
  const opened = await openLink(token)
  const { options } = await json(opened.response)
  const { passkey, credential } = await TestPasskey.register(options, { synced, ...fault })
  const response = await call(`${api}/auth/link/claim`, { method: 'POST', body: { token, name, credential }, cookie: cookies(opened.login, cookie) })
  return { response, passkey, cookie: cookieOf(response, sessionCookieName) }
}

/** Signs in with `passkey`, from a browser holding session `cookie` if given: the response and the new session cookie. */
export async function passkeySignIn(passkey: TestPasskey, fault: CeremonyFault = {}, cookie?: string) {
  const start = await call(`${api}/auth/passkey/options`, { method: 'POST' })
  const options = await json(start)
  const credential = await passkey.assert(options, fault)
  const response = await call(`${api}/auth/passkey`, { method: 'POST', body: { credential }, cookie: cookies(cookieOf(start, loginCookieName), cookie) })
  return { response, cookie: cookieOf(response, sessionCookieName) }
}

/**
 * Adds a passkey named `name` in Settings from the browser of session `cookie`: the add response (or the options response
 * when the account may not add one) and the new passkey.
 */
export async function addPasskey(cookie: string, name = 'Laptop') {
  const start = await call(`${api}/account/passkeys/options`, { method: 'POST', cookie })
  const login = cookieOf(start, loginCookieName)
  if (!login) return { response: start }
  const { passkey, credential } = await TestPasskey.register(await start.json())
  const response = await call(`${api}/account/passkeys`, { method: 'POST', cookie: cookies(cookie, login), body: { name, credential } })
  return { response, passkey }
}

/**
 * An invited account named `name` with an unclaimed invitation link, created in D1 as a deployment operator creates an
 * owner: its id and the link's token.
 */
export async function invitedAccount(name: string, role: 'learner' | 'manager' | 'owner' = 'learner') {
  const id = newId()
  const token = randomToken()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').bind(id, name, role),
    issueLinkStatement(env.DB, await digest(token), 'u', 'users u', 'u.id = ?', [id]),
  ])
  return { id, token }
}

/**
 * Signs `subject` in at the test deployment's provider for `purpose`, from a browser holding session `cookie` if given:
 * starts the sign-in, approves it at the provider and follows the callback. The callback response, the result it reports
 * to the SPA, the page it returns to, and the session cookie it set, if any.
 */
export async function providerSignIn(subject: string, { purpose = 'sign_in', token, cookie, claims, returnTo = '/my-practice' }: {
  purpose?: 'sign_in' | 'claim' | 'link'; token?: string; cookie?: string; claims?: IdentityClaims; returnTo?: string
} = {}) {
  const start = await call(`${api}/auth/provider/start`, { method: 'POST', cookie, body: { provider: identityProvider.id, purpose, ...token && { token }, returnTo } })
  const { url } = await json(start)
  const callback = await identityProvider.authorize(url, subject, claims)
  const response = await call(`${callback.pathname}${callback.search}`, { cookie: cookies(cookieOf(start, providerCookieName), cookie) })
  expect(response.status).toBe(303)
  const location = new URL(response.headers.get('Location')!, origin)
  const outcome = new URLSearchParams(location.hash.slice(location.hash.indexOf('?')))
  return { response, callbackPath: `${callback.pathname}${callback.search}`, result: outcome.get('result'), to: outcome.get('to'), cookie: cookieOf(response, sessionCookieName) }
}

/** The passkey of each person a test signed in, by subject, so signing in again reaches the same account. */
const people = new Map<string, TestPasskey>()
/** The account of each person a test signed in without a ceremony, by subject, so signing in again reaches it. */
const accounts = new Map<string, string>()
export const forgetPeople = () => {
  people.clear()
  accounts.clear()
}

/**
 * Signs in `subject` and returns the session cookie: the first time, by inviting a new account named `subject` and
 * claiming the invitation with a passkey; after that, with that passkey.
 */
export async function session(subject: string) {
  const known = people.get(subject)
  if (known) {
    const { response, cookie } = await passkeySignIn(known)
    await expectStatus(response, 204)
    return cookie!
  }
  const { token } = await invitedAccount(subject)
  const { response, passkey, cookie } = await claimLink(token)
  await expectStatus(response, 204)
  people.set(subject, passkey)
  return cookie!
}

/**
 * Signs `subject` in without a sign-in ceremony, for tests that are not about signing in: an active account named
 * `subject` the first time, and a new browser session started by the platform's own session statement, as a sign-in batch
 * starts one. The account's id and session cookie. Tests of signing in use `session`, which runs the real ceremonies.
 */
export async function directSession(subject: string) {
  const known = accounts.get(subject)
  const id = known ?? newId()
  const token = randomToken()
  await env.DB.batch([
    ...known ? [] : [env.DB.prepare(`INSERT INTO users (id, name, status) VALUES (?, ?, 'active')`).bind(id, subject)],
    await new IdentityRepository(env.DB).sessionStatement(token, '?', [id]),
  ])
  accounts.set(subject, id)
  return { id, cookie: `${sessionCookieName}${token}` }
}

export const sessionToken = (cookie: string) => cookie.slice(sessionCookieName.length)

/** The signed-in account, as the client sees it. */
export async function account(cookie: string) {
  return (await json(await call(`${api}/auth/session`, { cookie }))).account
}

/** A request body's size in UTF-8 bytes, as the Worker's body limit counts it. */
export const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
