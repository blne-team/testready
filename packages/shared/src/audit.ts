import type { SiteLanguages } from './locales.ts'
import type {
  AccountPermission, AccountRole, AgentAccess, CollectionDelegation, GroupDelegation, HostedAiSettings, LearnerPermission, ManagedCollection,
} from './saas.ts'

/** The draft revision a publication or withdrawal applied to, counted from 0. */
interface AuditedRevision { revision: number }
type ContentKind = 'resource' | 'material' | 'exam' | 'learning' | 'module' | 'lecture' | 'guide'
type Publications = { [K in `${ContentKind}.${'published' | 'withdrawn'}`]: AuditedRevision }
/** Content changes whose target names everything there is to know. */
type ContentChanges = {
  [K in `${ContentKind}.${'created' | 'updated'}`
    | `${'learning' | 'module' | 'lecture'}.deleted` | 'material.document_attached' | 'learning.syllabus_ordered'
    | `lecture.${'canvas_updated' | 'drafted' | 'deck_written' | 'media_attached' | 'media_removed'}`]: null
}
/** The connected agent an `agent.*` entry is about, as it was when the person connected or disconnected it. */
interface AuditedAgent { clientName: string; redirectHost: string; access: AgentAccess }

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
  'account.suspended': null
  'account.reactivated': null
  'account.sessions_revoked': null
  /** Who the account was, since nothing else keeps it once the account is gone. */
  'account.deleted': { email: string | null; role: Exclude<AccountRole, 'owner'> }
  'account.role_changed': { role: Exclude<AccountRole, 'owner'> }
  'account.permissions_changed': { permissions: AccountPermission[] }
  'account.group_delegation_changed': GroupDelegation
  'account.collection_delegation_changed': CollectionDelegation
  /** The audience the collection has after the change, and the groups the change added to or removed from it. */
  'collection.created': { audience: ManagedCollection['audience']; addedGroupIds: string[]; removedGroupIds: string[] }
  'collection.updated': { audience: ManagedCollection['audience']; addedGroupIds: string[]; removedGroupIds: string[] }
  'collection.published': null
  'collection.archived': null
  'learning.planned': { modules: number; lectures: number }
  'lecture.narration_prepared': AuditedRevision
  'lecture.image_generated': { imageId: string }
  'lecture.image_uploaded': { imageId: string }
  'agent.connected': AuditedAgent
  'agent.disconnected': AuditedAgent
  'site.languages_updated': SiteLanguages
  'ai.trace_retention_updated': { days: number }
  'ai.configuration_updated': Pick<HostedAiSettings, 'provider' | 'endpoint' | 'model' | 'credentialId'> & { makeDefault: boolean }
  'ai.daily_tokens_updated': { dailyTokens: number }
  'ai.credential_rotated': null
  /** The group's profile and priority after the change; both null when the assignment was removed. */
  'ai.group_assignment_updated': { profileId: string | null; priority: number | null }
  'ai.tutor_skill_saved': { name: string; enabled: boolean }
  'practice_tutor.report_read': null
}

export type AuditAction = keyof AuditDetails

interface AuditEventFields<A extends AuditAction> {
  id: number
  actorId: string
  actorEmail: string | null
  /** The connected agent that acted for the account, by the name it had then; null when the person acted. */
  agentName: string | null
  action: A
  targetId: string
  /** The target account's email when the target is an account. */
  targetEmail: string | null
  /**
   * The current name of the content the event changed (a collection, practice set, study material, exam, learning, module
   * or lecture; a guide is named by its learning), when it still exists and the reader may read it.
   */
  targetName: string | null
  detail: AuditDetails[A]
  createdAt: number
}

/** A manager audit log entry, its detail typed by its action. */
export type AuditEvent = { [A in AuditAction]: AuditEventFields<A> }[AuditAction]
