import { z } from 'zod'
import type { AccountPermission, AccountRole, CollectionDelegation, GroupDelegation, LearnerPermission } from './access.ts'
import type { AccountLink, AccountStatus } from './accounts.ts'
import type { Authoring, ItemPage } from './authored.ts'
import type { Subject } from './course.ts'
import type { AccountQuotas, GroupQuotas } from './quotas.ts'

/** What the manager workspace opens with: the first page of learner groups and collections the account may see. */
export interface ManagerWorkspace {
  groups: LearnerGroup[]
  groupsCursor: string | null
  collections: ManagedCollection[]
  collectionsCursor: string | null
}

export interface ManagedAccount {
  id: string
  name: string
  email: string | null
  role: AccountRole
  status: AccountStatus
  /** When the account's unclaimed invitation or recovery link expires; null when it has none. */
  linkExpiresAt: number | null
  groupIds: string[] | null
  permissions: AccountPermission[] | null
  accessRevision: number | null
  groupDelegations: GroupDelegation[] | null
  collectionDelegations: CollectionDelegation[] | null
  /** The account's quotas and the storage it uses, for the owner; null for others. */
  quotas: AccountQuotas | null
}

export interface LearnerGroup {
  id: string
  name: string
  permissions: LearnerPermission[] | null
  permissionRevision: number | null
  hasAiAssignment: boolean
  /** The group's quotas, for the owner; null for others and for a group without quotas of its own. */
  quotas: GroupQuotas | null
}

export interface ManagedGroupMember { id: string; name: string; email: string | null; role: AccountRole }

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

/** A person staff invite: their name, an optional contact email, and the groups they join. */
export interface InvitationInput {
  name: string
  email: string | null
  groupIds: string[]
}

/** An invited account and its invitation link, which the response carries only once. */
export interface Invitation {
  account: ManagedAccount
  link: AccountLink
}

/**
 * `POST /manager/accounts/:id/recovery`: a recovery link for an active account, which can first remove every passkey and
 * linked identity of the account (ending its sessions) in the same write, as when a device was lost or taken.
 */
export interface RecoveryRequest {
  removeSignInMethods: boolean
}

/** What a change to an account's role, permissions or delegations answers: the access revision the account is now at. */
export interface AccountAccessChange { accessRevision: number }
/** What a change to a group's learner permissions answers: the permission revision the group is now at. */
export interface GroupPolicyChange { permissionRevision: number }
export type AccountAction = 'suspend' | 'reactivate' | 'revoke_sessions' | 'grant_manager' | 'remove_manager'
