import { hostedAiProviders, isAccountPermission, previewItemKinds, type AuditAction, type AuditEvent, type LearnerQuotas, type Locale, type ManagerWorkspace, type PreviewItem, type PreviewItemKind } from '@testready/shared'
import { roleLabels } from '@/app/roles'
import type { TextKey } from '@/i18n/messages'
import type { Translate } from '@/i18n/store'
import { permissionLabels } from './permissionLabels'
import { mediaLabels } from '@/app/mediaLabels'
import { agentAccessLabels } from '@/app/agentAccess'

/** What audit entries are worded with: the interface language's messages, numbers and language names. */
export interface AuditWords {
  t: Translate
  n: (value: number) => string
  languageName: (code: Locale) => string
  formatFileSize: (bytes: number) => string
}

/** One labelled fact about an audit event, such as the permissions it granted or the groups it added. */
interface AuditDetail { label: string; values: string[] }

/**
 * An audit event as staff read it: who acted (the account's name or email when one is known, else its id), what happened,
 * the record it changed (a name when one is known, else its id; neither for site settings) and its details in words.
 */
export interface AuditEntry { event: AuditEvent; actor: string; action: string; target: string | null; targetId: string | null; details: AuditDetail[] }

const actionLabels = {
  'group.created': 'auditActionGroupCreated',
  'group.renamed': 'auditActionGroupRenamed',
  'group.deleted': 'auditActionGroupDeleted',
  'group.permissions_changed': 'auditActionGroupPermissionsChanged',
  'group.member_added': 'auditActionGroupMemberAdded',
  'group.member_removed': 'auditActionGroupMemberRemoved',
  'account.invited': 'auditActionAccountInvited',
  'account.invitation_revoked': 'auditActionAccountInvitationRevoked',
  'account.link_issued': 'auditActionAccountLinkIssued',
  'account.joined': 'auditActionAccountJoined',
  'account.registered': 'auditActionAccountRegistered',
  'account.recovered': 'auditActionAccountRecovered',
  'account.sign_in_methods_removed': 'auditActionAccountSignInMethodsRemoved',
  'account.passkey_added': 'auditActionAccountPasskeyAdded',
  'account.passkey_removed': 'auditActionAccountPasskeyRemoved',
  'account.identity_linked': 'auditActionAccountIdentityLinked',
  'account.identity_unlinked': 'auditActionAccountIdentityUnlinked',
  'account.suspended': 'auditActionAccountSuspended',
  'account.reactivated': 'auditActionAccountReactivated',
  'account.sessions_revoked': 'auditActionAccountSessionsRevoked',
  'account.deleted': 'auditActionAccountDeleted',
  'account.role_changed': 'auditActionAccountRoleChanged',
  'account.permissions_changed': 'auditActionAccountPermissionsChanged',
  'account.group_delegation_changed': 'auditActionAccountGroupDelegationChanged',
  'account.collection_delegation_changed': 'auditActionAccountCollectionDelegationChanged',
  'collection.created': 'auditActionCollectionCreated',
  'collection.updated': 'auditActionCollectionUpdated',
  'collection.published': 'auditActionCollectionPublished',
  'collection.archived': 'auditActionCollectionArchived',
  'collection.preview_updated': 'auditActionCollectionPreviewUpdated',
  'practice_set.created': 'auditActionPracticeSetCreated',
  'practice_set.updated': 'auditActionPracticeSetUpdated',
  'practice_set.published': 'auditActionPracticeSetPublished',
  'material.created': 'auditActionMaterialCreated',
  'material.updated': 'auditActionMaterialUpdated',
  'material.published': 'auditActionMaterialPublished',
  'material.withdrawn': 'auditActionMaterialWithdrawn',
  'exam.created': 'auditActionExamCreated',
  'exam.updated': 'auditActionExamUpdated',
  'exam.published': 'auditActionExamPublished',
  'exam.withdrawn': 'auditActionExamWithdrawn',
  'learning.created': 'auditActionLearningCreated',
  'learning.updated': 'auditActionLearningUpdated',
  'learning.published': 'auditActionLearningPublished',
  'learning.withdrawn': 'auditActionLearningWithdrawn',
  'learning.deleted': 'auditActionLearningDeleted',
  'learning.syllabus_ordered': 'auditActionLearningSyllabusOrdered',
  'module.created': 'auditActionModuleCreated',
  'module.updated': 'auditActionModuleUpdated',
  'module.published': 'auditActionModulePublished',
  'module.withdrawn': 'auditActionModuleWithdrawn',
  'module.deleted': 'auditActionModuleDeleted',
  'lecture.created': 'auditActionLectureCreated',
  'lecture.updated': 'auditActionLectureUpdated',
  'lecture.published': 'auditActionLecturePublished',
  'lecture.withdrawn': 'auditActionLectureWithdrawn',
  'lecture.deleted': 'auditActionLectureDeleted',
  'lecture.lesson_written': 'auditActionLectureLessonWritten',
  'lecture.narration_prepared': 'auditActionLectureNarrationPrepared',
  'lecture.image_generated': 'auditActionLectureImageGenerated',
  'lecture.image_uploaded': 'auditActionLectureImageUploaded',
  'guide.created': 'auditActionGuideCreated',
  'guide.updated': 'auditActionGuideUpdated',
  'guide.published': 'auditActionGuidePublished',
  'guide.withdrawn': 'auditActionGuideWithdrawn',
  'agent.connected': 'auditActionAgentConnected',
  'agent.disconnected': 'auditActionAgentDisconnected',
  'site.languages_updated': 'auditActionSiteLanguagesUpdated',
  'site.sign_in_updated': 'auditActionSiteSignInUpdated',
  'site.sign_in_provider_saved': 'auditActionSiteSignInProviderSaved',
  'site.sign_in_provider_removed': 'auditActionSiteSignInProviderRemoved',
  'ai.trace_retention_updated': 'auditActionAiTraceRetentionUpdated',
  'site.limits_updated': 'auditActionSiteLimitsUpdated',
  'site.group_quotas_updated': 'auditActionSiteGroupQuotasUpdated',
  'site.account_quotas_updated': 'auditActionSiteAccountQuotasUpdated',
  'ai.configuration_updated': 'auditActionAiConfigurationUpdated',
  'ai.profile_deleted': 'auditActionAiProfileDeleted',
  'ai.daily_tokens_updated': 'auditActionAiDailyTokensUpdated',
  'ai.system_prompt_updated': 'auditActionAiSystemPromptUpdated',
  'ai.credential_added': 'auditActionAiCredentialAdded',
  'ai.credential_rotated': 'auditActionAiCredentialRotated',
  'ai.credential_deleted': 'auditActionAiCredentialDeleted',
  'ai.media_saved': 'auditActionAiMediaSaved',
  'ai.media_removed': 'auditActionAiMediaRemoved',
  'ai.group_assignment_updated': 'auditActionAiGroupAssignmentUpdated',
  'ai.account_allowance_updated': 'auditActionAiAccountAllowanceUpdated',
  'ai.tutor_skill_saved': 'auditActionAiTutorSkillSaved',
  'tutor.report_read': 'auditActionTutorReportRead',
} as const satisfies Record<AuditAction, TextKey>

