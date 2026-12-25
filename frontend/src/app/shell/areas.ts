import type { Component } from 'vue'
import { permissionsOfStaffPages, settingsPermissions, type Permission } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { domainIcons } from '@/ui/domainIcons'

/**
 * What an organization's site is made of (design/platform/pages.md): people come to learn, to teach or to manage, and
 * each area lists its pages. A page names the permissions that open it, any one of them held anywhere in the
 * organization, and the shell offers and admits by that alone.
 */
export interface AreaPage {
  /** The route's name, which also names the page. */
  route: string
  label: TextKey
  icon: Component
  /** Any of these opens it; none means every member. */
  needs: readonly Permission[]
  /** What waits there for the person, which the sidebar counts (`OrganizationSession`). */
  waiting?: 'accessRequests'
}
export interface Area { id: string; label: TextKey; pages: readonly AreaPage[] }

// What is free takes no more than knowing of it, so that opens the pages too; each item then says whether it opens.
const practises = ['practice.view', 'content.discover'] as const satisfies readonly Permission[]
const studies = ['learning.view', ...practises] as const satisfies readonly Permission[]

const learn = {
  id: 'learn', label: 'areaLearn', pages: [
    { route: 'home', label: 'navHome', icon: domainIcons.home, needs: [] },
    { route: 'explore', label: 'navExplore', icon: domainIcons.explore, needs: studies },
    { route: 'practice', label: 'savedPracticeTitle', icon: domainIcons.myPractice, needs: practises },
    { route: 'exams', label: 'navExams', icon: domainIcons.exam, needs: practises },
    // One's own records outlast the right to practise.
    { route: 'records', label: 'learningRecords', icon: domainIcons.practiceRecords, needs: [] },
  ],
} as const satisfies Area

const teach = {
  id: 'teach', label: 'areaTeach', pages: [
    { route: 'teaching', label: 'teachCourses', icon: domainIcons.collection, needs: ['content.read', 'content.audience.write'] },
  ],
} as const satisfies Area

const manage = {
  id: 'manage', label: 'areaManage', pages: [
    { route: 'people', label: 'navPeople', icon: domainIcons.accounts, needs: ['members.read'] },
    { route: 'groups', label: 'navGroups', icon: domainIcons.group, needs: ['groups.read'] },
    { route: 'roles', label: 'navRoles', icon: domainIcons.role, needs: ['access.read', 'roles.manage'] },
    { route: 'requests', label: 'navRequests', icon: domainIcons.request, needs: permissionsOfStaffPages.requests, waiting: 'accessRequests' },
    { route: 'ai', label: 'aiTitle', icon: domainIcons.modelProfile, needs: ['ai.config.read'] },
    { route: 'organization-settings', label: 'settingsTitle', icon: domainIcons.organizationSettings, needs: [...new Set(Object.values(settingsPermissions))] },
  ],
} as const satisfies Area

export const areas: readonly Area[] = [learn, teach, manage]

const pages = new Map(areas.flatMap(area => area.pages.map(page => [page.route, page])))
/** What opens the page `route`, as its area lists it. */
export function pageNeeds(route: (typeof learn.pages | typeof teach.pages | typeof manage.pages)[number]['route']): readonly Permission[] {
  return pages.get(route)!.needs
}
