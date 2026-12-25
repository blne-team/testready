import { env } from 'cloudflare:workers'
import { onTestFinished } from 'vitest'
import { sealCredential } from '../../src/ai/credentials'
import { enabledSkillImports } from '../../src/tutor/skill-file'
import { dayMs, hostedAiProviders, newId, type AiCapability, type HostedAiProvider } from '@testready/shared'
import { json, manage } from './api'
import { fishAudioKey } from './fish-audio'
import { imageProviderEndpoint, imageProviderKey } from './image-provider'
import { providerEndpoint, staffApiKey } from './model-provider'
import { sql, unique } from './fixtures'

/** The hosted AI configuration as staff see it. */
export const aiConfiguration = async (cookie: string) => json(await manage(cookie, '/ai'))

export const saveProfile = (cookie: string, profileId: string, body: object) => manage(cookie, `/ai/profiles/${profileId}`, 'PUT', body)

/** Adds a key in Manage → AI, at the configuration's current revision; its id and the configuration it answers. */
export async function addCredential(cookie: string, overrides: { endpoint?: string; name?: string; apiKey?: string } = {}) {
  const id = newId()
  const { revision } = await aiConfiguration(cookie)
  const configuration = await json(await manage(cookie, '/ai/credentials', 'POST', {
    revision, id, endpoint: providerEndpoint, name: unique('Staff key'), apiKey: staffApiKey, ...overrides,
  }))
  return { id, configuration }
}

/** A profile body for the OpenAI-compatible provider double on key `credentialId`, based on `configuration`. */
export function providerProfile(configuration: { revision: number }, credentialId: string, overrides: object = {}) {
  return {
    timeoutSeconds: 15, retries: 0, revision: configuration.revision,
    name: unique('Primary profile'), makeDefault: true,
    provider: 'openai-compatible', credentialId, model: 'test-model',
    maxTokens: 32000, temperature: null, topP: 0.9, reasoningEffort: 'low',
    ...overrides,
  }
}

const modelEndpoint = (provider: HostedAiProvider) => hostedAiProviders[provider].baseURL ?? providerEndpoint

/** Makes the provider double, with a new key, the default model for every AI feature. */
export async function useModelProvider(ownerCookie: string, overrides: { provider?: HostedAiProvider; model?: string } = {}) {
  const { id, configuration: withKey } = await addCredential(ownerCookie, { endpoint: modelEndpoint(overrides.provider ?? 'openai-compatible') })
  const profileId = newId()
  const body = providerProfile(withKey, id, overrides)
  const configuration = await json(await saveProfile(ownerCookie, profileId, body))
  return { profile: { ...body, profileId }, configuration }
}

/** The default profile's settings and name, as an editor sends them back in a save. */
export function defaultProfile(configuration: { defaultProfileId: string; profiles: { id: string }[] }): any {
  const { id: _id, assigned: _assigned, endpoint: _endpoint, ...settings } = configuration.profiles.find(profile => profile.id === configuration.defaultProfileId) as any
  return settings
}

/** Stores a key for `endpoint` directly, as a fixture; its id. */
export async function storeCredential(apiKey: string, endpoint = providerEndpoint) {
  const id = newId()
  await sql(`INSERT INTO ai_credentials (id, endpoint, name, sealed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    id, endpoint, unique('Fixture key'), await sealCredential(env, { organization: '', credentialId: id, endpoint }, apiKey), Date.now(), Date.now())
  return id
}

/** A configured site fixture for tests that are about other features: a profile on a stored key, made the site default. */
export async function seedModelProfile(model = 'classroom-model', provider: HostedAiProvider = 'openai-compatible') {
  const credentialId = await storeCredential(staffApiKey, modelEndpoint(provider))
  const id = newId()
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO hosted_ai_profiles (id, name, provider, credential_id, model, max_tokens, temperature, top_p, reasoning_effort,
      timeout_seconds, retries) VALUES (?, ?, ?, ?, ?, 32000, NULL, 0.9, 'low', 15, 0)`).bind(id, unique('Classroom fixture'), provider, credentialId, model),
    env.DB.prepare('UPDATE hosted_ai_settings SET revision = revision + 1, active_profile = ? WHERE id = 1').bind(id),
  ])
}

/**
 * Keeps the site default model a test file's tests share (`seedModelProfile`, seeded once per file): once the running test
 * ends, the profile that is the default now is the default again. A test that changes the default calls it first.
 */
export async function keepSiteDefault() {
  const shared = await env.DB.prepare('SELECT active_profile FROM hosted_ai_settings WHERE id = 1').first<string | null>('active_profile')
  onTestFinished(() => sql('UPDATE hosted_ai_settings SET active_profile = ? WHERE id = 1', shared).then(() => undefined))
}

/** The media capabilities every test file's site offers: Fish Audio speech and transcription, and pi-image images. */
export async function seedMediaCapabilities() {
  const fish = await storeCredential(fishAudioKey, 'https://api.fish.audio/v1')
  const image = await storeCredential(imageProviderKey, imageProviderEndpoint)
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO ai_media_settings (capability, provider, credential_id, model, voice) VALUES
      ('speech', 'fish-audio', ?1, 's2.1-pro', 'test-voice'), ('transcription', 'fish-audio', ?1, 'transcribe-2-pro', NULL),
      ('image', 'pi-image', ?2, 'test-image', NULL)`).bind(fish, image),
  ])
}

/** Runs `action` on a site that does not offer `capability`, then offers it again as before. */
export async function withoutCapability<T>(capability: AiCapability, action: () => Promise<T>) {
  const setting = await env.DB.prepare('SELECT * FROM ai_media_settings WHERE capability = ?').bind(capability).first<Record<string, unknown>>()
  await sql('DELETE FROM ai_media_settings WHERE capability = ?', capability)
  try {
    return await action()
  } finally {
    await sql('INSERT INTO ai_media_settings (capability, provider, credential_id, model, voice) VALUES (?, ?, ?, ?, ?)',
      setting!.capability, setting!.provider, setting!.credential_id, setting!.model, setting!.voice)
  }
}

/** Sets the tokens account `userId` has used of today's AI allowance (a UTC day since the epoch), as its AI requests would. */
export const spendAllowance = (userId: string, tokens: number) => sql(`INSERT INTO ai_daily_usage (user_id, day, tokens) VALUES (?, ?, ?)
  ON CONFLICT (user_id, day) DO UPDATE SET tokens = excluded.tokens`, userId, Math.floor(Date.now() / dayMs), tokens)

/** The example tutor skills in the repository's `tutor-skills/` folder, each named by its folder: what the local preview imports. */
export const exampleSkills = Object.entries(import.meta.glob<string>('../../../tutor-skills/*/SKILL.md', { query: '?raw', import: 'default', eager: true }))
  .map(([path, markdown]) => ({ folder: path.split('/').at(-2)!, markdown }))

/** Imports the example skills, enabled, as the local preview does (`enabledSkillImports`); those already in the file's database stay. */
export const seedExampleSkills = () => env.DB.batch(enabledSkillImports(env.DB, exampleSkills.map(skill => skill.markdown)))
