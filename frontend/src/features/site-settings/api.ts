import type {
  LearnerGroup, SignInProviderInput, SignInProviderSettings, SiteLanguages, SiteLanguageSettings, SiteLimits, SiteRegistration, SiteSignInSettings,
} from '@testready/shared'
import { readWhole } from '@/app/paging'
import { hostedRequest, withQuery } from '@/app/http'
import { saveSessionSettings } from '@/app/session'

const providerPath = (id: string) => `/manager/site/sign-in/providers/${encodeURIComponent(id)}`

/** Owner-only site settings: its languages, its sign-in providers and how people join, and its limits and default quotas. */
export const siteSettingsApi = {
  languages: (signal: AbortSignal) => hostedRequest<SiteLanguageSettings>('/manager/site/languages', signal),
  saveLanguages: (languages: SiteLanguages, revision: number, signal: AbortSignal) =>
    saveSessionSettings<SiteLanguageSettings>('/manager/site/languages', signal, 'PUT', { ...languages, revision }),
  signIn: (signal: AbortSignal) => hostedRequest<SiteSignInSettings>('/manager/site/sign-in', signal),
  /** The learner groups a registered account can join, from the manager group directory. */
  groups: async (signal: AbortSignal) => {
    const { rows } = await readWhole((cursor, abort) =>
      hostedRequest<{ groups: LearnerGroup[]; nextCursor: string | null }>(withQuery('/manager/groups', { cursor }), abort),
    page => ({ rows: page.groups }), signal)
    return rows
  },
  saveSignIn: (signIn: SiteRegistration, revision: number, signal: AbortSignal) =>
    saveSessionSettings<SiteSignInSettings>('/manager/site/sign-in', signal, 'PUT', { ...signIn, revision }),
  saveProvider: (id: string, provider: SignInProviderInput, signal: AbortSignal) =>
    saveSessionSettings<SignInProviderSettings>(providerPath(id), signal, 'PUT', provider),
  removeProvider: (id: string, signal: AbortSignal) => saveSessionSettings<void>(providerPath(id), signal, 'DELETE'),
  limits: (signal: AbortSignal) => hostedRequest<SiteLimits>('/manager/site/limits', signal),
  saveLimits: (limits: SiteLimits, signal: AbortSignal) => saveSessionSettings<SiteLimits>('/manager/site/limits', signal, 'PUT', limits),
}
