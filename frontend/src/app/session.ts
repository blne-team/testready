import { toast } from 'vue-sonner'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { startAuthentication } from '@simplewebauthn/browser'
import { useI18nStore } from '@/i18n/store'
import { aiTraceRetentionLimits, secondMs, siteLimitDefaults, type HostedSession, type HostedSite } from '@testready/shared'
import { auth, hostedRequest, HostedRequestError } from './http'

/** How long the session check may take before the page reports that the sign-in status could not be checked. */
const sessionCheckTimeout = 10 * secondMs

/**
 * The signed-in account, read from `GET /auth/session`. The same response carries the site's settings: its language
 * setting, how people sign in and join (the external providers it offers and whether they can register with them), which
 * apply to signed-out visitors too, its AI (the media capabilities the deployment configures and how long it keeps
 * tutor run records) and the largest file anyone uploads, so none needs a request of its own.
 */
export const useHostedSession = defineStore('hosted-session', () => {
  const i18n = useI18nStore()
  const account = shallowRef<HostedSession['account']>()
  const siteSignIn = shallowRef<HostedSite['signIn']>({ registration: false, allowedDomains: [], providers: [] })
  const siteAi = shallowRef<HostedSite['ai']>({ capabilities: [], traceRetentionDays: aiTraceRetentionLimits.defaultDays })
  const siteLimits = shallowRef<HostedSite['limits']>({ uploadBytes: siteLimitDefaults.uploadBytes })
  /** The longest written answer the account may send, its quota; none is sent signed out. */
  const answerChars = computed(() => account.value?.quotas.answerChars)
  const grantsKey = computed(() => {
    const actor = account.value
    return actor && JSON.stringify([actor.id, actor.role, actor.permissions, actor.groupDelegations, actor.collectionDelegations])
  })
  const channel = new BroadcastChannel('testready-account')
  let request: { controller: AbortController; result: Promise<HostedSession['account']> } | undefined

  async function refresh(afterSave = false): Promise<HostedSession['account']> {
    if (request) {
      if (!afterSave) return request.result
      // A read started before the save may still return the old settings.
      await request.result.catch(() => {})
      return refresh()
    }
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), sessionCheckTimeout)
    const result = auth.session(controller.signal).then(({ account: actor, site }) => {
      if (controller.signal.aborted) return null
      i18n.applySiteLanguages(site.languages)
      siteSignIn.value = site.signIn
      siteAi.value = site.ai
      siteLimits.value = site.limits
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

  /** Other tabs refresh settings in place. Only a change of identity clears the account first. */
  function notifyChange(change: 'changed' | 'settings' = 'changed') {
    channel.postMessage(change)
  }

  /** Reads the account again after it changed in this browser or another tab; pages keyed to its grants start over. */
  function reload() {
    clear()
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

  channel.addEventListener('message', ({ data }) => {
    void (data === 'settings' ? refresh(true) : reload()).catch(() => {})
  })

  watch(account, (actor, _previous, cleanup) => {
    if (!actor) return
    const timer = window.setTimeout(clear, Math.max(0, actor.expiresAt - Date.now()))
    cleanup(() => window.clearTimeout(timer))
  })

  onScopeDispose(() => {
    clear()
    channel.close()
  })

  return { account, siteSignIn, siteAi, siteLimits, answerChars, grantsKey, handleDenied, read, refresh, clear, notifyChange, signIn, signedIn, signOut }
})

/** Writes settings carried by the session. A failed re-read must not make the editor retry a committed write. */
export async function saveSessionSettings<T>(path: string, signal: AbortSignal, method: 'PUT' | 'DELETE', body?: unknown) {
  const session = useHostedSession()
  const saved = await hostedRequest<T>(path, signal, method, body)
  session.notifyChange('settings')
  await session.refresh(true).catch(() => toast.error(useI18nStore().t('workspaceSessionError')))
  return saved
}
