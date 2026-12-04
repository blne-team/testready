import type { AttemptCommand, AttemptPage, CatalogSet, CatalogVersion, HostedAccount, PracticeExportPage, SavedAttempt } from '@exameow/shared'
export type { HostedAccount } from '@exameow/shared'

export class HostedRequestError extends Error {
  constructor(readonly status: number, readonly attempt?: SavedAttempt, readonly code?: string) {
    super(`Request failed (${status})`)
  }
}

export async function hostedRequest<T>(path: string, signal: AbortSignal, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    signal, method, credentials: 'same-origin', cache: 'no-store',
    ...(payload instanceof Blob ? { headers: { 'Content-Type': payload.type }, body: payload } : payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }),
  })
  if (response.status === 204) return undefined as T
  if (!response.ok) {
    const error = response.headers.get('content-type')?.includes('application/json') ? await response.json() : undefined
    throw new HostedRequestError(response.status, error?.attempt, error?.error)
  }
  return response.json()
}

const request = hostedRequest

export const hosted = {
  session: (signal: AbortSignal) => request<{ account: HostedAccount | null }>('/auth/session', signal),
  signIn: (signal: AbortSignal) => request<{ url: string }>('/auth/start', signal, 'POST'),
  signOut: (signal: AbortSignal) => request<void>('/auth/logout', signal, 'POST'),
  sets: (signal: AbortSignal) => request<{ sets: CatalogSet[] }>('/catalog/sets', signal),
  history: (signal: AbortSignal, cursor?: string) => request<AttemptPage>(
    cursor ? `/practice/attempts?cursor=${encodeURIComponent(cursor)}` : '/practice/attempts', signal,
  ),
  export: (signal: AbortSignal, cursor: string | null) => request<PracticeExportPage>(
    cursor ? `/practice/export?cursor=${encodeURIComponent(cursor)}` : '/practice/export', signal,
  ),
  attempt: (id: string, signal: AbortSignal) => request<{ attempt: SavedAttempt }>(`/practice/attempts/${encodeURIComponent(id)}`, signal),
  start: (id: string, set: CatalogVersion, signal: AbortSignal) => request<{ attempt: SavedAttempt }>(
    `/practice/attempts/${encodeURIComponent(id)}`, signal, 'PUT', { slug: set.slug, version: set.version, locale: set.locale },
  ),
  change: (id: string, command: AttemptCommand, signal: AbortSignal) => request<{ attempt: SavedAttempt }>(
    `/practice/attempts/${encodeURIComponent(id)}`, signal, 'PATCH', command,
  ),
}
