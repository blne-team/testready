import { hostedAiProviders, type AiProvider } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

export const providerName = (provider: AiProvider) =>
  provider === 'openai-compatible' ? useI18nStore().t('workspaceAiOpenAiCompatible') : hostedAiProviders[provider].name

/** How a key's endpoint reads: the name of the provider whose API root it is, else the address itself. */
export const aiEndpointLabel = (endpoint: string) =>
  Object.values(hostedAiProviders).find(provider => provider.baseURL === endpoint)?.name ?? endpoint
