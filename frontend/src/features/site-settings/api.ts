import type { SignInProviderInput, SignInProviderSettings } from '@testready/shared'
import { saveSessionSettings } from '@/app/session'

const providerPath = (id: string) => `/manager/site/sign-in/providers/${encodeURIComponent(id)}`

/** The sign-in providers the platform offers. */
export const siteSettingsApi = {
  saveProvider: (id: string, provider: SignInProviderInput, signal: AbortSignal) =>
    saveSessionSettings<SignInProviderSettings>(providerPath(id), signal, 'PUT', provider),
  removeProvider: (id: string, signal: AbortSignal) => saveSessionSettings<void>(providerPath(id), signal, 'DELETE'),
}
