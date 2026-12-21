import type { Component } from 'vue'
import { canBrowseGroups, canLearn, canManageContent, canManage, type HostedAccount, type LearningOperation } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { Clock, Flag, Gauge, Languages, LogIn, Route, ScrollText } from '@lucide/vue'
import { domainIcons } from '@/ui/domainIcons'

/** Who may open a page: a route that needs an account declares it in `meta.access`; the router and the shell's gate check it. */
export type PageAccess = (account: HostedAccount) => boolean

/** Any signed-in account. */
export const signedIn: PageAccess = () => true
/** An account allowed a learning operation, such as `practice.read` for the exams. */
export const learnerAccess = (operation: LearningOperation): PageAccess => account => canLearn(account, operation)
const isOwner: PageAccess = account => account.role === 'owner'

/**
 * The staff workspace is organized by what each area governs: content learners study, the people and groups who use
 * the site, the AI that tutors them, the site's data policy and records, and the site itself (its languages and how
 * people sign in and join). Each section is a route under `/manager` that only staff whose grants allow it can open;
 * account preferences such as theme or saving conversations live in the user's Settings.
 */
const managerGroups = [
  { id: 'content', label: 'managerGroupContent' },
  { id: 'people', label: 'managerGroupPeople' },
  { id: 'ai', label: 'managerGroupAi' },
  { id: 'data', label: 'managerGroupData' },
  { id: 'site', label: 'managerGroupSite' },
] as const

interface ManagerPanel { path: string; name: string; label: TextKey }

/** The panels under Models share one revision and one read, but each has its own address and draft. */
export const modelPanels = [
  { path: '', name: 'manager-ai', label: 'workspaceAiProfiles' },
  { path: 'keys', name: 'manager-ai-keys', label: 'workspaceAiKeys' },
  { path: 'media', name: 'manager-ai-media', label: 'aiMediaTab' },
  { path: 'prompt', name: 'manager-ai-prompt', label: 'aiSystemPromptTitle' },
  { path: 'allowance', name: 'manager-ai-allowance', label: 'aiDailyTokensTitle' },
] as const satisfies readonly ManagerPanel[]

const managerSections = [
  { id: 'collections', group: 'content', icon: domainIcons.collection, label: 'managerCollections', route: 'manager-collections',
    access: account => canManageContent(account, 'content.read') },
  { id: 'users', group: 'people', icon: domainIcons.accounts, label: 'managerUsers', route: 'manager-users', access: account => canManage(account, 'accounts.read') },
  { id: 'groups', group: 'people', icon: domainIcons.group, label: 'managerGroups', route: 'manager-groups', access: canBrowseGroups },
  { id: 'ai', group: 'ai', icon: domainIcons.modelProfile, label: 'managerAiModels', route: modelPanels[0].name, panels: modelPanels,
    access: account => canManage(account, 'ai.config.read') },
  { id: 'ai-groups', group: 'ai', icon: Route, label: 'workspaceAiGroupRoutes', route: 'manager-ai-groups',
    access: account => canManage(account, 'ai.config.read') && canBrowseGroups(account) },
  { id: 'tutor-skills', group: 'ai', icon: domainIcons.tutorSkill, label: 'tutorSkillsTitle', route: 'manager-tutor-skills', access: account => canManage(account, 'ai.config.read') },
  { id: 'retention', group: 'data', icon: Clock, label: 'dataRetentionTitle', route: 'manager-retention', access: isOwner },
  { id: 'tutor-reports', group: 'data', icon: Flag, label: 'workspaceTutorReports', route: 'manager-tutor-reports', access: isOwner },
  { id: 'lecture-feedback', group: 'data', icon: domainIcons.lectureFeedback, label: 'lectureFeedbackTitle', route: 'manager-lecture-feedback', access: isOwner },
  { id: 'audit', group: 'data', icon: ScrollText, label: 'managerAudit', route: 'manager-audit', access: account => canManage(account, 'audit.view') },
  { id: 'languages', group: 'site', icon: Languages, label: 'siteLanguagesTitle', route: 'manager-languages', access: isOwner },
  { id: 'sign-in', group: 'site', icon: LogIn, label: 'siteSignInTitle', route: 'manager-sign-in', access: isOwner },
  { id: 'limits', group: 'site', icon: Gauge, label: 'siteLimitsTitle', route: 'manager-limits', access: isOwner },
] as const satisfies readonly { id: string; group: typeof managerGroups[number]['id']; icon: Component; label: TextKey; route: string; panels?: readonly ManagerPanel[]; access: PageAccess }[]

export type ManagerSection = typeof managerSections[number]
export type ManagerSectionId = ManagerSection['id']

export function managerSection(id: ManagerSectionId): ManagerSection {
  return managerSections.find(section => section.id === id)!
}

/** The sections `account` can open, grouped in navigation order. */
export function visibleManagerGroups(account: HostedAccount) {
  return managerGroups
    .map(group => ({ ...group, sections: managerSections.filter(section => section.group === group.id && section.access(account)) }))
    .filter(group => group.sections.length)
}

/** The first section `account` can open, where the workspace's own address leads; none for an account that can open none. */
export function firstManagerSection(account: HostedAccount) {
  return managerSections.find(section => section.access(account))
}

/** Staff open the workspace when they can open any of its sections. */
export const managerAccess: PageAccess = account => !!firstManagerSection(account)

/** A collection's tabs, in the order the collection page shows them; practice sets open first. */
export const collectionTabs = ['practice', 'exams', 'materials', 'learnings', 'preview', 'settings'] as const
export type CollectionTab = typeof collectionTabs[number]

/** Addresses of the manager workspace's records, for links from any page. */
export const managerLinks = {
  /** A collection, open on `tab` with `item` (a practice set, exam or material id, or `new`) open in it. */
  collection: (id: string, tab: CollectionTab = 'practice', item = '') =>
    ({ name: 'manager-collection', params: { id, tab: tab === 'practice' && !item ? '' : tab, item } }),
  user: (accountId = '') => ({ name: 'manager-users', params: { accountId } }),
  group: (groupId = '') => ({ name: 'manager-groups', params: { groupId } }),
  tutorReport: (reportId = '') => ({ name: 'manager-tutor-reports', params: { reportId } }),
  /** A staff learning's lecture in its editor. */
  lectureEditor: (learningId: string, lectureId: string) => ({ name: 'manager-lecture-edit', params: { learningId, lectureId } }),
  /** A model profile, or `new` for a profile not yet saved; none opens the list. */
  aiProfile: (profileId?: string) => profileId ? { name: 'manager-ai-profile', params: { profileId } } : { name: 'manager-ai' },
  /** A learner group's model assignment, with `profile` suggested for it. */
  aiGroup: (groupId = '', profile?: string) => ({ name: 'manager-ai-groups', params: { groupId }, query: profile ? { profile } : {} }),
}
