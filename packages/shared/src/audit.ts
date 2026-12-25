import type { PreviewItem } from './collection-preview.ts'
import type { SiteLanguages } from './locales.ts'
import type { AccountPermission, AccountRole, CollectionDelegation, GroupDelegation, LearnerPermission } from './access.ts'
import type { AiCapability, AiMediaSetting, HostedAiSettings } from './hosted-ai.ts'
import type { Opening } from './roles.ts'
import type { SiteRegistration } from './site.ts'
import type { GroupQuotas, LearnerQuotas, SiteLimits } from './quotas.ts'
import type { OrganizationSettings } from './settings.ts'
import type { LessonMediaKind } from './lesson-media.ts'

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

/**
 * What each audited action records beside its target (`AuditEvent.targetId`): an object of named facts, or null when the
 * action and its target say everything. Every audit write stores its action's shape as JSON; the log returns it parsed.
 */
export interface AuditDetails extends Publications, ContentChanges {
  'group.created': { name: string }
  'group.renamed': { name: string }
  /** The name the group had, since nothing else keeps it once the group is gone. */
  'group.deleted': { name: string }
  'group.permissions_changed': { permissions: LearnerPermission[] }
  /** The target is the account; the group it joined or left. */
  'group.member_added': { groupId: string }
  'group.member_removed': { groupId: string }
  /** Who was invited, since revoking the invitation deletes the account. */
  'account.invited': { name: string; email: string | null }
  'account.invitation_revoked': { name: string; email: string | null }
  /** A new invitation or recovery link for the account, which replaces its previous one. */
  'account.link_issued': { purpose: 'invitation' | 'recovery' }
  /** The account claimed its invitation (`joined`) or a recovery link (`recovered`); the account itself is the actor. */
  'account.joined': null
  /** A provider sign-in created the account while the site allowed registration; the new account is the actor. */
  'account.registered': { provider: string }
  'account.recovered': null
  /** Staff removed every passkey and linked identity of the account, which then signs in only through a recovery link. */
  'account.sign_in_methods_removed': null
  /** The account added or removed one of its passkeys in Settings, by the name it gave the passkey. */
  'account.passkey_added': { name: string }
  'account.passkey_removed': { name: string }
  /** The account linked or unlinked an identity at a sign-in provider, by the provider's name then. */
  'account.identity_linked': { provider: string }
  'account.identity_unlinked': { provider: string }
  'account.suspended': null
  'account.reactivated': null
  'account.sessions_revoked': null
  /** Who the account was, since nothing else keeps it once the account is gone. */
  'account.deleted': { name: string; email: string | null; role: Exclude<AccountRole, 'owner'> }
  'account.role_changed': { role: Exclude<AccountRole, 'owner'> }
  'account.permissions_changed': { permissions: AccountPermission[] }
  'account.group_delegation_changed': GroupDelegation
  'account.collection_delegation_changed': CollectionDelegation
  'collection.published': null
  'collection.archived': null
  /** The groups and items the change added to or removed from the collection's preview. */
  'collection.preview_updated': { addedGroupIds: string[]; removedGroupIds: string[]; addedItems: PreviewItem[]; removedItems: PreviewItem[] }
  'lecture.narration_prepared': AuditedRevision
  'lecture.image_generated': { mediaId: string }
  'lecture.media_uploaded': { mediaId: string; kind: LessonMediaKind }
  'agent.connected': AuditedAgent
  'agent.disconnected': AuditedAgent
  'site.languages_updated': SiteLanguages
  'site.sign_in_updated': SiteRegistration
  /** A sign-in provider the owner added, changed or removed; its secret is never recorded. */
  'site.sign_in_provider_saved': { name: string; issuer: string }
  'site.sign_in_provider_removed': { name: string; issuer: string }
  'ai.trace_retention_updated': { days: number }
  'site.limits_updated': Omit<SiteLimits, 'revision'>
  /** The group's quotas after the change; null when it no longer has quotas of its own. */
  'site.group_quotas_updated': { quotas: GroupQuotas | null }
  /** The account's own quotas after the change; null when it follows its group or the site default again. */
  'site.account_quotas_updated': { quotas: LearnerQuotas | null }
  'ai.configuration_updated': Pick<HostedAiSettings, 'provider' | 'model' | 'credentialId'> & { endpoint: string; makeDefault: boolean }
  'ai.profile_deleted': { name: string }
  'ai.daily_tokens_updated': { dailyTokens: number }
  /** The length of the site's system prompt after the change, in characters; 0 when it was cleared. */
  'ai.system_prompt_updated': { chars: number }
  /** A key staff added or deleted, by its name and endpoint; the key itself is never recorded. */
  'ai.credential_added': { name: string; endpoint: string }
  'ai.credential_rotated': null
  'ai.credential_deleted': { name: string; endpoint: string }
  /** A media capability the site now offers with these settings, or no longer offers. */
  'ai.media_saved': Pick<AiMediaSetting, 'capability' | 'provider' | 'credentialId' | 'endpoint' | 'model' | 'voice' | 'voices'>
  'ai.media_removed': { capability: AiCapability }
  /** The group's profile, priority and daily allowance after the change; all null when the assignment was removed. */
  'ai.group_assignment_updated': { profileId: string | null; priority: number | null; dailyTokens: number | null }
  /** The account's own daily allowance after the change; null when it follows its group or the site default again. */
  'ai.account_allowance_updated': { dailyTokens: number | null }
  'ai.tutor_skill_saved': { name: string; enabled: boolean }
  'tutor.report_read': null
}

export type AuditAction = keyof AuditDetails

interface AuditEventFields<A extends AuditAction> {
  id: number
  actorId: string
  /** The acting account's name and email, as they are now or as the account's deletion recorded them. */
  actorName: string | null
  actorEmail: string | null
  /** The connected agent that acted for the account, by the name it had then; null when the person acted. */
  agentName: string | null
  action: A
  targetId: string
  /** The target account's email when the target is an account, as it is now or as the account's deletion recorded it. */
  targetEmail: string | null
  /**
   * The name of the record the event changed: an account's name (as it is now, or as its deletion or revoked invitation
   * recorded it), or the current name of content (a collection, practice set, study material, exam, learning, module or
   * lecture; a guide is named by its learning) while it exists and the reader may read it.
   */
  targetName: string | null
  detail: AuditDetails[A]
  createdAt: number
}

/** A manager audit log entry, its detail typed by its action. */
export type AuditEvent = { [A in AuditAction]: AuditEventFields<A> }[AuditAction]

/** `GET /manager/audit`: a page of the entries the reader may read, newest first, and the cursor of the next (null on the last). */
export interface AuditLogPage {
  events: AuditEvent[]
  nextCursor: string | null
}

/** A role given to a principal, or taken from one, at a scope; each named as it was then. */
interface AuditedAssignment { role: string; roleName: string; scope: string; scopeName: string | null }

/** What an organization's audit log records (`audit_log`). The target of a `member.*` action is the member. */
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
  /** The target is the organization; the section as it was saved. */
  'settings.languages_changed': OrganizationSettings['languages']
  'settings.registration_changed': OrganizationSettings['registration']
  'settings.limits_changed': OrganizationSettings['limits']
  'settings.retention_changed': OrganizationSettings['retention']
  'settings.agents_changed': OrganizationSettings['agents']
  'settings.subjects_changed': OrganizationSettings['subjects']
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
