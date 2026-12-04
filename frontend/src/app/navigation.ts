import { canBrowseGroups, canManageContent, canReadHostedAiConfig, hasPermission, type HostedAccount } from '@testready/shared'
import type { RouteLocationNormalizedLoaded } from 'vue-router'

const workspaceSections = [
  { id: 'collections', label: 'managerCollections', visible: (actor: HostedAccount) => canManageContent(actor, 'content.read'), to: { name: 'manager', query: { section: 'collections' } } },
  { id: 'users', label: 'managerUsers', visible: (actor: HostedAccount) => hasPermission(actor, 'accounts.read'), to: { name: 'manager', query: { section: 'users' } } },
  { id: 'groups', label: 'managerGroups', visible: (actor: HostedAccount) => canBrowseGroups(actor), to: { name: 'manager', query: { section: 'groups' } } },
  { id: 'audit', label: 'managerAudit', visible: (actor: HostedAccount) => hasPermission(actor, 'audit.view'), to: { name: 'manager', query: { section: 'audit' } } },
] as const

export const aiSettingsRoute = { name: 'manager-ai' } as const
export const aiAssignmentsRoute = { name: 'manager-ai-groups' } as const

export const managerSections = [
  ...workspaceSections,
  { id: 'ai', label: 'mineAIConfig', visible: canReadHostedAiConfig, to: aiSettingsRoute },
  { id: 'ai-groups', label: 'workspaceAiGroupRoutes', visible: (actor: HostedAccount) => canReadHostedAiConfig(actor) && canBrowseGroups(actor), to: aiAssignmentsRoute },
  { id: 'ai-reports', label: 'workspaceTutorReports', visible: (actor: HostedAccount) => actor.role === 'owner', to: { name: 'manager-ai-reports' } },
] as const

export const learningPages = [
  { label: 'navGenerate', permission: 'generate.run', to: { name: 'generate' } },
  { label: 'navSearch', permission: 'search.view', to: { name: 'search' } },
] as const

export function currentManagerSection(requested: unknown, actor: HostedAccount) {
  return workspaceSections.find(section => section.id === requested)?.id ??
    workspaceSections.find(section => section.visible(actor))?.id ?? 'collections'
}

export function managerSectionForRoute(route: RouteLocationNormalizedLoaded, actor: HostedAccount) {
  if (route.name === 'manager') return currentManagerSection(route.query.section, actor)
  return managerSections.find(section => section.to.name === route.name)?.id
}
