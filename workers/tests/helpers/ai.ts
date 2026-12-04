import { newId } from '@testready/shared'
import { json, manage } from './api'
import { providerEndpoint, staffApiKey } from './model-provider'

/** The hosted AI configuration as staff see it. */
export const aiConfiguration = async (cookie: string) => json(await manage(cookie, '/ai'))

export const saveProfile = (cookie: string, body: object) => manage(cookie, '/ai', 'PUT', body)

/** A profile for the OpenAI-compatible provider double, with a new stored credential, based on `configuration`. */
export function providerProfile(configuration: { settings: object; revision: number }, overrides: object = {}) {
  return {
    ...configuration.settings, revision: configuration.revision,
    profileId: newId(), name: 'Primary profile', makeDefault: true,
    provider: 'openai-compatible', endpoint: providerEndpoint, model: 'test-model',
    newCredential: { name: 'Staff key', apiKey: staffApiKey },
    maxTokens: 32000, temperature: null, topP: 0.9, reasoningEffort: 'low',
    ...overrides,
  }
}

/** Makes the OpenAI-compatible provider double the default model for every AI feature. */
export async function useModelProvider(ownerCookie: string, overrides: object = {}) {
  const profile = providerProfile(await aiConfiguration(ownerCookie), overrides)
  return { profile, configuration: await json(await saveProfile(ownerCookie, profile)) }
}
