import { defineStore } from 'pinia'
import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { hosted, type HostedAccount } from '@/api/hosted'

const sessionCheckTimeout = 10_000
const signInPath = 'testready-sign-in-path'

export const useHostedSession = defineStore('hosted-session', () => {
  const account = shallowRef<HostedAccount | null>()
  const changeCount = ref(0)
  const channel = new BroadcastChannel('testready-account')
  let request: { controller: AbortController; result: Promise<HostedAccount | null> } | undefined

  function refresh() {
    if (request) return request.result
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), sessionCheckTimeout)
    const result = hosted.session(controller.signal).then(({ account: actor }) => {
      if (controller.signal.aborted) return null
      if (actor !== null && (!actor || !Array.isArray(actor.permissions) || !Number.isFinite(actor.expiresAt))) {
        throw new Error('Invalid account session response')
      }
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

  function notifyChange() {
    channel.postMessage('changed')
  }

  async function signOut(signal: AbortSignal) {
    await hosted.signOut(signal)
    if (signal.aborted) return
    clear()
    notifyChange()
  }

  function rememberSignInPath(path: string) {
    try {
      sessionStorage.setItem(signInPath, path)
    } catch {
      // Sign-in can continue when browser storage is unavailable.
    }
  }

  function takeSignInPath() {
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

  return { account, changeCount, read, refresh, clear, notifyChange, signOut, rememberSignInPath, takeSignInPath }
})
