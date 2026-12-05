import { env } from 'cloudflare:workers'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { expect } from 'vitest'
import { type IdentityClaims, identityProvider } from './identity-provider'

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
export function upload(path: string, cookie: string, type: string, body: BodyInit, method = 'POST') {
  return env.SITE.fetch(new Request(`${origin}${path}`, { method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': type }, body }))
}

/** Calls a staff route under `/api/v1/manager`. */
export function manage(cookie: string, path: string, method = 'GET', body?: unknown) {
  return call(`${api}/manager${path}`, { cookie, method, body })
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

/** Checks a response status and shows the body when it differs. */
export async function expectStatus(response: Response | Promise<Response>, status: number) {
  const resolved = await response
  expect(resolved.status, resolved.status === status ? undefined : await resolved.text()).toBe(status)
  return resolved
}

const sessionCookieName = '__Host-testready_session='

/** Runs the OIDC sign-in flow for `subject` and returns the callback redirect. */
export async function signIn(subject: string, claims?: IdentityClaims) {
  const start = await call(`${api}/auth/start`, { method: 'POST' })
  const { url } = await json(start)
  const login = start.headers.getSetCookie()[0]!.split(';')[0]!
  const callback = await identityProvider.authorize(url, subject, claims)
  const callbackPath = `${callback.pathname}${callback.search}`
  const response = await call(callbackPath, { cookie: login })
  expect(response.status).toBe(303)
  const cookie = response.headers.getSetCookie().find(value => value.startsWith(sessionCookieName))?.split(';')[0]
  return { response, cookie, callbackPath, login, succeeded: response.headers.get('Location')!.endsWith('/#/signed-in?result=success') }
}

/** Signs in `subject` and returns the session cookie. */
export async function session(subject: string, claims?: IdentityClaims) {
  const { cookie, succeeded } = await signIn(subject, claims)
  expect(succeeded).toBe(true)
  return cookie!
}

export const sessionToken = (cookie: string) => cookie.slice(sessionCookieName.length)

/** The signed-in account, as the client sees it. */
export async function account(cookie: string) {
  return (await json(await call(`${api}/auth/session`, { cookie }))).account
}
