import { hostedAiProviders, type AiConfiguration, type AiCredential, type AiProvider } from '@testready/shared'
import type { useI18nStore } from '@/i18n/store'
import { mediaLabels } from '@/app/content/mediaLabels'

export const providerName = (i18n: ReturnType<typeof useI18nStore>, provider: AiProvider) =>
  hostedAiProviders[provider].baseURL ? hostedAiProviders[provider].name : i18n.t(provider === 'pi-image' ? 'aiProviderImages' : 'aiProviderOther')

/** How a key's address reads: the name of the provider whose own it is, else its host. */
export const addressName = (endpoint: string) => Object.values(hostedAiProviders).find(provider => provider.baseURL === endpoint)?.name ?? new URL(endpoint).hostname

/** A name for a new key at `endpoint` that none there has. */
export function freeKeyName({ credentials }: AiConfiguration, endpoint: string) {
  const [name, taken] = [addressName(endpoint), new Set(credentials.filter(key => key.endpoint === endpoint).map(key => key.name))]
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name} ${n}`
    if (!taken.has(candidate)) return candidate
  }
}

/** What uses a key, by name: models, and speech, transcripts or pictures. */
export const usesOf = (i18n: ReturnType<typeof useI18nStore>, ai: AiConfiguration, { id }: AiCredential) => [
  ...ai.profiles.filter(profile => profile.credentialId === id).map(profile => profile.name),
  ...ai.media.filter(setting => setting.credentialId === id).map(setting => i18n.t(mediaLabels[setting.capability])),
]
