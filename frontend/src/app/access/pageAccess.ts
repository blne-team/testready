import { computed, shallowRef, watch } from 'vue'
import { createSharedComposable } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { useOrganization, type OrganizationRefusal } from './organization'
import { useSession } from './session'
import { useRequestTask } from '../requests/useRequestTask'

/** Whether the person may use the current page: open, or why not. `checking` and `failed` are of the check itself. */
export type PageAccessState = 'open' | 'checking' | 'failed' | 'denied' | OrganizationRefusal

/**
 * The current page's access, in the one order that applies to every page: whom the page is for (`meta.for`), then, in an
 * organization, whether it is open to the person, then what the page needs (`meta.needs`).
 */
export const usePageAccess = createSharedComposable(() => {
  const route = useRoute()
  const session = useSession()
  const organization = useOrganization()
  const refusal = shallowRef<OrganizationRefusal | null>(null)
  const { message, run, cancel } = useRequestTask()
  const slug = computed(() => route.meta.for === 'member' ? String(route.params.organization) : null)

  function check() {
    cancel()
    return run(async signal => {
      const found = slug.value === null ? (await session.read(), null) : await organization.open(slug.value)
      if (!signal.aborted) refusal.value = found
    }, 'workspaceSessionError')
  }
  watch([slug, () => session.account?.id], check, { immediate: true })

  const state = computed<PageAccessState>(() => {
    const { for: whom = 'anyone', needs = [] } = route.meta
    if (whom === 'anyone') return 'open'
    if (message.value) return 'failed'
    if (session.account === undefined) return 'checking'
    if (session.account === null) return 'signed-out'
    if (whom === 'account') return 'open'
    if (whom === 'operator') return session.account.operator ? 'open' : 'denied'
    if (organization.current?.organization.slug !== slug.value) return refusal.value ?? 'checking'
    return !needs.length || needs.some(organization.may) ? 'open' : 'denied'
  })

  return { state, message, retry: check }
})
