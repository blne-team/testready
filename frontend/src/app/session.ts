import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18nStore } from '@/i18n/store'
import type { HostedSession } from '@testready/shared'
import { auth, HostedRequestError } from './http'

const sessionCheckTimeout = 10_000
const signInPath = 'testready-sign-in-path'

/**
 * The signed-in account, read from `GET /auth/session`. The same response carries the site's language setting, which
 * applies to signed-out visitors too, so the language picker needs no request of its own.
 */
export const useHostedSession = defineStore('hosted-session', () => {
  const i18n = useI18nStore()
  const account = shallowRef<HostedSession['account']>()
  const grantsKey = computed(() => {
    const actor = account.value
    return actor && JSON.stringify([actor.id, actor.role, actor.permissions, actor.groupDelegations, actor.collectionDelegations])
  })
  const signInFailed = ref(false)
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

  function notifyChange() {
    channel.postMessage('changed')
  }

  /** Starts sign-in and returns to `path` afterwards. */
  async function signIn(path: string, signal: AbortSignal) {
    const { url } = await auth.signIn(signal)
    if (signal.aborted) return
    try {
      sessionStorage.setItem(signInPath, path)
    } catch {
      // Sign-in can continue when browser storage is unavailable.
    }
    window.location.assign(url)
  }

  async function signOut(signal: AbortSignal) {
    await auth.signOut(signal)
    if (signal.aborted) return
    clear()
    notifyChange()
  }

  function finishSignIn(result: unknown) {
    signInFailed.value = result !== 'success'
    if (!signInFailed.value) notifyChange()
    try {
      const path = sessionStorage.getItem(signInPath)
      sessionStorage.removeItem(signInPath)
      return path
    } catch {
      return null
    }
  }

  channel.addEventListener('message', () => {
    clear()
    void refresh().catch(() => {})
    changeCount.value++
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

  return { account, grantsKey, handleDenied, changeCount, read, refresh, clear, notifyChange, signIn, signOut, finishSignIn, signInFailed }
})
