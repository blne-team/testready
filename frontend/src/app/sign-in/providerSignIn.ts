import { providerSignInLimits, type ProviderSignInStart } from '@testready/shared'
import { auth } from '../requests/http'
import { useRequestTask } from '../requests/useRequestTask'

/**
 * Sends the browser to an external provider's sign-in page: to sign in, to claim a one-time link or to link the provider
 * account in Settings. The provider brings the browser back to `/#/signed-in`, which returns to `returnTo`, or to the
 * start page when that path is longer than the Worker accepts. A start that fails leaves its `failure` and `message`.
 */
export function useProviderSignIn() {
  const task = useRequestTask()

  function start(input: ProviderSignInStart) {
    const returnTo = input.returnTo.length <= providerSignInLimits.returnPathChars ? input.returnTo : '/'
    return task.run(async signal => {
      const { url } = await auth.providerStart({ ...input, returnTo }, signal)
      if (!signal.aborted) window.location.assign(url)
    }, 'providerStartError')
  }

  return { ...task, start }
}
