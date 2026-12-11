import type { GroupManagementPermission, LearnerPermission, ManagerPermission } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'

export const learnerPermissionLabels = {
  'practice.view': 'permissionPracticeView',
  'practice.submit': 'permissionPracticeSubmit',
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
} as const satisfies Record<LearnerPermission, MessageKey>

export const staffPresets = [
  { label: 'managerPresetAccountSupport', grants: ['accounts.read', 'accounts.invite', 'accounts.status.write', 'accounts.sessions.revoke'] },
  { label: 'managerPresetAccountRecovery', grants: ['accounts.read', 'accounts.recovery.write'] },
  { label: 'managerPresetContentEditor', grants: ['content.read', 'content.write'] },
  { label: 'managerPresetContentPublisher', grants: ['content.read', 'content.publish'] },
  { label: 'managerPresetAudience', grants: ['content.read', 'content.write', 'content.audience.write'] },
  { label: 'managerPresetAudit', grants: ['audit.view'] },
] as const satisfies readonly { label: MessageKey; grants: readonly ManagerPermission[] }[]

export const enrollmentPreset = ['groups.read', 'groups.members.read', 'groups.members.write'] as const

export const groupPermissionLabels = {
  'groups.read': 'permissionGroupsRead',
  'groups.members.read': 'permissionGroupsMembersRead',
  'groups.policy.read': 'permissionGroupsPolicyRead',
  'groups.write': 'permissionGroupsWrite',
  'groups.members.write': 'permissionGroupsMembersWrite',
} as const satisfies Record<GroupManagementPermission, MessageKey>

export const staffPermissionLabels = {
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
} as const satisfies Record<ManagerPermission, MessageKey>

export const staffPermissionSections = [
  { title: 'managerUsers', grants: [
    'accounts.read', 'accounts.grants.read', 'accounts.invite', 'accounts.status.write', 'accounts.sessions.revoke', 'accounts.recovery.write',
  ] },
  { title: 'managerGroups', grants: ['groups.read', 'groups.members.read', 'groups.policy.read', 'groups.create', 'groups.write', 'groups.members.write'] },
  { title: 'managerCollections', grants: ['content.read', 'content.write', 'content.audience.write', 'content.publish', 'content.tutor.preview'] },
  { title: 'managerAudit', grants: ['audit.view'] },
  { title: 'mineAIConfig', grants: ['ai.config.read', 'ai.config.write'] },
] as const satisfies readonly { title: MessageKey; grants: readonly ManagerPermission[] }[]
