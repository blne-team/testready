import { env } from 'cloudflare:workers'
import { dayMs, hostedAiProviders, newId, type AiConfiguration, type HostedAiProvider } from '@testready/shared'
import { sealCredential } from '../../src/ai/text/credentials'
import { json } from './api'
import { unique } from './fixtures'
import { providerEndpoint, staffApiKey } from './model-provider'
import type { TestMember, TestOrganization } from './organizations'

type Org = { id: string }

/** Stores a key for `endpoint` in the organization directly; its id. */
export async function storeCredential(org: Org, apiKey = staffApiKey, endpoint = providerEndpoint) {
  const id = newId()
  await env.DB.prepare('INSERT INTO ai_credentials (organization_id, id, endpoint, name, sealed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)')
    .bind(org.id, id, endpoint, `Key ${id}`, await sealCredential(env, { organization: org.id, credentialId: id, endpoint }, apiKey)).run()
  return id
}

/** The settings of a profile on key `credentialId`, as staff send them. */
export const profileOf = (credentialId: string, more: object = {}) => ({
  name: unique('Profile'), makeDefault: true, provider: 'openai-compatible' as HostedAiProvider, credentialId, model: 'test-model',
  maxTokens: 32000 as number | null, temperature: null, topP: 0.9, reasoningEffort: 'low' as const, timeoutSeconds: 15, retries: 0, ...more,
})

/** The organization's AI as `who` manages it. Each change is sent at the revision it is at now, unless one is named. */
export function aiOf(org: TestOrganization, who: TestMember = org.owner) {
  const read = async (): Promise<AiConfiguration> => json(await org.call(who, '/ai'))
  const send = async (path: string, method: string, body: object = {}, revision?: number) => {
    revision ??= (await aiOf(org).read()).revision
    return method === 'DELETE' ? org.call(who, `/ai${path}?revision=${revision}`, method) : org.call(who, `/ai${path}`, method, { revision, ...body })
  }
  return {
    read, send,
    /** Enters a key; its id. */
    async key(more: { endpoint?: string; name?: string; apiKey?: string } = {}) {
      const id = newId()
      await json(await send('/credentials', 'POST', { id, endpoint: providerEndpoint, name: unique('Key'), apiKey: staffApiKey, ...more }))
      return id
    },
    /** Saves a profile on a new key, the default unless `more` says otherwise; its id and settings. */
    async profile(more: { provider?: HostedAiProvider; makeDefault?: boolean; model?: string; credentialId?: string; apiKey?: string } = {}) {
      const { apiKey, ...settings } = more
      const id = newId()
      const profile = profileOf(more.credentialId ?? await this.key({ endpoint: hostedAiProviders[more.provider ?? 'openai-compatible'].baseURL ?? providerEndpoint, apiKey: apiKey ?? staffApiKey }), settings)
      await json(await send(`/profiles/${id}`, 'PUT', profile))
      return { id, ...profile }
    },
  }
}

/** A model that reads pictures, and who runs it. */
export const seeing = ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia'] as const

/** Gives the organization a default model directly, for tests that are about something else. */
export async function giveModel(org: Org, model = 'classroom-model', provider: HostedAiProvider = 'openai-compatible') {
  const [id, credential] = [newId(), await storeCredential(org, staffApiKey, hostedAiProviders[provider].baseURL ?? providerEndpoint)]
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO ai_profiles (organization_id, id, name, provider, credential_id, model, max_tokens, top_p, reasoning_effort, timeout_seconds, retries)
      VALUES (?, ?, ?, ?, ?, ?, 32000, 0.9, 'low', 15, 0)`).bind(org.id, id, `Profile ${id}`, provider, credential, model),
    env.DB.prepare('UPDATE ai_settings SET default_profile = ? WHERE organization_id = ?').bind(id, org.id),
  ])
  return id
}

/** Sets what a member has used of their allowance today. */
export const useTokens = (org: Org, member: string, tokens: number) => env.DB.prepare(`INSERT INTO ai_daily_usage (organization_id, member_id, day, tokens) VALUES (?, ?, ?, ?)
  ON CONFLICT (organization_id, member_id, day) DO UPDATE SET tokens = excluded.tokens`).bind(org.id, member, Math.floor(Date.now() / dayMs), tokens).run()
export const usedTokens = (org: Org, member: string) => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE organization_id = ? AND member_id = ?').bind(org.id, member).first<number>('tokens')
