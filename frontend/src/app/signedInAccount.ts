import { computed } from 'vue'
import { useHostedSession } from './session'

/**
 * The signed-in account, for a page that renders only behind a gate that waits for one (the staff workspace or the
 * learning area). The gate remounts the page when the account or its grants change.
 */
export function useSignedInAccount() {
  const session = useHostedSession()
  return computed(() => session.account!)
}
