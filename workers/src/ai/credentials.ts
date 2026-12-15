import { aiEndpointError, aiFieldLimits, normalizeAiEndpoint, type AiEndpointPolicy, type AiProvider } from '@testready/shared'
import type { Bindings } from '../platform/http'
import { configEncryptionSecret, openSecret, sealSecret, type SecretOwner } from '../platform/secrets'

/**
 * Provider API keys (`ai_credentials`): each entered once in Manage → AI for one endpoint, sealed with
 * `CONFIG_ENCRYPTION_KEY` to its id and endpoint, and named by the model profiles and media capabilities that use it.
 */

export const aiKeyPattern = new RegExp(`^[!-~]{1,${aiFieldLimits.apiKeyChars}}$`)
export const aiCredentialNamePattern = new RegExp(`^[^\\p{C}]{1,${aiFieldLimits.nameChars}}$`, 'u')

/**
 * Which endpoints the site may use: `AI_ALLOWED_ENDPOINTS` is `*` for any public HTTPS endpoint, or a comma-separated list
 * of base URLs. Without `CONFIG_ENCRYPTION_KEY` the site stores no keys, so it allows none. An entry that is not a public
 * HTTPS base URL is a deployment error, reported on every request that reads it.
 */
export function endpointPolicy(env: Bindings): AiEndpointPolicy {
  if (!configEncryptionSecret(env)) return { any: false, endpoints: [] }
  const entries = (env.AI_ALLOWED_ENDPOINTS ?? '').split(',').map(value => value.trim()).filter(Boolean)
  const endpoints = entries.filter(value => value !== '*').map(value => {
    const endpoint = normalizeAiEndpoint(value)
    if (!endpoint) throw new Error('AI_ALLOWED_ENDPOINTS lists an entry that is not a public HTTPS base URL')
    return endpoint
  })
  return { any: entries.includes('*'), endpoints: [...new Set(endpoints)] }
}

/** Whether this provider can still use the key's endpoint under the current deployment policy. */
export const approvedEndpoint = (env: Bindings, { provider, endpoint }: { provider: AiProvider; endpoint: string }) =>
  !aiEndpointError(endpointPolicy(env), provider, endpoint)

/** A stored key as a profile or media capability reads it with its row: its id, its endpoint and the sealed key. */
export interface SealedCredential {
  credentialId: string
  endpoint: string
  sealedKey: string
}

const owner = (id: string, endpoint: string): SecretOwner => ({ kind: 'ai_credential', id, audience: endpoint })

/** Key `apiKey` of credential `id` for `endpoint`, sealed for storage. */
export const sealCredential = (env: Bindings, id: string, endpoint: string, apiKey: string) => sealSecret(env, owner(id, endpoint), apiKey)

/** The key a stored credential holds. */
export const openCredential = (env: Bindings, { credentialId, endpoint, sealedKey }: SealedCredential) =>
  openSecret(env, owner(credentialId, endpoint), sealedKey)

/** The sealed credential of `c`, an `ai_credentials` row, as `SealedCredential` columns. */
export const sealedCredentialColumns = (c: string) => `${c}.id AS credentialId, ${c}.endpoint, ${c}.sealed_key AS sealedKey`
