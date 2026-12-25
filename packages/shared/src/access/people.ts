import type { AgentRole } from './agents.ts'
import type { MemberAiAllowance } from '../settings/hosted-ai.ts'
import type { ItemPage } from '../content/authored.ts'
import type { Member } from './organizations.ts'
import type { LearnerQuotas } from '../settings/quotas.ts'
import type { Assignment } from './roles.ts'

/** What staff may do to a member now: each is offered only while it would be done. */
const memberActions = ['renew_invitation', 'withdraw_invitation', 'suspend', 'reactivate', 'recover', 'end_sessions', 'delete'] as const
export type MemberAction = typeof memberActions[number]

/** `GET …/members/:id`: a person as their own page opens. `storage` is null for staff who may not set quotas; `access` for those who may not see roles. */
export interface MemberDetail {
  member: Member
  joinedAt: number
  actions: MemberAction[]
  groups: { id: string; name: string }[] | null
  access: ItemPage<Assignment> | null
  storage: MemberStorage | null
  /** Their daily AI allowance, for staff who may read the organization's AI. */
  ai: MemberAiAllowance | null
  /** The agents they connected. `roles` is null for one that may do everything they may, and left out for staff who may not see roles. */
  agents: { id: string; name: string; connectedAt: number; roles?: AgentRole[] | null }[]
  /** Whether this person may disconnect them. */
  endsAgents: boolean
}
/** Quotas of the member's own (null when they follow a group or the organization), those that apply, and what they keep. */
export interface MemberStorage {
  own: LearnerQuotas | null
  quotas: LearnerQuotas
  source: 'member' | 'group' | 'organization'
  used: Pick<LearnerQuotas, 'fileBytes' | 'textBytes' | 'learnings' | 'boards'>
}