const audienceLabels = { signed_in: 'managerEveryone', groups: 'managerGroupsOnly' } as const satisfies Record<string, TextKey>
const linkPurposeLabels = { invitation: 'auditLinkInvitation', recovery: 'auditLinkRecovery' } as const satisfies Record<'invitation' | 'recovery', TextKey>
/** Preview items by kind, as the collection's tabs name them. */
export const previewKindLabels = {
  practice_set: 'managerPracticeSets', exam: 'navExams', material: 'materialLibrary', module: 'auditPlannedModules',
} as const satisfies Record<PreviewItemKind, TextKey>
/** Actions on site settings and AI configuration, whose target ids mean nothing to staff. */
const settings = new Set<AuditAction>([
  'site.languages_updated', 'site.sign_in_updated', 'site.limits_updated', 'ai.trace_retention_updated', 'ai.daily_tokens_updated', 'ai.system_prompt_updated',
  'ai.configuration_updated', 'ai.profile_deleted', 'ai.credential_added', 'ai.credential_rotated', 'ai.credential_deleted', 'ai.media_saved', 'ai.media_removed',
])

/**
 * Names for the groups and collections an audit log mentions (accounts and content events carry their target's name):
 * current group and collection names from the manager workspace, and the names group events recorded (newest first),
 * which still name groups that were deleted since.
 */
