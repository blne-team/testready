import { EventSourceParserStream } from 'eventsource-parser/stream'
import { createSHA256 } from 'hash-wasm'
import type { AuthenticationResponseJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import {
  kibibyte, type AccountSession, type HostedErrorCode, type Problem, type ProviderSignInStart, type PublicOrganization, type QuotaUse, type TutorStreamError,
  type TutorStreamEvent,
} from '@testready/shared'
const apiPrefix = '/api/v1'
export const apiUrl = (path: string) => `${apiPrefix}${path}`

/** A request path with its query: values that are empty, null or undefined are left out, as is a query with none left. */
export function withQuery(path: string, query: Record<string, string | number | null | undefined>) {
  const entries = Object.entries(query).filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== null && entry[1] !== '')
  return entries.length ? `${path}?${new URLSearchParams(entries.map(([key, value]) => [key, String(value)]))}` : path
}


/**
 * What an error body carries besides its code: the record as it is now on a conflict (`current`), what keeps a draft from
 * going live (`problems`); a quota's limit and use;
 * the largest body or file a route takes (`maxBytes`); and what a lesson save named that the lecture lacks or repeats.
 */
export interface HostedErrorDetails extends Partial<QuotaUse> {
  current?: unknown
  problems?: Problem[]
  maxBytes?: number
  media?: string[]
  ids?: string[]
  pages?: string[]
}

/** A failed request: its HTTP status, the Worker's error code when it sent one, and the details its body carried. */
export class HostedRequestError extends Error {
  constructor(readonly status: number, private readonly body: { error?: HostedErrorCode } & HostedErrorDetails = {}) {
    super(`Request failed (${status})`)
  }

  get code() { return this.body.error }
  /** The details of the error's body, such as the limit it names. */
  get details(): HostedErrorDetails { return this.body }
}

/**
 * The most request body a browser carries on past the page's end (fetch's `keepalive` quota, 64 KiB). A save sent as the
 * page goes away (`keepalive`) within it outlives the page; a larger one is sent as it is, which a closing tab may cancel.
 */
const keepaliveBodyBytes = 64 * kibibyte

/** The saves sent as a page was left, until they are answered. */
const leaving = new Set<Promise<unknown>>()

/**
 * `keepalive`: the request is sent as the page goes away, such as a learner's place in a lecture or their board saved as
 * they leave; it is only for that save, as every request sent with it shares the one quota. `headers` go with a binary
 * payload, such as the digest of an uploaded file. A read waits for the saves of the page just left, so the next page shows
 * what they changed.
 */
export async function hostedRequest<T>(path: string, signal: AbortSignal, method = 'GET', payload?: unknown, options: RequestOptions = {}): Promise<T> {
  if (method === 'GET') await Promise.allSettled(leaving)
  const request = send<T>(path, signal, method, payload, options)
  if (options.keepalive) {
    leaving.add(request)
    const answered = () => leaving.delete(request)
    request.then(answered, answered)
  }
  return request
}

interface RequestOptions { keepalive?: boolean; headers?: Record<string, string> }
async function send<T>(path: string, signal: AbortSignal, method: string, payload: unknown, { keepalive = false, headers = {} }: RequestOptions): Promise<T> {
  signal.throwIfAborted()
  const json = payload === undefined || payload instanceof FormData || payload instanceof Blob ? undefined : JSON.stringify(payload)
  const response = await fetch(apiUrl(path), {
    signal, method, credentials: 'same-origin', cache: 'no-store',
    ...(payload instanceof FormData ? { body: payload } : payload instanceof Blob ? { headers: { 'Content-Type': payload.type, ...headers }, body: payload } : json === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: json,
      keepalive: keepalive && new Blob([json]).size <= keepaliveBodyBytes,
    }),
  })
  if (response.status === 204) return undefined as T
  if (!response.ok) throw await requestError(response)
  return response.json()
}

/**
 * Uploads `file` as a stored file with `PUT` to `path`: its bytes with their media type and their SHA-256 in hex, which R2
 * checks as it stores them, so a retry of the same bytes is recognised without the Worker hashing them.
 */
export async function putStoredFile<T>(path: string, file: Blob, signal: AbortSignal): Promise<T> {
  return hostedRequest<T>(path, signal, 'PUT', file, { headers: { 'X-Content-SHA256': await fileDigest(file) } })
}

