import { computed } from 'vue'
import { createSharedComposable } from '@vueuse/core'
import { useRoute, type RouteLocationNormalized } from 'vue-router'
import type { HostedSession } from '@testready/shared'
import { useHostedSession } from './session'
import { useRequestTask } from './useRequestTask'

/** Whether an account may use a page: open, or why not. */
export type PageAccessState = 'open' | 'signed-out' | 'denied' | 'needs-model'

/**
 * Decides a route for an account from its `meta.access` (anyone opens a page without one) and, for a page that writes
 * with the account's AI model (`meta.requiresModel`), whether the account has one.
 */
export function pageAccess(route: Pick<RouteLocationNormalized, 'meta'>, account: HostedSession['account']): PageAccessState {
  const { access, requiresModel } = route.meta
  if (!access) return 'open'
  if (!account) return 'signed-out'
  if (!access(account)) return 'denied'
  return requiresModel && !account.tutorModel ? 'needs-model' : 'open'
}

/**
 * The current page's access for the signed-in account, while the session is still being checked (`checking`) or after
 * the check failed (`failed`, with `retry`). The shell's gate shows the page only once this is `open`.
 */
export const usePageAccess = createSharedComposable(() => {
  const route = useRoute()
  const session = useHostedSession()
  const { busy, message, run } = useRequestTask()

  function check(refresh = false) {
    return run(async () => {
      await (refresh ? session.refresh() : session.read())
    }, 'workspaceSessionError')
  }

  const state = computed<PageAccessState | 'checking' | 'failed'>(() => {
    if (!route.meta.access) return 'open'
    if (session.account === undefined) return message.value ? 'failed' : 'checking'
    return pageAccess(route, session.account)
  })

  void check()
  return { state, busy, message, retry: () => check(true) }
})
