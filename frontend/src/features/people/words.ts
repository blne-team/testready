import type { BuiltInRole, MembershipStatus, PermissionArea, ResourceKind, Role, RoleablePermission } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

/** What the catalogue of permissions, the built-in roles and the places roles apply are called. The type check keeps each complete. */
export const permissionWords: Record<RoleablePermission, TextKey> = {
  'content.discover': 'permissionContentDiscover', 'learning.view': 'permissionLearningView', 'learning.boards': 'permissionLearningBoards',
  'learning.create': 'permissionLearningCreate', 'learning.explain': 'permissionLearningExplain',
  'practice.view': 'permissionPracticeView', 'practice.submit': 'permissionPracticeSubmit', 'practice.answers': 'permissionPracticeAnswers',
  'practice.explain': 'permissionPracticeExplain', 'search.view': 'permissionSearchView', 'search.explain': 'permissionSearchExplain',
  'generate.run': 'permissionGenerateRun', 'speech.use': 'permissionSpeechUse', 'images.generate': 'permissionImagesGenerate',
  'content.read': 'permissionContentRead', 'content.write': 'permissionContentWrite', 'content.publish': 'permissionContentPublish',
  'content.audience.write': 'permissionContentAudienceWrite', 'content.tutor.preview': 'permissionContentTutorPreview',
  'members.read': 'permissionMembersRead', 'members.invite': 'permissionAccountsInvite', 'members.suspend': 'permissionMembersSuspend',
  'members.recover': 'permissionAccountsRecoveryWrite', 'members.sessions.revoke': 'permissionMembersSessions', 'members.delete': 'permissionMembersDelete',
  'groups.create': 'permissionGroupsCreate', 'groups.read': 'permissionGroupsRead', 'groups.members.read': 'permissionGroupsMembersRead',
  'groups.write': 'permissionGroupsWrite', 'groups.members.write': 'permissionGroupsMembersWrite',
  'access.read': 'permissionAccessRead', 'access.assign': 'permissionAccessAssign', 'roles.manage': 'permissionRolesManage',
  'ai.config.read': 'permissionAiConfigRead', 'ai.config.write': 'permissionAiConfigWrite', 'settings.write': 'permissionSettingsWrite',
  'limits.write': 'permissionLimitsWrite', 'audit.view': 'permissionAuditView', 'privacy.manage': 'permissionPrivacyManage',
  'reports.read': 'permissionReportsRead', 'organization.close': 'permissionOrganizationClose',
}

export const areaWords: Record<Exclude<PermissionArea, 'space'>, TextKey> = {
  study: 'permissionAreaStudy', practice: 'permissionAreaPractice', tools: 'permissionAreaTools', content: 'permissionAreaContent', people: 'permissionAreaPeople',
  organization: 'permissionAreaOrganization',
}

const builtInWords: Record<BuiltInRole, TextKey> = {
  owner: 'roleOwner', administrator: 'roleAdministrator', 'people-manager': 'rolePeopleManager', 'account-recovery': 'roleAccountRecovery', 'ai-manager': 'roleAiManager',
  auditor: 'roleAuditor', 'group-manager': 'roleGroupManager', 'content-manager': 'roleContentManager', author: 'roleAuthor', publisher: 'rolePublisher', learner: 'roleLearner',
  'learner-with-tutor': 'roleLearnerWithTutor', 'practice-learner': 'rolePracticeLearner', 'preview-visitor': 'rolePreviewVisitor', 'preview-reader': 'rolePreviewReader',
}

export type RolePlace = Exclude<ResourceKind, 'space' | 'agent' | 'board'>
export const placeWords: Record<RolePlace, TextKey> = {
  organization: 'placeOrganization', group: 'placeGroup', collection: 'placeCollection', learning: 'placeLearning', module: 'placeModule', lecture: 'placeLecture',
  set: 'placeSet', exam: 'placeExam', material: 'placeMaterial',
}

export const statusWords: Record<MembershipStatus, TextKey> = { active: 'managerActive', invited: 'managerInvited', suspended: 'managerSuspended' }

/** A role's name: the interface's own for one the platform builds in, and the one its organization gave any other. */
export function useRoleNames() {
  const i18n = useI18nStore()
  const nameOf = (id: string, name: string) => id in builtInWords ? i18n.t(builtInWords[id as BuiltInRole]) : name
  return { nameOf, roleName: (role: Pick<Role, 'id' | 'name'>) => nameOf(role.id, role.name) }
}
