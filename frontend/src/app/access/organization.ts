import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'
import { useQueryCache } from '@pinia/colada'
import type { OrganizationLanguages, OrganizationSession, Permission } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { apiUrl, followEvents, hostedRequest, putStoredFile } from '../requests/http'
import { useSession } from './session'

/** Why an organization is not open: nobody is signed in, or the person is not an active member of it. */
export type OrganizationRefusal = 'signed-out' | 'not-a-member' | 'suspended'

/**
 * The organization in the address, as its member sees it (`GET /orgs/:organization/session`): who they are there and
 * what they may do. One organization is open at a time, and every call its pages make is a call to it (`inOrganization`).
 */
export const useOrganization = defineStore('organization', () => {
  const session = useSession()
  const i18n = useI18nStore()
  const queries = useQueryCache()
  const current = shallowRef<OrganizationSession>()
  let opening: { slug: string; controller: AbortController; result: Promise<OrganizationRefusal | null> } | undefined

  async function read(slug: string, signal: AbortSignal): Promise<OrganizationRefusal | null> {
    if (!await session.read()) return 'signed-out'
    const membership = session.memberships.find(({ organization }) => organization.slug === slug)
    if (!membership) return 'not-a-member'
    if (membership.status !== 'active') return 'suspended'
    const opened = await hostedRequest<OrganizationSession>(`/orgs/${membership.organization.id}/session`, signal)
    signal.throwIfAborted()
    i18n.applyLanguages(opened.languages)
    current.value = opened
    return null
  }

  /** Leaves the organization, or stops opening one. What its pages read goes too. */
  function leave() {
    for (const entry of queries.getEntries({ key: ['organization'] })) {
      queries.cancel(entry)
      queries.remove(entry)
    }
    opening?.controller.abort()
    opening = undefined
    current.value = undefined
  }

  /** Opens the organization `slug` names, unless it is open; why it cannot be when it is not theirs. */
  function open(slug: string): Promise<OrganizationRefusal | null> {
    if (current.value?.organization.slug === slug) return Promise.resolve(null)
    if (opening?.slug === slug) return opening.result
    leave()
    const controller = new AbortController()
    const result = read(slug, controller.signal).finally(() => { if (opening?.controller === controller) opening = undefined })
    opening = { slug, controller, result }
    return result
  }

  function close() {
    leave()
    i18n.applyLanguages()
  }

  // What someone may do ends with their session, also what was still being asked for them. Learning who they are ends nothing.
  watch(() => session.account?.id, (_now, before) => { if (before !== undefined) close() }, { flush: 'sync' })

  const somewhere = computed(() => new Set(current.value?.heldSomewhere))
  /** Whether the member holds `permission` anywhere here: enough to offer a page. What they may do with a record, the record says (`can`). */
  const may = (permission: Permission) => somewhere.value.has(permission)

  /** So many requests for access wait for the person, or at least so many unless they are `all`. */
  function countRequests(waiting: number, all: boolean) {
    if (current.value) current.value = { ...current.value, accessRequests: all ? waiting : Math.max(waiting, current.value.accessRequests) }
  }

  /** Its staff changed the languages it offers. */
  function setLanguages(languages: OrganizationLanguages) {
    if (current.value) current.value = { ...current.value, languages }
    i18n.applyLanguages(languages)
  }

  /** The member turned keeping copies of their conversations for review on or off. */
  function setSaveConversations(saveConversations: boolean) {
    if (current.value) current.value = { ...current.value, member: { ...current.value.member, saveConversations } }
  }

  return { current, open, close, may, countRequests, setLanguages, setSaveConversations }
})

/** The path of `path` in the open organization. Only its pages need one, and they are shown once it is open. */
export function inOrganization(path: string) {
  const open = useOrganization().current
  if (!open) throw new Error('No organization is open')
  return `/orgs/${open.organization.id}${path}`
}

/**
 * The calls an `api.ts` makes to the open organization besides those `about` keeps (`data.ts`): a read a page works in or makes a
 * record of, events as they come, and the bytes of a file, which nothing shows until a save names it.
 */
export const orgUrl = (path: string) => apiUrl(inOrganization(path))
export const orgRead = <T>(path: string, signal: AbortSignal) => hostedRequest<T>(inOrganization(path), signal)
export const orgEvents = <Event>(path: string, signal: AbortSignal, on: (event: Event) => void, payload?: unknown) => followEvents<Event>(inOrganization(path), signal, on, payload)
export const orgFile = <T>(path: string, file: Blob, signal: AbortSignal) => putStoredFile<T>(inOrganization(path), file, signal)
