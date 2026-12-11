import { env } from 'cloudflare:workers'
import { HostedAiCredentials } from '../../src/ai/credentials'
import { newId } from '@testready/shared'
import { json, manage } from './api'
import { providerEndpoint, staffApiKey } from './model-provider'
import { unique } from './fixtures'

/** The hosted AI configuration as staff see it. */
export const aiConfiguration = async (cookie: string) => json(await manage(cookie, '/ai'))

export const saveProfile = (cookie: string, body: object) => manage(cookie, '/ai', 'PUT', body)

/** A profile for the OpenAI-compatible provider double, with a new stored credential, based on `configuration`. */
export function providerProfile(configuration: { revision: number }, overrides: object = {}) {
  return {
    timeoutSeconds: 15, retries: 0, revision: configuration.revision,
    profileId: newId(), name: unique('Primary profile'), makeDefault: true,
    provider: 'openai-compatible', endpoint: providerEndpoint, model: 'test-model',
    newCredential: { name: unique('Staff key'), apiKey: staffApiKey },
    maxTokens: 32000, temperature: null, topP: 0.9, reasoningEffort: 'low',
    ...overrides,
  }
}

/** Makes the OpenAI-compatible provider double the default model for every AI feature. */
export async function useModelProvider(ownerCookie: string, overrides: object = {}) {
  const profile = providerProfile(await aiConfiguration(ownerCookie), overrides)
  return { profile, configuration: await json(await saveProfile(ownerCookie, profile)) }
}


/** The default profile's settings and name, as an editor sends them back in a save. */
export function defaultProfile(configuration: { defaultProfileId: string; profiles: { id: string }[] }): any {
  const { id: _id, assigned: _assigned, ...settings } = configuration.profiles.find(profile => profile.id === configuration.defaultProfileId) as any
  return settings
}

/** A configured site fixture for tests that are about other features. */
export async function seedModelProfile(model = 'classroom-model', provider = 'openai-compatible') {
  const credentials = new HostedAiCredentials(env.AI_PROVIDER_KEYS, env.CONFIG_ENCRYPTION_KEY!, { any: true, endpoints: [] }, []).options
  const id = newId()
  const settings = {
    ...providerProfile({ revision: 0 }), newCredential: undefined, revision: undefined, profileId: undefined, makeDefault: undefined,
    name: unique('Classroom fixture'), provider, model, credentialId: credentials[0]!.id,
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO hosted_ai_profiles (id, settings) VALUES (?, ?)').bind(id, JSON.stringify(settings)),
    env.DB.prepare('UPDATE hosted_ai_settings SET revision = revision + 1, active_profile = ? WHERE id = 1').bind(id),
  ])
}
