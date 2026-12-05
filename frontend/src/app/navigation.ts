import { canBrowseGroups, canManageContent, canReadHostedAiConfig, hasPermission, type HostedAccount, type HostedSession } from '@testready/shared'
import { Clock, Cpu, Flag, Languages, Library, Route, ScrollText, Sparkles, Users, UsersRound } from '@lucide/vue'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

/**
 * The staff workspace is organized by what each area governs: content learners study, the people and groups who use
 * the site, the AI that tutors them, the site's data policy and records, and how the site presents itself (its languages). Each section is shown only to staff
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
  { id: 'collections', group: 'content', icon: Library, label: 'managerCollections', visible: (actor: HostedAccount) => canManageContent(actor, 'content.read'), to: { name: 'manager', query: { section: 'collections' } } },
  { id: 'users', group: 'people', icon: Users, label: 'managerUsers', visible: (actor: HostedAccount) => hasPermission(actor, 'accounts.read'), to: { name: 'manager', query: { section: 'users' } } },
  { id: 'groups', group: 'people', icon: UsersRound, label: 'managerGroups', visible: (actor: HostedAccount) => canBrowseGroups(actor), to: { name: 'manager', query: { section: 'groups' } } },
  { id: 'audit', group: 'data', icon: ScrollText, label: 'managerAudit', visible: (actor: HostedAccount) => hasPermission(actor, 'audit.view'), to: { name: 'manager', query: { section: 'audit' } } },
] as const

export const aiSettingsRoute = { name: 'manager-ai' } as const
export const aiAssignmentsRoute = { name: 'manager-ai-groups' } as const

export const managerSections = [
  ...workspaceSections,
  { id: 'ai', group: 'ai', icon: Cpu, label: 'managerAiModels', visible: canReadHostedAiConfig, to: aiSettingsRoute },
  { id: 'ai-groups', group: 'ai', icon: Route, label: 'workspaceAiGroupRoutes', visible: (actor: HostedAccount) => canReadHostedAiConfig(actor) && canBrowseGroups(actor), to: aiAssignmentsRoute },
  { id: 'tutor-skills', group: 'ai', icon: Sparkles, label: 'tutorSkillsTitle', visible: canReadHostedAiConfig, to: { name: 'manager-tutor-skills' } },
  { id: 'retention', group: 'data', icon: Clock, label: 'dataRetentionTitle', visible: isOwner, to: { name: 'manager-retention' } },
  { id: 'tutor-reports', group: 'data', icon: Flag, label: 'workspaceTutorReports', visible: isOwner, to: { name: 'manager-tutor-reports' } },
  { id: 'languages', group: 'site', icon: Languages, label: 'siteLanguagesTitle', visible: isOwner, to: { name: 'manager-languages' } },
] as const

/** Visible sections, grouped in navigation order. */
export function visibleManagerGroups(actor: HostedAccount) {
  return managerGroups
    .map(group => ({ ...group, sections: managerSections.filter(section => section.group === group.id && section.visible(actor)) }))
    .filter(group => group.sections.length)
}

export const learningPages = [
  { label: 'navGenerate', permission: 'generate.run', to: { name: 'generate' } },
  { label: 'navSearch', permission: 'search.view', to: { name: 'search' } },
] as const

export function canOpenLearningPage(account: NonNullable<HostedSession['account']>, page: typeof learningPages[number]) {
  return hasPermission(account, page.permission) && (page.to.name !== 'generate' || !!account.tutorModel)
}

export function currentManagerSection(requested: unknown, actor: HostedAccount) {
  return workspaceSections.find(section => section.id === requested)?.id ??
    workspaceSections.find(section => section.visible(actor))?.id ?? 'collections'
}

export function managerSectionForRoute(route: RouteLocationNormalizedLoaded, actor: HostedAccount) {
  if (route.meta.managerSection) return route.meta.managerSection
  if (route.name === 'manager') return currentManagerSection(route.query.section, actor)
  return managerSections.find(section => section.to.name === route.name)?.id
}
