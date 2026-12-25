import { defineStore } from 'pinia'
import { onScopeDispose, shallowRef, watch } from 'vue'
import { startAuthentication } from '@simplewebauthn/browser'
import { secondMs, type AccountSession } from '@testready/shared'
import { auth, HostedRequestError } from '../requests/http'

/** How long the session check may take before the page reports that the sign-in status could not be checked. */
const sessionCheckTimeout = 10 * secondMs

/**
 * Who is signed in to this browser, and the organizations they belong to (`GET /auth/session`). `account` is undefined
 * until the first check and null when nobody is. What they may do belongs to the organization they open
 * (`useOrganization`).
 */
export const useSession = defineStore('session', () => {
  const account = shallowRef<AccountSession['account']>()
  const memberships = shallowRef<AccountSession['memberships']>([])
  const providers = shallowRef<AccountSession['providers']>([])
  /** Who is signed in now, by id, or null for nobody: what one tab tells the others when that may have changed. */
  const channel = new BroadcastChannel('testready-account')
  let request: { controller: AbortController; result: Promise<AccountSession['account']> } | undefined

  function refresh(): Promise<AccountSession['account']> {
    if (request) return request.result
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), sessionCheckTimeout)
    const result = auth.session(controller.signal).then(session => {
      if (controller.signal.aborted) return null
      memberships.value = session.memberships
      providers.value = session.providers
      return account.value = session.account
    }).finally(() => {
      window.clearTimeout(timeout)
      if (request?.controller === controller) request = undefined
    })
    request = { controller, result }
    return result
  }

  const read = () => account.value === undefined ? refresh() : Promise.resolve(account.value)

  function clear() {
    request?.controller.abort()
    request = undefined
    account.value = null
    memberships.value = []
  }

  /** The Worker no longer knows this browser's session. */
  function handleDenied(error: unknown) {
    if (error instanceof HostedRequestError && error.status === 401) clear()
  }

  /** Tells the other tabs who is signed in now. */
  const notifyChange = () => channel.postMessage(account.value?.id ?? null)

  /** Signs in with a passkey the browser offers for this site. A dismissed prompt rejects with the browser's `NotAllowedError`. */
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
    clear()
    try {
      await refresh()
    } finally {
      notifyChange()
    }
  }

  async function signOut(signal: AbortSignal) {
    await auth.signOut(signal)
    if (signal.aborted) return
    clear()
    notifyChange()
  }

  // The same person signed in again keeps what they have open here, unsaved edits too. For anyone else this tab starts over.
  channel.addEventListener('message', ({ data }) => {
    if (data !== account.value?.id) clear()
    void refresh().catch(() => {})
  })

  watch(account, (person, _previous, cleanup) => {
    if (!person) return
    const timer = window.setTimeout(clear, Math.max(0, person.expiresAt - Date.now()))
    cleanup(() => window.clearTimeout(timer))
  })

  onScopeDispose(() => {
    clear()
    channel.close()
  })

  return { account, memberships, providers, handleDenied, read, refresh, clear, notifyChange, signIn, signedIn, signOut }
})
