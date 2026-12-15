import type { AccountPermission, GroupManagementPermission, LearnerPermission, ManagerPermission } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** A preset adds the grants for a common assignment to a checklist's draft. */
export interface GrantPreset<P extends AccountPermission> { label: TextKey; grants: readonly P[] }

const learnerPermissionLabels = {
  'practice.view': 'permissionPracticeView',
  'practice.submit': 'permissionPracticeSubmit',
  'practice.answers': 'permissionPracticeAnswers',
  'practice.explain': 'permissionPracticeExplain',
  'generate.run': 'permissionGenerateRun',
  'search.view': 'permissionSearchView',
  'search.explain': 'permissionSearchExplain',
  'learning.view': 'permissionLearningView',
  'learning.explain': 'permissionLearningExplain',
  'learning.boards': 'permissionLearningBoards',
  'learning.create': 'permissionLearningCreate',
  'speech.use': 'permissionSpeechUse',
  'images.generate': 'permissionImagesGenerate',
} as const satisfies Record<LearnerPermission, TextKey>

/** Presets for a manager's site-wide grants. */
export const staffPresets = [
  { label: 'managerPresetAccountSupport', grants: ['accounts.read', 'accounts.invite', 'accounts.status.write', 'accounts.sessions.revoke'] },
  { label: 'managerPresetAccountRecovery', grants: ['accounts.read', 'accounts.recovery.write'] },
  { label: 'managerPresetContentEditor', grants: ['content.read', 'content.write'] },
  { label: 'managerPresetContentPublisher', grants: ['content.read', 'content.publish'] },
  { label: 'managerPresetAudience', grants: ['content.read', 'content.write', 'content.audience.write'] },
  { label: 'managerPresetAudit', grants: ['audit.view'] },
] as const satisfies readonly GrantPreset<ManagerPermission>[]

/** Presets for a manager's grants on one learner group. */
export const groupDelegationPresets = [
  { label: 'managerPresetEnrollment', grants: ['groups.read', 'groups.members.read', 'groups.members.write'] },
] as const satisfies readonly GrantPreset<GroupManagementPermission>[]

/** Presets for a learner group's learning policy. */
export const learnerPresets = [
  { label: 'permissionLearningView', grants: ['learning.view'] },
  { label: 'permissionLearningBoards', grants: ['learning.view', 'learning.boards'] },
  { label: 'permissionLearningCreate', grants: ['learning.view', 'learning.create'] },
  { label: 'permissionPresetPracticeReview', grants: ['practice.view'] },
  { label: 'permissionPresetPracticeSubmit', grants: ['practice.view', 'practice.submit'] },
  { label: 'permissionPresetPracticeAnswers', grants: ['practice.view', 'practice.submit', 'practice.answers'] },
] as const satisfies readonly GrantPreset<LearnerPermission>[]

const groupPermissionLabels = {
  'groups.read': 'permissionGroupsRead',
  'groups.members.read': 'permissionGroupsMembersRead',
  'groups.policy.read': 'permissionGroupsPolicyRead',
  'groups.write': 'permissionGroupsWrite',
  'groups.members.write': 'permissionGroupsMembersWrite',
} as const satisfies Record<GroupManagementPermission, TextKey>

const staffPermissionLabels = {
  'accounts.read': 'permissionAccountsRead',
  'accounts.grants.read': 'permissionAccountsGrantsRead',
  'accounts.status.write': 'permissionAccountsStatusWrite',
  'accounts.sessions.revoke': 'permissionAccountsSessionsRevoke',
  'accounts.invite': 'permissionAccountsInvite',
  'accounts.recovery.write': 'permissionAccountsRecoveryWrite',
  'groups.create': 'permissionGroupsCreate',
  ...groupPermissionLabels,
  'content.read': 'permissionContentRead',
  'content.write': 'permissionContentWrite',
  'content.audience.write': 'permissionContentAudienceWrite',
  'content.publish': 'permissionContentPublish',
  'content.tutor.preview': 'permissionContentTutorPreview',
  'audit.view': 'permissionAuditView',
  'ai.config.read': 'permissionAiConfigRead',
  'ai.config.write': 'permissionAiConfigWrite',
} as const satisfies Record<ManagerPermission, TextKey>

/** How every permission is named in the interface. */
export const permissionLabels = { ...staffPermissionLabels, ...learnerPermissionLabels } as const satisfies Record<AccountPermission, TextKey>

/** A manager's site-wide grants, grouped by what they govern. */
export const staffPermissionSections = [
  { title: 'managerUsers', grants: [
    'accounts.read', 'accounts.grants.read', 'accounts.invite', 'accounts.status.write', 'accounts.sessions.revoke', 'accounts.recovery.write',
  ] },
  { title: 'managerGroups', grants: ['groups.read', 'groups.members.read', 'groups.policy.read', 'groups.create', 'groups.write', 'groups.members.write'] },
  { title: 'managerCollections', grants: ['content.read', 'content.write', 'content.audience.write', 'content.publish', 'content.tutor.preview'] },
  { title: 'managerAudit', grants: ['audit.view'] },
  { title: 'managerGroupAi', grants: ['ai.config.read', 'ai.config.write'] },
] as const satisfies readonly { title: TextKey; grants: readonly ManagerPermission[] }[]

/** One untitled section of the permissions a checklist offers in their contract order. */
export const checklist = <P extends AccountPermission>(grants: readonly P[]) => [{ grants }] as const
