import { watch } from 'vue'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { useHostedSession } from './session'
import { usePasskeyTask } from './passkeys'

/**
 * Signs in on the current page with a passkey. Wherever sign-in starts (the header or a page's sign-in options), its
 * outcome shows the same way, as a toast: an error for a failure, and calmly a prompt the person dismissed, which is also
 * how browsers answer when they hold no passkey for this site.
 */
export function useSignIn() {
  const i18n = useI18nStore()
  const session = useHostedSession()
  const { busy, message, notice, run } = usePasskeyTask()
  watch(message, key => key && toast.error(i18n.t(key)))
  watch(notice, key => key && toast.info(i18n.t(key)))
  const signIn = () => run(signal => session.signIn(signal), 'signInFailed', 'signInCancelled')
  return { busy, signIn }
}
