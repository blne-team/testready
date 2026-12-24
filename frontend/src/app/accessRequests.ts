import type { OwnAccessRequest } from '@testready/shared'
import { orgRequest } from './organization'

const path = (item: string) => `/requests/${encodeURIComponent(item)}`
/** What the person would be given to open an item that is closed to them, and their request for it. */
export const accessRequests = {
  own: (item: string, signal: AbortSignal) => orgRequest<OwnAccessRequest>(path(item), signal),
  ask: (item: string, words: string, signal: AbortSignal) => orgRequest<OwnAccessRequest>(path(item), signal, 'PUT', { words }),
  withdraw: (place: string, signal: AbortSignal) => orgRequest<void>(path(place), signal, 'DELETE'),
}
