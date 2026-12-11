import { useHostedSession } from './session'
import { usePasskeyTask } from './passkeys'

/**
 * Signs in on the current page with a passkey. `message` reports a failure; `notice` calmly reports a prompt the person
 * dismissed, which is also how browsers answer when they hold no passkey for this site.
 */
export function useSignIn() {
  const session = useHostedSession()
  const { busy, message, notice, run } = usePasskeyTask()
  const signIn = () => run(signal => session.signIn(signal), 'signInFailed', 'signInCancelled')
  return { busy, message, notice, signIn }
}
