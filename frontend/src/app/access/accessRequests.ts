import type { OwnAccessRequest } from '@testready/shared'
import { about } from '../requests/data'

const reach = about('reach')
const path = (item: string) => `/requests/${encodeURIComponent(item)}`
/** What the person would be given to open an item that is closed to them, and their request for it. */
export const accessRequests = {
  own: (item: string) => reach.one<OwnAccessRequest>(path(item)),
  ask: (item: string, words: string, signal: AbortSignal) => reach.send<OwnAccessRequest>(path(item), signal, 'PUT', { words }),
  withdraw: (place: string, signal: AbortSignal) => reach.send<void>(path(place), signal, 'DELETE'),
  /** The item opens for them by now, so what was read of it is out of date. */
  opened: reach.changed,
}
