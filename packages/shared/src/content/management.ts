import { z } from 'zod'
import type { Authoring, ItemPage } from './authored.ts'
import type { Subject } from './course.ts'

/**
 * A collection as its staff list it. Who learns from it is given as roles at the collection or at its items (its Access
 * page). `accessNote` is what someone who can see but not open an item is told.
 */
export interface ManagedCollection extends Authoring {
  id: string
  title: string
  /** What it is, in a sentence or two, for someone choosing a course. */
  summary: string
  /** The organization's subject it is in; null for none. */
  subjectId: string | null
  accessNote: string
  revision: number
  /** How many submitted lectures wait for a review in it. */
  reviews: number
}

/** `GET …/collections`: the collections someone works on, and the organization's subjects, which one of them may be in. */
export interface CollectionList extends ItemPage<ManagedCollection> { subjects: Subject[] }

/** `GET …/collections/:id`: a collection as its own page opens, with how much is in it and how many active members can learn there. */
export interface CollectionDetail extends ManagedCollection {
  subjects: Subject[]
  counts: { learnings: number; practiceSets: number; exams: number; materials: number }
  learners: number
}

export const collectionLimits = { title: 150, summaryChars: 300, accessNoteChars: 1000 } as const
/** Learner group names, the account directory search, and the exact email or account ID used to enroll a member. */
export const peopleLimits = { groupName: 100, accountSearch: 150, accountLookup: 254, accountName: 120, email: 254 } as const

/**
 * The account an invitation creates: its name and an optional contact email. Invitations and the script that
 * makes the first operator (`workers/scripts/operator-link.mjs`) read them alike.
 */
export const invitedAccountFields = {
  name: z.string().trim().min(1).max(peopleLimits.accountName),
  email: z.string().trim().max(peopleLimits.email).pipe(z.email()).nullable(),
}
