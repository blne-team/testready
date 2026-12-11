import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { startAuthentication } from '@simplewebauthn/browser'
import { useI18nStore } from '@/i18n/store'
import type { HostedSession, HostedSite } from '@testready/shared'
import { auth, HostedRequestError } from './http'

const sessionCheckTimeout = 10_000

/**
 * The signed-in account, read from `GET /auth/session`. The same response carries the site's language setting and how
 * people sign in and join (the external providers it offers and whether they can register with them), which apply to
 * signed-out visitors too, so neither needs a request of its own.
 */
export const useHostedSession = defineStore('hosted-session', () => {
  const i18n = useI18nStore()
  const account = shallowRef<HostedSession['account']>()
  const siteSignIn = shallowRef<HostedSite['signIn']>({ registration: false, allowedDomains: [], providers: [] })
  const grantsKey = computed(() => {
    const actor = account.value
    return actor && JSON.stringify([actor.id, actor.role, actor.permissions, actor.groupDelegations, actor.collectionDelegations])
  })
  const changeCount = ref(0)
  const channel = new BroadcastChannel('testready-account')
  let request: { controller: AbortController; result: Promise<HostedSession['account']> } | undefined

  function refresh() {
    if (request) return request.result
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), sessionCheckTimeout)
    const result = auth.session(controller.signal).then(({ account: actor, site }) => {
      if (controller.signal.aborted) return null
      i18n.applySiteLanguages(site.languages)
      siteSignIn.value = site.signIn
      account.value = actor
      return actor
    }).finally(() => {
      window.clearTimeout(timeout)
      if (request?.controller === controller) request = undefined
    })
    request = { controller, result }
    return result
  }

  function read() {
    if (request) return request.result
    return account.value === undefined ? refresh() : Promise.resolve(account.value)
  }

  function clear() {
    request?.controller.abort()
    request = undefined
    account.value = null
  }

  function handleDenied(error: unknown) {
    if (!(error instanceof HostedRequestError)) return
    if (error.status === 401) clear()
    if (error.status === 403) void refresh().catch(() => {})
  }

  /** Adopts sign-in settings the owner just saved, so this browser's sign-in buttons follow them without a request. */
  function applySiteSignIn(signIn: HostedSite['signIn']) {
    siteSignIn.value = signIn
  }

  /** Tells the other tabs that the account signed in to this browser changed. */
  function notifyChange() {
    channel.postMessage('changed')
  }

  /** Reads the account again after it changed in this browser or another tab, so every page keyed to it starts over. */
  function reload() {
    clear()
    changeCount.value++
    return refresh()
  }

  /**
   * Signs in on the page with a passkey the browser offers for this site; no account is named first. A dismissed prompt
   * rejects with the browser's `NotAllowedError`.
   */
  async function signIn(signal: AbortSignal) {
    const optionsJSON = await auth.passkeyOptions(signal)
    if (signal.aborted) return
    const credential = await startAuthentication({ optionsJSON })
    if (signal.aborted) return
    await auth.signIn(credential, signal)
    if (!signal.aborted) await signedIn()
  }

  /** Adopts the session the Worker just set in this browser (a sign-in or a claimed link) and tells the other tabs. */
  async function signedIn() {
    notifyChange()
    await reload()
  }

  async function signOut(signal: AbortSignal) {
    await auth.signOut(signal)
    if (signal.aborted) return
    clear()
    notifyChange()
  }

  channel.addEventListener('message', () => void reload().catch(() => {}))

  watch(account, (actor, _previous, cleanup) => {
    if (!actor) return
    const timer = window.setTimeout(clear, Math.max(0, actor.expiresAt - Date.now()))
    cleanup(() => window.clearTimeout(timer))
  })

  onScopeDispose(() => {
    clear()
    channel.close()
  })

  return { account, siteSignIn, applySiteSignIn, grantsKey, handleDenied, changeCount, read, refresh, clear, notifyChange, signIn, signedIn, signOut }
})
