import { canBrowseGroups, canManageContent, canReadHostedAiConfig, hasPermission, type HostedAccount, type HostedSession } from '@testready/shared'
import { Clock, Flag, Languages, LogIn, Route, ScrollText } from '@lucide/vue'
import { domainIcons } from '@/ui/domainIcons'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

/**
 * The staff workspace is organized by what each area governs: content learners study, the people and groups who use
 * the site, the AI that tutors them, the site's data policy and records, and the site itself (its languages and how people sign in and join). Each section is shown only to staff
 * whose grants allow it; account preferences such as language or saving conversations live in the user's Settings.
 */
const managerGroups = [
  { id: 'content', label: 'managerGroupContent' },
  { id: 'people', label: 'managerGroupPeople' },
  { id: 'ai', label: 'managerGroupAi' },
  { id: 'data', label: 'managerGroupData' },
  { id: 'site', label: 'managerGroupSite' },
] as const

const isOwner = (actor: HostedAccount) => actor.role === 'owner'

const workspaceSections = [
  { id: 'collections', group: 'content', icon: domainIcons.collection, label: 'managerCollections', visible: (actor: HostedAccount) => canManageContent(actor, 'content.read'), to: { name: 'manager', query: { section: 'collections' } } },
  { id: 'users', group: 'people', icon: domainIcons.accounts, label: 'managerUsers', visible: (actor: HostedAccount) => hasPermission(actor, 'accounts.read'), to: { name: 'manager', query: { section: 'users' } } },
  { id: 'groups', group: 'people', icon: domainIcons.group, label: 'managerGroups', visible: (actor: HostedAccount) => canBrowseGroups(actor), to: { name: 'manager', query: { section: 'groups' } } },
  { id: 'audit', group: 'data', icon: ScrollText, label: 'managerAudit', visible: (actor: HostedAccount) => hasPermission(actor, 'audit.view'), to: { name: 'manager', query: { section: 'audit' } } },
] as const

export const aiSettingsRoute = { name: 'manager-ai' } as const
export const aiAssignmentsRoute = { name: 'manager-ai-groups' } as const

export const managerSections = [
  ...workspaceSections,
  { id: 'ai', group: 'ai', icon: domainIcons.modelProfile, label: 'managerAiModels', visible: canReadHostedAiConfig, to: aiSettingsRoute },
  { id: 'ai-groups', group: 'ai', icon: Route, label: 'workspaceAiGroupRoutes', visible: (actor: HostedAccount) => canReadHostedAiConfig(actor) && canBrowseGroups(actor), to: aiAssignmentsRoute },
  { id: 'tutor-skills', group: 'ai', icon: domainIcons.tutorSkill, label: 'tutorSkillsTitle', visible: canReadHostedAiConfig, to: { name: 'manager-tutor-skills' } },
  { id: 'retention', group: 'data', icon: Clock, label: 'dataRetentionTitle', visible: isOwner, to: { name: 'manager-retention' } },
  { id: 'tutor-reports', group: 'data', icon: Flag, label: 'workspaceTutorReports', visible: isOwner, to: { name: 'manager-tutor-reports' } },
  { id: 'languages', group: 'site', icon: Languages, label: 'siteLanguagesTitle', visible: isOwner, to: { name: 'manager-languages' } },
  { id: 'sign-in', group: 'site', icon: LogIn, label: 'siteSignInTitle', visible: isOwner, to: { name: 'manager-sign-in' } },
] as const

/** Visible sections, grouped in navigation order. */
export function visibleManagerGroups(actor: HostedAccount) {
  return managerGroups
    .map(group => ({ ...group, sections: managerSections.filter(section => section.group === group.id && section.visible(actor)) }))
    .filter(group => group.sections.length)
}

/** Generate writes questions with the account's AI model, so it opens only once the account has one. */
export const generatePage = { label: 'navGenerate', title: 'genTitle', permission: 'generate.run', requiresModel: true, to: { name: 'generate' } } as const
export const learningPages = [
  generatePage,
  { label: 'navSearch', title: 'searchTitle', permission: 'search.view', requiresModel: false, to: { name: 'search' } },
] as const
export type LearningPage = typeof learningPages[number]

export function canOpenLearningPage(account: NonNullable<HostedSession['account']>, page: LearningPage) {
  return hasPermission(account, page.permission) && (!page.requiresModel || !!account.tutorModel)
}

/** The workspace section a `section` query names, else the first the account can open; none when it can open none. */
export function currentManagerSection(requested: unknown, actor: HostedAccount) {
  return workspaceSections.find(section => section.id === requested)?.id ??
    workspaceSections.find(section => section.visible(actor))?.id
}

export function managerSectionForRoute(route: RouteLocationNormalizedLoaded, actor: HostedAccount) {
  if (route.meta.managerSection) return route.meta.managerSection
  if (route.name === 'manager') return currentManagerSection(route.query.section, actor)
  return managerSections.find(section => section.to.name === route.name)?.id
}