function auditNames(events: readonly AuditEvent[], workspace: ManagerWorkspace) {
  const groups = new Map<string, string>()
  for (const event of events) {
    if ((event.action === 'group.created' || event.action === 'group.renamed' || event.action === 'group.deleted') && !groups.has(event.targetId)) {
      groups.set(event.targetId, event.detail.name)
    }
  }
  for (const group of workspace.groups) groups.set(group.id, group.name)
  const collections = new Map(workspace.collections.map(collection => [collection.id, collection.title]))
  return { groups, collections }
}

/** Describes each event with the names and labels staff recognise in place of record IDs and stored values. */
export function auditEntries(events: readonly AuditEvent[], workspace: ManagerWorkspace, words: AuditWords): AuditEntry[] {
  const { t } = words
  const names = auditNames(events, workspace)
  const group = (id: string) => names.groups.get(id) ?? t('auditGroupUnavailable')
  const collection = (id: string) => names.collections.get(id) ?? t('auditCollectionUnavailable')
  const account = (event: AuditEvent) => event.targetName ?? event.targetEmail
  const permissions = (values: readonly string[]): AuditDetail => {
    const labels = values.map(permission => isAccountPermission(permission) ? t(permissionLabels[permission]) : permission)
    return { label: t('auditPermissions'), values: labels.length ? labels : [t('auditNone')] }
  }
  const fact = (label: TextKey | '', ...values: string[]): AuditDetail => ({ label: label && t(label), values })
  /** An account's quotas, each as its field names it. */
  const quotas = (values: LearnerQuotas) => [
    fact('quotaFiles', words.formatFileSize(values.fileBytes)), fact('quotaText', words.formatFileSize(values.textBytes)),
    fact('quotaLearnings', words.n(values.learnings)),
    fact('quotaBoards', words.n(values.boards)), fact('quotaAnswerChars', words.n(values.answerChars)),
  ]

  function described(event: AuditEvent): Pick<AuditEntry, 'target' | 'details'> {
    switch (event.action) {
      case 'group.created': case 'group.deleted':
        return { target: group(event.targetId), details: [] }
      case 'group.renamed':
        return { target: group(event.targetId), details: [fact('auditNewName', event.detail.name)] }
      case 'group.permissions_changed':
        return { target: group(event.targetId), details: [permissions(event.detail.permissions)] }
      case 'group.member_added': case 'group.member_removed':
        return { target: account(event), details: [fact('auditGroup', group(event.detail.groupId))] }
      case 'account.invited': case 'account.invitation_revoked':
        return { target: account(event), details: event.detail.email ? [fact('auditEmail', event.detail.email)] : [] }
      case 'account.link_issued':
        return { target: account(event), details: [fact('auditLinkPurpose', t(linkPurposeLabels[event.detail.purpose]))] }
      case 'account.suspended': case 'account.reactivated': case 'account.sessions_revoked':
      case 'account.joined': case 'account.recovered': case 'account.sign_in_methods_removed':
        return { target: account(event), details: [] }
      case 'account.passkey_added': case 'account.passkey_removed':
        return { target: account(event), details: [fact('passkeyName', event.detail.name)] }
      case 'account.registered': case 'account.identity_linked': case 'account.identity_unlinked':
        return { target: account(event), details: [fact('auditSignInProvider', event.detail.provider)] }
      case 'account.deleted': case 'account.role_changed':
        return { target: account(event), details: [fact('auditRole', t(roleLabels[event.detail.role]))] }
      case 'account.permissions_changed':
        return { target: account(event), details: [permissions(event.detail.permissions)] }
      case 'account.group_delegation_changed':
        return { target: account(event), details: [fact('auditGroup', group(event.detail.groupId)), permissions(event.detail.permissions)] }
      case 'account.collection_delegation_changed':
        return { target: account(event), details: [fact('auditCollection', collection(event.detail.collectionId)), permissions(event.detail.permissions)] }
      case 'collection.created': case 'collection.updated': {
        const { audience, addedGroupIds, removedGroupIds } = event.detail
        return {
          target: event.targetName ?? t('auditCollectionUnavailable'),
          details: [
            fact('auditAudience', t(audienceLabels[audience])),
            ...addedGroupIds.length ? [fact('auditGroupsAdded', ...addedGroupIds.map(group))] : [],
            ...removedGroupIds.length ? [fact('auditGroupsRemoved', ...removedGroupIds.map(group))] : [],
          ],
        }
      }
      case 'collection.preview_updated': {
        const { addedGroupIds, removedGroupIds, addedItems, removedItems } = event.detail
        // Items are counted by kind: their titles live with the collection's content, which the log does not carry.
        const counted = (items: readonly PreviewItem[]) => previewItemKinds.flatMap(kind => {
          const count = items.filter(item => item.kind === kind).length
          return count ? [`${t(previewKindLabels[kind])}: ${words.n(count)}`] : []
        })
        return {
          target: event.targetName ?? t('auditCollectionUnavailable'),
          details: [
            ...addedGroupIds.length ? [fact('auditGroupsAdded', ...addedGroupIds.map(group))] : [],
            ...removedGroupIds.length ? [fact('auditGroupsRemoved', ...removedGroupIds.map(group))] : [],
            ...addedItems.length ? [fact('auditPreviewItemsAdded', ...counted(addedItems))] : [],
            ...removedItems.length ? [fact('auditPreviewItemsRemoved', ...counted(removedItems))] : [],
          ],
        }
      }
      case 'collection.published': case 'collection.archived':
        return { target: event.targetName ?? t('auditCollectionUnavailable'), details: [] }
      case 'agent.connected': case 'agent.disconnected':
        return { target: event.detail.clientName, details: [
          fact('auditAgentRedirect', event.detail.redirectHost), fact('agentAccess', t(agentAccessLabels[event.detail.access])),
        ] }
      case 'site.languages_updated':
        return { target: null, details: [
          fact('siteLanguagesOffered', ...event.detail.enabled.map(words.languageName)),
          fact('siteLanguagesDefault', words.languageName(event.detail.defaultLocale)),
          fact('siteContentLanguage', words.languageName(event.detail.contentLocale)),
        ] }
      case 'site.sign_in_updated':
        return { target: null, details: [
          fact('auditRegistration', t(event.detail.registration ? 'auditRegistrationOpen' : 'auditRegistrationClosed')),
          fact('siteSignInDomains', ...event.detail.allowedDomains.length ? event.detail.allowedDomains : [t('auditAnyDomain')]),
          fact('siteSignInRegistrationGroup', event.detail.registrationGroupId ? group(event.detail.registrationGroupId) : t('auditNone')),
        ] }
      case 'site.sign_in_provider_saved': case 'site.sign_in_provider_removed':
        return { target: event.detail.name, details: [fact('siteSignInIssuer', event.detail.issuer)] }
      case 'ai.trace_retention_updated':
        return { target: null, details: [fact('dataRetentionPeriod', t('auditDays', event.detail.days))] }
      case 'site.limits_updated': {
        const { limits, quotas: defaults } = event.detail
        return { target: null, details: [
          fact('siteLimitUpload', words.formatFileSize(limits.uploadBytes)), fact('siteLimitTutorBoard', words.n(limits.tutorBoardTokens)),
          fact('siteLimitTutorObject', words.n(limits.tutorObjectChars)), ...quotas(defaults),
        ] }
      }
      case 'site.group_quotas_updated':
        return { target: group(event.targetId), details: event.detail.quotas
          ? [fact('quotaPriority', words.n(event.detail.quotas.priority)), ...quotas(event.detail.quotas)] : [fact('', t('quotaGroupNone'))] }
      case 'site.account_quotas_updated':
        return { target: account(event), details: event.detail.quotas ? quotas(event.detail.quotas) : [fact('', t('quotaFromGroupOrSite'))] }
      case 'ai.daily_tokens_updated':
        return { target: null, details: [fact('aiDailyTokensLabel', words.n(event.detail.dailyTokens))] }
      case 'ai.system_prompt_updated':
        return { target: null, details: [event.detail.chars ? fact('aiSystemPromptLength', words.n(event.detail.chars)) : fact('', t('aiSystemPromptNone'))] }
      case 'ai.configuration_updated': {
        const { provider, endpoint, model, makeDefault } = event.detail
        return { target: null, details: [
          fact('workspaceAiProvider', hostedAiProviders[provider].name), fact('configSectionEndpoint', endpoint), fact('configSectionModel', model),
          ...makeDefault ? [fact('', t('workspaceAiSiteDefault'))] : [],
        ] }
      }
      case 'ai.profile_deleted':
        return { target: event.detail.name, details: [] }
      case 'ai.credential_added': case 'ai.credential_deleted':
        return { target: event.detail.name, details: [fact('configSectionEndpoint', event.detail.endpoint)] }
      case 'ai.media_saved': {
        const { capability, provider, endpoint, model, voice } = event.detail
        return { target: t(mediaLabels[capability]), details: [
          fact('workspaceAiProvider', hostedAiProviders[provider].name), fact('configSectionEndpoint', endpoint), fact('configSectionModel', model),
          ...voice ? [fact('workspaceAiVoice', voice)] : [],
        ] }
      }
      case 'ai.media_removed':
        return { target: t(mediaLabels[event.detail.capability]), details: [] }
      case 'ai.group_assignment_updated': {
        const { priority, dailyTokens } = event.detail
        return { target: group(event.targetId), details: priority === null ? [fact('', t('workspaceAiUsesDefault'))]
          : [fact('workspaceAiPriority', words.n(priority)), fact('workspaceAiGroupAllowance', words.n(dailyTokens!))] }
      }
      case 'ai.account_allowance_updated':
        return { target: account(event), details: [event.detail.dailyTokens === null ? fact('', t('managerAiAllowanceInherited'))
          : fact('managerAiAllowancePersonal', words.n(event.detail.dailyTokens))] }
      case 'ai.tutor_skill_saved':
        return { target: event.detail.name, details: [fact('', t(event.detail.enabled ? 'auditSkillOn' : 'tutorSkillOff'))] }
      default:
        // Content changes name their record; a publication, a withdrawal and prepared narration record the draft revision,
        // counted from 0, where staff count saved versions from 1.
        return { target: event.targetName, details: event.detail && 'revision' in event.detail ? [fact('', t('auditVersion', { n: event.detail.revision + 1 }))] : [] }
    }
  }

  return events.map(event => {
    const { target, details } = described(event)
    const actor = event.actorName ?? event.actorEmail ?? event.actorId
    return { event, actor, action: t(actionLabels[event.action]), target, targetId: target || settings.has(event.action) ? null : event.targetId, details }
  })
}
