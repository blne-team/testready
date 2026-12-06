import { computed, type Component } from 'vue'
import { useRoute, type RouteLocationRaw } from 'vue-router'
import { LayoutDashboard } from '@lucide/vue'
import { domainIcons } from '@/ui/domainIcons'
import { canLearn, hasPermission } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { canOpenLearningPage, learningPages, managerSections } from './navigation'
import { useHostedSession } from './session'

export interface SiteDestination {
  id: string
  label: MessageKey
  icon: Component
  to: RouteLocationRaw
  /** Path prefixes that belong to this destination, so it stays current on its subpages. */
  paths: readonly string[]
}

const learningIcons = { generate: domainIcons.generate, search: domainIcons.search } as const

/**
 * The site's top-level destinations for the signed-in account. Learner areas come first; staff reach the manager
 * workspace through one entry that opens the first section they can use. Practice records stay available after
 * practice access ends, so they are listed for every signed-in account.
 */
export function useSiteNavigation() {
  const route = useRoute()
  const session = useHostedSession()

  const learner = computed(() => {
    const account = session.account
    const items: SiteDestination[] = [{ id: 'exams', label: 'navExams', icon: domainIcons.exam, to: { name: 'exams' }, paths: ['/exams'] }]
    if (!account) return items
    if (canLearn(account, 'learning.read')) items.push({ id: 'learning', label: 'learningTitle', icon: domainIcons.learnings, to: { name: 'learning' }, paths: ['/learning'] })
    if (hasPermission(account, 'practice.view')) {
      items.push({ id: 'practice', label: 'savedPracticeTitle', icon: domainIcons.myPractice, to: { name: 'my-practice' }, paths: ['/my-practice'] })
    }
    items.push({ id: 'records', label: 'mineRecords', icon: domainIcons.practiceRecords, to: { name: 'practice-records' }, paths: ['/mine/records'] })
    for (const page of learningPages) {
      if (canOpenLearningPage(account, page)) {
        items.push({ id: page.to.name, label: page.label, icon: learningIcons[page.to.name], to: page.to, paths: ['/' + page.to.name] })
      }
    }
    return items
  })

  const manager = computed<SiteDestination | undefined>(() => {
    const account = session.account
    const section = account ? managerSections.find(entry => entry.visible(account)) : undefined
    return section && { id: 'manage', label: 'navManage', icon: LayoutDashboard, to: section.to, paths: ['/manager'] }
  })

  const isCurrent = (destination: SiteDestination) => {
    return destination.paths.some(path => route.path === path || route.path.startsWith(path + '/'))
  }

  return { learner, manager, isCurrent }
}
