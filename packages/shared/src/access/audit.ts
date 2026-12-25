import type { AiCapability, AiMediaSetting, AiProfileSettings } from '../settings/hosted-ai.ts'
import type { Opening } from './roles.ts'
import type { GroupQuotas, LearnerQuotas } from '../settings/quotas.ts'
import type { OrganizationSettings } from '../settings/settings.ts'
import type { LessonMediaKind } from '../lesson/lesson-media.ts'

/** The draft revision a publication or withdrawal applied to, counted from 0. */
interface AuditedRevision { revision: number }
type ContentKind = 'practice_set' | 'material' | 'exam' | 'learning' | 'module' | 'lecture' | 'guide'
/** Every kind is published; a practice set is published as releases and never withdrawn. */
type Publications = { [K in `${ContentKind}.published` | `${Exclude<ContentKind, 'practice_set'>}.withdrawn`]: AuditedRevision }
/** Content changes whose target names everything there is to know. */
type ContentChanges = {
  [K in `${ContentKind}.${'created' | 'updated'}`
    | `${'learning' | 'module' | 'lecture'}.deleted` | 'learning.syllabus_ordered'
    | 'lecture.lesson_written']: null
}
/** The connected agent an `agent.*` entry is about, as it was then. */
interface AuditedAgent { clientName: string; redirectHost: string }
/** The roles an agent was given, with the names they had then, or null for everything its person may do. */
interface AuditedAgentRoles { roles: { role: string; roleName: string; scope: string; scopeName: string; expiresAt: number | null }[] | null }

/** A role given to a principal, or taken from one, at a scope; each named as it was then. */
interface AuditedAssignment { role: string; roleName: string; scope: string; scopeName: string | null }

/**
 * What each action of an organization's audit log (`audit_log`) records beside its target, stored as JSON: named facts, or null
 * when the action and its target say everything. The target of a `member.*` action is the member.
 */
export interface OrganizationAuditDetails extends Publications, ContentChanges {
  /** Who was invited, since withdrawing the invitation deletes the membership. */
  'member.invited': { name: string; email: string | null }
  'member.invitation_revoked': { name: string; email: string | null }
  /** A new link for the member: an invitation, or one to recover their account. */
  'member.link_issued': { purpose: 'invitation' | 'recovery' }
  /** The person joined with their link, or through a sign-in provider while the organization lets people register. */
  'member.joined': null
  'member.registered': { provider: string }
  'member.suspended': null
  'member.reactivated': null
  /** Staff ended every session of the member's account, or removed its passkeys and linked identities. */
  'member.sessions_ended': null
  'member.sign_in_methods_removed': null
  /** Who the member was, since nothing else keeps it. */
  'member.deleted': { name: string; email: string | null }
  'member.added_to_group': { group: string; groupName: string }
  'member.removed_from_group': { group: string; groupName: string }
  'group.created': { name: string }
  'group.renamed': { name: string; before: string }
  'group.deleted': { name: string }
  /** What a role of the organization's own holds, and held before it changed. */
  'role.created': { name: string; permissions: string[] }
  'role.changed': { name: string; permissions: string[]; before: { name: string; permissions: string[] } }
  'role.deleted': { name: string }
  'agent.connected': AuditedAgent & AuditedAgentRoles
  'agent.roles_changed': AuditedAgent & AuditedAgentRoles
  'agent.disconnected': AuditedAgent
  'lecture.narration_prepared': AuditedRevision
  'lecture.image_generated': { mediaId: string }
  'lecture.media_uploaded': { mediaId: string; kind: LessonMediaKind }
  'collection.created': { title: string }
  'collection.changed': { title: string; before: string }
  'collection.access_note_changed': null
  'collection.published': null
  'collection.archived': null
  /** What was never published, by its title, since nothing else keeps it. */
  'collection.deleted': { title: string }
  'practice_set.deleted': { title: string }
  'exam.deleted': { title: string }
  'material.deleted': { title: string }
  /** The target is the organization; the section as it was saved. */
  'settings.languages_changed': OrganizationSettings['languages']
  'settings.registration_changed': OrganizationSettings['registration']
  'settings.limits_changed': OrganizationSettings['limits']
  'settings.retention_changed': OrganizationSettings['retention']
  'settings.agents_changed': OrganizationSettings['agents']
  'settings.subjects_changed': OrganizationSettings['subjects']
  /** The target of an `ai.*` action is the key, profile, capability, group or member, else the organization. A key itself is never recorded. */
  'ai.credential_added': { name: string; endpoint: string }
  'ai.credential_replaced': { name: string; endpoint: string }
  'ai.credential_deleted': { name: string; endpoint: string }
  'ai.profile_saved': Pick<AiProfileSettings, 'provider' | 'model' | 'credentialId'> & { name: string; endpoint: string; makeDefault: boolean }
  'ai.profile_deleted': { name: string }
  'ai.media_saved': AiMediaSetting
  'ai.media_removed': { capability: AiCapability }
  'ai.group_assigned': { profileId: string; priority: number; dailyTokens: number }
  'ai.group_unassigned': null
  'ai.daily_tokens_changed': { dailyTokens: number }
  'ai.skill_saved': { name: string; enabled: boolean }
  'ai.skill_deleted': null
  /** How long the system prompt is now, in characters; 0 when it was cleared. */
  'ai.system_prompt_changed': { chars: number }
  /** The member's own allowance; null when it was taken away. */
  'ai.member_allowance_changed': { dailyTokens: number | null }
  /** The target is the member or group; null when the quotas of its own were taken away. */
  'quotas.changed': { quotas: LearnerQuotas | GroupQuotas | null }
  /** The target is the member, group or organization (everyone) the role was given to or taken from. */
  'access.given': AuditedAssignment & { expiresAt: number | null }
  'access.removed': AuditedAssignment
  /** The target is the member whose request was declined. */
  'access.request_declined': { scope: string; scopeName: string }
  /** The target is the item. */
  'access.opening_changed': { before: Opening | null; opening: Opening | null }
}

/** An entry of an organization's audit log. Names are those of now, or for what is gone, as its deletion recorded them. */
export type OrganizationAuditEvent = { [A in keyof OrganizationAuditDetails]: {
  id: number
  actorId: string
  actorName: string | null
  /** The agent the member acted through, or null. */
  agentName: string | null
  action: A
  targetId: string
  targetName: string | null
  detail: OrganizationAuditDetails[A]
  createdAt: number
} }[keyof OrganizationAuditDetails]

/** What the platform's own audit log records (`platform_audit`): accounts, organizations and sign-in providers. */
export interface PlatformAuditDetails {
  'organization.created': { name: string; slug: string }
  'account.link_issued': null
  'account.recovered': null
  'account.passkey_added': { name: string }
  'account.passkey_removed': { name: string }
  'account.identity_linked': { provider: string }
  'account.identity_unlinked': { provider: string }
  'account.sign_in_methods_removed': null
  'account.deleted': { name: string }
  'sign_in_provider.saved': { name: string; issuer: string }
  'sign_in_provider.removed': { name: string; issuer: string }
}
