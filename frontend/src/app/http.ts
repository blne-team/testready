import { EventSourceParserStream } from 'eventsource-parser/stream'
import type { AuthenticationResponseJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'
import type {
  HostedErrorCode, HostedSession, LearningCanvas, ProviderSignInStart, SavedAttempt, TutorStreamError, TutorStreamEvent,
} from '@testready/shared'
const apiPrefix = '/api/v1'
export const apiUrl = (path: string) => `${apiPrefix}${path}`


/** A failed request: its HTTP status, the Worker's error code when it sent one, and a practice attempt's current state on conflict. */
export class HostedRequestError extends Error {
  constructor(readonly status: number, private readonly body?: { error?: HostedErrorCode; attempt?: SavedAttempt; canvas?: LearningCanvas }) {
    super(`Request failed (${status})`)
  }

  get code() { return this.body?.error }
  get attempt() { return this.body?.attempt }
  get canvas() { return this.body?.canvas }
}

export async function hostedRequest<T>(path: string, signal: AbortSignal, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetch(apiUrl(path), {
    signal, method, credentials: 'same-origin', cache: 'no-store',
    ...(payload instanceof Blob ? { headers: { 'Content-Type': payload.type }, body: payload } : payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }),
  })
  if (response.status === 204) return undefined as T
  if (!response.ok) throw await requestError(response)
  return response.json()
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
  const error: { error?: HostedErrorCode; attempt?: SavedAttempt; canvas?: LearningCanvas } | undefined =
    response.headers.get('content-type')?.includes('application/json') ? await response.json() : undefined
  return new HostedRequestError(response.status, error)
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
      if (event === 'text' || event === 'reset' || event === 'canvas') onText(JSON.parse(data) as TutorStreamEvent)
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
  session: (signal: AbortSignal) => hostedRequest<HostedSession>('/auth/session', signal),
  /** The challenge a passkey signs to sign in, for any passkey of this site the browser holds. */
  passkeyOptions: (signal: AbortSignal) => hostedRequest<PublicKeyCredentialRequestOptionsJSON>('/auth/passkey/options', signal, 'POST'),
  signIn: (credential: AuthenticationResponseJSON, signal: AbortSignal) => hostedRequest<void>('/auth/passkey', signal, 'POST', { credential }),
  signOut: (signal: AbortSignal) => hostedRequest<void>('/auth/logout', signal, 'POST'),
  /** The address of an external provider's sign-in page, which brings the browser back to `/#/signed-in`. */
  providerStart: (start: ProviderSignInStart, signal: AbortSignal) => hostedRequest<{ url: string }>('/auth/provider/start', signal, 'POST', start),
}
