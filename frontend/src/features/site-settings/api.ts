import type {
  SignInProviderInput, SignInProviderSettings, SiteLanguages, SiteLanguageSettings, SiteRegistration, SiteSignInSettings,
} from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** Owner-only site settings: its languages, its sign-in providers and how people join. */
export function siteSettingsApi(signal: AbortSignal) {
  return {
    languages: () => hostedRequest<SiteLanguageSettings>('/manager/site/languages', signal),
    saveLanguages: (languages: SiteLanguages, revision: number) =>
      hostedRequest<SiteLanguageSettings>('/manager/site/languages', signal, 'PUT', { ...languages, revision }),
    signIn: () => hostedRequest<SiteSignInSettings>('/manager/site/sign-in', signal),
    saveSignIn: (signIn: SiteRegistration, revision: number) =>
      hostedRequest<SiteSignInSettings>('/manager/site/sign-in', signal, 'PUT', { ...signIn, revision }),
    saveProvider: (id: string, provider: SignInProviderInput) =>
      hostedRequest<SignInProviderSettings>(`/manager/site/sign-in/providers/${encodeURIComponent(id)}`, signal, 'PUT', provider),
    removeProvider: (id: string) => hostedRequest<void>(`/manager/site/sign-in/providers/${encodeURIComponent(id)}`, signal, 'DELETE'),
  }
}
