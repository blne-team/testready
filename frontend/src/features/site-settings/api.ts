import type { SiteLanguages, SiteLanguageSettings } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** Owner-only site presentation settings. */
export function siteSettingsApi(signal: AbortSignal) {
  return {
    languages: () => hostedRequest<SiteLanguageSettings>('/manager/site/languages', signal),
    saveLanguages: (languages: SiteLanguages, revision: number) =>
      hostedRequest<SiteLanguageSettings>('/manager/site/languages', signal, 'PUT', { ...languages, revision }),
  }
}
