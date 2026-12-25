import { z } from 'zod'
import type { Permission, ResourceKind } from '../access/permissions.ts'

/** What every page of the staff's content shows alike (design/platform/pages.md): lists, records, publications and refusals. */

/** A page of a list, in its order; `nextCursor` is the `cursor` query value of the next, null on the last. */
export interface ItemPage<T> { items: T[]; nextCursor: string | null }

/** `changed` is published with a newer draft; `submitted` waits for a review; `archived` is closed to learners. */
export type ContentState = 'draft' | 'submitted' | 'published' | 'changed' | 'archived'

/** Who last changed a record, as they are named now (null once they are gone), and the agent that acted for them, if one did. */
export interface LastChange { at: number; by: { id: string; name: string } | null; agent: string | null }

/** What every record staff write says of itself: where it stands, who changed it last, and what this person may do with it. */
export interface Authoring { state: ContentState; changed: LastChange | null; can: Permission[] }

/** `PUT …/publication`: the draft learners are to see, by the revision the author read. */
export const publicationInput = z.strictObject({ revision: z.number().int().min(0) })

/** What keeps a draft from going live. Each names the item to fix. */
const problemCodes = ['no_questions', 'set_not_released', 'no_lesson', 'narration_missing'] as const
/** `count` is how many are missing, for a problem that counts: a lecture's clips of narration. */
export interface Problem { code: typeof problemCodes[number]; item: { kind: ResourceKind; id: string; title: string }; count?: number }
