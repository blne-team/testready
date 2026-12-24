import type { ItemPage } from './authored.ts'
import type { Member } from './organizations.ts'
import type { LearnerQuotas } from './quotas.ts'
import type { Assignment } from './roles.ts'

/** What staff may do to a member now: each is offered only while it would be done. */
export const memberActions = ['renew_invitation', 'withdraw_invitation', 'suspend', 'reactivate', 'recover', 'end_sessions', 'delete'] as const
export type MemberAction = typeof memberActions[number]

/** `GET …/members/:id`: a person as their own page opens. `storage` is null for staff who may not set quotas; `access` for those who may not see roles. */
export interface MemberDetail {
  member: Member
  joinedAt: number
  actions: MemberAction[]
  groups: { id: string; name: string }[] | null
  access: ItemPage<Assignment> | null
  storage: MemberStorage | null
  agents: { name: string; connectedAt: number }[]
}
/** Quotas of the member's own (null when they follow a group or the organization), those that apply, and what they keep. */
export interface MemberStorage {
  own: LearnerQuotas | null
  quotas: LearnerQuotas
  source: 'member' | 'group' | 'organization'
  used: Pick<LearnerQuotas, 'fileBytes' | 'textBytes' | 'learnings' | 'boards'>
}
