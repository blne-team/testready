import { z } from 'zod'
import { allowsAiEndpoint, newId, normalizeAiEndpoint, type AiEndpointPolicy, type HostedAiCredential, type NewHostedAiCredential } from '@testready/shared'

export const aiKeyPattern = /^[!-~]{1,2048}$/
export const aiCredentialNamePattern = /^[^\p{C}]{1,80}$/u
export const aiCredentialIdPattern = /^[^\p{C}]{1,650}$/u

type StoredKey = { id: string; name: string; ciphertext: string }
type EndpointKeys = { endpoint: string; encryptedKeys: string }

async function importEncryptionKey(value: string) {
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0))
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

const encoder = new TextEncoder()

async function seal(key: CryptoKey, context: string, plaintext: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, encoder.encode(plaintext),
  )
  return `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...new Uint8Array(ciphertext)))}`
}

async function unseal(key: CryptoKey, context: string, sealed: string) {
  const [iv, ciphertext] = sealed.split('.')
  const bytes = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0))
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes(iv), additionalData: encoder.encode(context) }, key, bytes(ciphertext),
  )
  return new TextDecoder().decode(plaintext)
}

const deploymentCredentials = z.record(
  z.string().refine(endpoint => normalizeAiEndpoint(endpoint) === endpoint, 'Not a normalized public HTTPS base URL'),
  z.record(z.string().refine(name => name.trim() === name && aiCredentialNamePattern.test(name), 'Not a credential name'), z.string().regex(aiKeyPattern)),
)

/**
 * `AI_PROVIDER_KEYS`: named keys by exact endpoint base URL. A malformed value is a deployment error, reported on every
 * request that reads it; the message names the entry, never a key.
 */
function parseDeploymentCredentials(raw: string | undefined) {
  if (!raw) return {}
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('AI_PROVIDER_KEYS is not JSON')
  }
  const parsed = deploymentCredentials.safeParse(value)
  if (!parsed.success) throw new Error(`AI_PROVIDER_KEYS is invalid at ${parsed.error.issues.map(issue => issue.path.join(' / ') || '(top level)').join(', ')}`)
  return parsed.data
}

const deploymentId = (endpoint: string, name: string) => `deployment:${endpoint}|${name}`
const encryptionContext = (endpoint: string, id: string) => `${endpoint}\n${id}`

export class HostedAiCredentials {
  private readonly stored = new Map<string, StoredKey[]>()
  private readonly deployed = new Map<string, { endpoint: string; name: string; apiKey: string }>()

  constructor(raw: string | undefined, private readonly secret: string | null, private readonly policy: AiEndpointPolicy, endpointKeys: EndpointKeys[]) {
    const allowed = (endpoint: string) => normalizeAiEndpoint(endpoint) === endpoint && allowsAiEndpoint(policy, endpoint)
    const keys = policy.any || policy.endpoints.length ? parseDeploymentCredentials(raw) : {}
    for (const { endpoint, encryptedKeys } of endpointKeys) {
      if (allowed(endpoint)) this.stored.set(endpoint, JSON.parse(encryptedKeys) as StoredKey[])
    }
    // Keys for an endpoint the deployment does not approve stay unused.
    for (const [endpoint, supplied] of Object.entries(keys).filter(([endpoint]) => allowed(endpoint))) {
      for (const [name, apiKey] of Object.entries(supplied)) this.deployed.set(deploymentId(endpoint, name), { endpoint, name, apiKey })
    }
  }

  get options(): HostedAiCredential[] {
    return [
      ...Array.from(this.deployed, ([id, { endpoint, name }]) => ({ id, endpoint, name, source: 'deployment' as const })),
      ...Array.from(this.stored, ([endpoint, keys]) => keys.map(({ id, name }) => ({ id, endpoint, name, source: 'stored' as const }))).flat(),
    ]
  }

  has(endpoint: string, id: string | null) {
    return !!id && (this.stored.get(endpoint)?.some(key => key.id === id) || this.deployed.get(id)?.endpoint === endpoint)
  }

  async resolve(endpoint: string, id: string | null, newCredential?: NewHostedAiCredential) {
    // Without an encryption secret the policy admits no endpoint, so every credential below has a secret to open it.
    if (!allowsAiEndpoint(this.policy, endpoint)) return { error: 'ai_endpoint_unavailable' } as const
    const stored = this.stored.get(endpoint) ?? []
    if (newCredential) {
      if (stored.some(key => key.name === newCredential.name)) return { error: 'ai_credential_name_taken' } as const
      return { apiKey: newCredential.apiKey } as const
    }
    if (id) {
      const deployed = this.deployed.get(id)
      if (deployed?.endpoint === endpoint) return { apiKey: deployed.apiKey } as const
      const saved = stored.find(key => key.id === id)
      if (saved) {
        try {
          return { apiKey: await unseal(await this.encryptionKey(), encryptionContext(endpoint, saved.id), saved.ciphertext) } as const
        } catch (error) {
          console.error('Stored AI credential could not be decrypted', { endpoint, credentialId: saved.id, error: error instanceof Error ? error.name : 'unknown' })
          return { error: 'ai_api_key_required' } as const
        }
      }
    }
    return { error: 'ai_api_key_required' } as const
  }

  /** The key that seals stored credentials. Credentials are only offered with an encryption secret (see `resolve`). */
  private encryptionKey() {
    if (!this.secret) throw new Error('AI credential encryption is unavailable')
    return importEncryptionKey(this.secret)
  }

  async add(endpoint: string, credential: NewHostedAiCredential) {
    const id = `stored:${newId()}`
    const ciphertext = await seal(await this.encryptionKey(), encryptionContext(endpoint, id), credential.apiKey)
    const encryptedKeys = JSON.stringify([...(this.stored.get(endpoint) ?? []), { id, name: credential.name, ciphertext }])
    return { id, encryptedKeys }
  }

  async replace(id: string, apiKey: string) {
    const entry = this.options.find(key => key.source === 'stored' && key.id === id)
    if (!entry) return null
    const { endpoint } = entry
    const ciphertext = await seal(await this.encryptionKey(), encryptionContext(endpoint, id), apiKey)
    const stored = this.stored.get(endpoint)!
    const encryptedKeys = JSON.stringify(stored.map(key => key.id === id ? { ...key, ciphertext } : key))
    return { endpoint, encryptedKeys }
  }
}
