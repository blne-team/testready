import { useRoute } from 'vue-router'
import { useHostedSession } from './session'
import { useRequestTask } from './useRequestTask'

/** Starts sign-in and returns to the current page afterwards. */
export function useSignIn() {
  const route = useRoute()
  const session = useHostedSession()
  const { busy, message, run } = useRequestTask()
  const signIn = () => run(signal => session.signIn(route.fullPath, signal), 'savedSignInFailed')
  return { busy, message, signIn }
}
