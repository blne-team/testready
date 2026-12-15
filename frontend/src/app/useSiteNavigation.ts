import { computed, type Component } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import { LayoutDashboard } from '@lucide/vue'
import { domainIcons } from '@/ui/domainIcons'
import type { TextKey } from '@/i18n/messages'
import { managerAccess } from './navigation'
import { pageAccess } from './pageAccess'
import { useHostedSession } from './session'

export interface SiteDestination {
  id: string
  label: TextKey
  icon: Component
  to: RouteLocationRaw
  /** Path prefixes that belong to this destination, so it stays current on its subpages. */
  paths: readonly string[]
}

/** The learner destinations in navigation order; each is listed for an account its route admits. */
const learnerDestinations: readonly SiteDestination[] = [
  { id: 'exams', label: 'navExams', icon: domainIcons.exam, to: { name: 'exams' }, paths: ['/exams'] },
  { id: 'learning', label: 'learningTitle', icon: domainIcons.learnings, to: { name: 'learning' }, paths: ['/learning'] },
  { id: 'practice', label: 'savedPracticeTitle', icon: domainIcons.myPractice, to: { name: 'my-practice' }, paths: ['/my-practice'] },
  { id: 'records', label: 'mineRecords', icon: domainIcons.practiceRecords, to: { name: 'practice-records' }, paths: ['/mine/records'] },
  { id: 'generate', label: 'navGenerate', icon: domainIcons.generate, to: { name: 'generate' }, paths: ['/generate'] },
  { id: 'search', label: 'navSearch', icon: domainIcons.search, to: { name: 'search' }, paths: ['/search'] },
]

/**
 * The site's top-level destinations. Signed-out visitors see the exams, which ask them to sign in; a signed-in account
 * sees each learner area its route admits (`pageAccess`), and staff reach the manager workspace through one entry that
 * opens the first section they can use.
 */
export function useSiteNavigation() {
  const route = useRoute()
  const router = useRouter()
  const session = useHostedSession()

  const learner = computed(() => {
    const account = session.account
    if (!account) return learnerDestinations.slice(0, 1)
    return learnerDestinations.filter(destination => pageAccess(router.resolve(destination.to), account) === 'open')
  })

  const manager = computed<SiteDestination | undefined>(() => {
    const account = session.account
    return account && managerAccess(account) ? { id: 'manage', label: 'navManage', icon: LayoutDashboard, to: { name: 'manager' }, paths: ['/manager'] } : undefined
  })

  const isCurrent = (destination: SiteDestination) => {
    return destination.paths.some(path => route.path === path || route.path.startsWith(path + '/'))
  }

  return { learner, manager, isCurrent }
}
