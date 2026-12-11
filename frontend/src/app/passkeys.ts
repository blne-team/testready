import { ref } from 'vue'
import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import type { MessageKey } from '@/i18n/messages'
import { useRequestTask } from './useRequestTask'

/**
 * `useRequestTask` for a request that asks the browser for a passkey. A browser without passkey support fails at once with
 * its own message; a prompt the person dismissed (or that found no passkey for this site, which browsers report the same
 * way) sets the calm `notice` instead of an error; an authenticator that already holds a passkey for the account says so.
 */
export function usePasskeyTask() {
  const task = useRequestTask()
  const notice = ref<MessageKey | null>(null)

  function run(work: (signal: AbortSignal) => Promise<void>, fallback: MessageKey, cancelled: MessageKey = 'passkeyCancelled') {
    notice.value = null
    if (!browserSupportsWebAuthn()) {
      task.message.value = 'passkeyUnsupported'
      return Promise.resolve()
    }
    return task.run(async signal => {
      try {
        await work(signal)
      } catch (error) {
        if (!(error instanceof Error) || signal.aborted) throw error
        if (error.name === 'NotAllowedError' || error.name === 'AbortError') notice.value = cancelled
        else if (error.name === 'InvalidStateError') task.message.value = 'passkeyAlreadyRegistered'
        else throw error
      }
    }, fallback)
  }

  return { ...task, notice, run }
}