/** The SHA-256 of `file`'s bytes in hex, as a stored file's upload declares it, read as a stream so it is never held whole. */
async function fileDigest(file: Blob) {
  const hash = await createSHA256()
  const reader = file.stream().getReader()
  for (let next = await reader.read(); !next.done; next = await reader.read()) hash.update(next.value)
  return hash.digest('hex')
}

/**
 * Reads a stored file the app serves at `url` (made by `apiUrl`: a lesson's file, a material's original), cached as the
 * Worker says; a refusal throws as any request's does.
 */
export async function storedFile(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal, credentials: 'same-origin' })
  if (!response.ok) throw await requestError(response)
  return response
}

/** Posts JSON and returns a binary response body, such as synthesized audio. */
export async function hostedBinary(path: string, signal: AbortSignal, payload: unknown): Promise<Blob> {
  const response = await fetch(apiUrl(path), {
    signal, method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
  if (!response.ok) throw await requestError(response)
  return response.blob()
}

async function requestError(response: Response) {
  const body: { error?: HostedErrorCode } & HostedErrorDetails | undefined =
    response.headers.get('content-type')?.includes('application/json') ? await response.json() : undefined
  return new HostedRequestError(response.status, body)
}

/** Posts JSON and follows what the server sends as it works, until it ends: `on` hears each event, and an error rejects. An answer that was there already comes as one event. */
export async function followEvents<Event>(path: string, signal: AbortSignal, payload: unknown, on: (event: Event) => void) {
  const response = await fetch(apiUrl(path), {
    signal, method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(payload),
  })
  if (!response.ok) throw await requestError(response)
  if (!response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) return on(await response.json() as Event)
  const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader()
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      const data = JSON.parse(next.value.data)
      if (next.value.event === 'error') throw new HostedRequestError(data.status, data)
      on(data as Event)
    }
  } finally {
    reader.releaseLock()
  }
}

export type TutorStreamUpdate = TutorStreamEvent | { runId: string }

/**
 * Posts a tutor request and follows the reply as it streams. Requests that fail before the model answers come back as
 * ordinary JSON errors; once streaming, the final `reply` event resolves and an `error` event rejects.
 */
export async function hostedStream<T>(path: string, signal: AbortSignal, payload: unknown, onText: (event: TutorStreamUpdate) => void): Promise<T> {
  const response = await fetch(apiUrl(path), {
    signal, method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(payload),
  })
  if (!response.ok) throw await requestError(response)
  if (!response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) return response.json()
  const runId = response.headers.get('X-Tutor-Run')
  if (runId) onText({ runId })
  const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader()
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      const { event, data } = next.value
      if (event === 'text' || event === 'reset' || event === 'proposal') onText(JSON.parse(data) as TutorStreamEvent)
      if (event === 'reply') return JSON.parse(data) as T
      if (event === 'error') {
        const { status, error } = JSON.parse(data) as TutorStreamError
        throw new HostedRequestError(status, { error })
      }
    }
  } finally {
    reader.releaseLock()
  }
  throw new HostedRequestError(503, { error: 'service_unavailable' })
}

export const auth = {
  session: (signal: AbortSignal) => hostedRequest<AccountSession>('/auth/session', signal),
  /** What anyone may know of an organization: its name, languages and how people join it. */
  organization: (slug: string, signal: AbortSignal) => hostedRequest<PublicOrganization>(`/auth/organizations/${encodeURIComponent(slug)}`, signal),
  /** The challenge a passkey signs to sign in, for any passkey of this site the browser holds. */
  passkeyOptions: (signal: AbortSignal) => hostedRequest<PublicKeyCredentialRequestOptionsJSON>('/auth/passkey/options', signal, 'POST'),
  signIn: (credential: AuthenticationResponseJSON, signal: AbortSignal) => hostedRequest<void>('/auth/passkey', signal, 'POST', { credential }),
  signOut: (signal: AbortSignal) => hostedRequest<void>('/auth/logout', signal, 'POST'),
  /** The address of an external provider's sign-in page, which brings the browser back to `/#/signed-in`. */
  providerStart: (start: ProviderSignInStart, signal: AbortSignal) => hostedRequest<{ url: string }>('/auth/provider/start', signal, 'POST', start),
}
