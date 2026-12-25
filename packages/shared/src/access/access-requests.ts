import { z } from 'zod'
import type { ItemPage } from '../content/authored.ts'
import type { NamedResource } from './roles.ts'

/** Asking for what is closed to someone (design/platform/opening-content.md). */
export const accessRequestLimits = {
  /** The longest words of a learner, and the longest reason of staff. */
  words: 500,
  /** How many requests of one member wait at a time. */
  waiting: 20,
  /** How many days after a refusal a member may ask for the same again. */
  againAfterDays: 7,
  /** Staff are told how many requests wait up to this many. */
  counted: 100,
} as const

const words = z.string().trim().max(accessRequestLimits.words)
/** `PUT …/requests/:item`: asks for what the item takes. */
export const accessRequestInput = z.strictObject({ words })
/** `PUT …/requests/:item/:member/refusal`: declines, with a reason the member reads. */
export const accessRefusalInput = z.strictObject({ reason: words })

/**
 * `GET …/requests/:item`, and the answer to asking: what the member would be given to open the item (`place`: its course, or
 * the nearest item on the way to it that opens only for people given it), and their request for that. `place` is null once
 * the item opens for them.
 */
export interface OwnAccessRequest {
  place: NamedResource | null
  request: { words: string; askedAt: number; declined: { reason: string; againAt: number } | null } | null
}

/** `GET …/requests`: the requests this person may answer, the oldest first. */
export interface AccessRequest {
  member: { id: string; name: string }
  item: NamedResource
  course: { id: string; title: string }
  words: string
  askedAt: number
}
export type AccessRequestPage = ItemPage<AccessRequest>
