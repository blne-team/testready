import { allowsAiEndpoint, normalizeAiEndpoint, type AiEndpointPolicy } from '../../../packages/shared/src/hosted-ai'
import type { HostedAiCredential, NewHostedAiCredential } from '../../../packages/shared/src/saas'

export const aiKeyPattern = /^[!-~]{1,2048}$/
export const aiCredentialNamePattern = /^[^\p{C}]{1,80}$/u
export const aiCredentialIdPattern = /^[^\p{C}]{1,650}$/u

type StoredKey = { id: string; name: string | null; ciphertext: string }
type CredentialProfile = { id: string; encryptedKey: string | null }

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

function parseDeploymentCredentials(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const keys: unknown = JSON.parse(raw)
    if (keys && typeof keys === 'object' && !Array.isArray(keys)) return keys as Record<string, unknown>
  } catch {
    console.error('Invalid AI_PROVIDER_KEYS binding')
  }
  return {}
}

const originalId = (endpoint: string) => `stored:${endpoint}`
const deploymentId = (endpoint: string, name: string) => `deployment:${endpoint}|${name}`
const encryptionContext = (endpoint: string, id: string) => id === originalId(endpoint) ? endpoint : `${endpoint}\n${id}`

function readStoredKeys(endpoint: string, value: string): StoredKey[] {
  // Profiles created before credential selection contain one endpoint-bound ciphertext.
  if (!value.startsWith('[')) return [{ id: originalId(endpoint), name: null, ciphertext: value }]
  return JSON.parse(value) as StoredKey[]
}

export class HostedAiCredentials {
  private readonly stored = new Map<string, StoredKey[]>()
  private readonly deployed = new Map<string, { endpoint: string; name: string | null; apiKey: string }>()

  constructor(raw: string | undefined, private readonly secret: string | null, private readonly policy: AiEndpointPolicy, profiles: CredentialProfile[]) {
    const allowed = (endpoint: string) => normalizeAiEndpoint(endpoint) === endpoint && allowsAiEndpoint(policy, endpoint)
    const keys = policy.any || policy.endpoints.length ? parseDeploymentCredentials(raw) : {}
    // Stored keys are rows keyed by their endpoint; profile rows share the list and are skipped by the URL check.
    for (const { id: endpoint, encryptedKey } of profiles) {
      if (encryptedKey && allowed(endpoint)) this.stored.set(endpoint, readStoredKeys(endpoint, encryptedKey))
    }
    for (const [endpoint, supplied] of Object.entries(keys).filter(([endpoint]) => allowed(endpoint))) {
      if (typeof supplied === 'string' && aiKeyPattern.test(supplied)) {
        this.deployed.set(deploymentId(endpoint, ''), { endpoint, name: null, apiKey: supplied })
      } else if (supplied && typeof supplied === 'object' && !Array.isArray(supplied)) {
        for (const [name, apiKey] of Object.entries(supplied)) {
          if (name.trim() === name && aiCredentialNamePattern.test(name) && typeof apiKey === 'string' && aiKeyPattern.test(apiKey)) {
            this.deployed.set(deploymentId(endpoint, name), { endpoint, name, apiKey })
          }
        }
      }
    }
  }

  get options(): HostedAiCredential[] {
    return [
      ...Array.from(this.deployed, ([id, { endpoint, name }]) => ({ id, endpoint, name, source: 'deployment' as const })),
      ...Array.from(this.stored, ([endpoint, keys]) => keys.map(({ id, name }) => ({ id, endpoint, name, source: 'stored' as const }))).flat(),
    ]
  }

  previousSelection(endpoint: string) {
    const saved = originalId(endpoint)
    if (this.has(endpoint, saved)) return saved
    const configured = deploymentId(endpoint, '')
    return this.has(endpoint, configured) ? configured : null
  }

  has(endpoint: string, id: string | null) {
    return !!id && (this.stored.get(endpoint)?.some(key => key.id === id) || this.deployed.get(id)?.endpoint === endpoint)
  }

  async resolve(endpoint: string, id: string | null, newCredential?: NewHostedAiCredential) {
    if (!this.secret || normalizeAiEndpoint(endpoint) !== endpoint || !allowsAiEndpoint(this.policy, endpoint)) return { error: 'ai_endpoint_unavailable' } as const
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
          return { apiKey: await unseal(await importEncryptionKey(this.secret), encryptionContext(endpoint, saved.id), saved.ciphertext) } as const
        } catch {
          return { error: 'ai_api_key_required' } as const
        }
      }
    }
    return { error: 'ai_api_key_required' } as const
  }

  async add(endpoint: string, credential: NewHostedAiCredential) {
    if (!this.secret) throw new Error('AI credential encryption is unavailable')
    const id = `stored:${crypto.randomUUID()}`
    const ciphertext = await seal(await importEncryptionKey(this.secret), encryptionContext(endpoint, id), credential.apiKey)
    const encryptedKeys = JSON.stringify([...(this.stored.get(endpoint) ?? []), { id, name: credential.name, ciphertext }])
    return { id, encryptedKeys }
  }

  async replace(id: string, apiKey: string) {
    const entry = this.options.find(key => key.source === 'stored' && key.id === id)
    if (!entry || !this.secret) return null
    const { endpoint } = entry
    const ciphertext = await seal(await importEncryptionKey(this.secret), encryptionContext(endpoint, id), apiKey)
    const stored = this.stored.get(endpoint)!
    const encryptedKeys = JSON.stringify(stored.map(key => key.id === id ? { ...key, ciphertext } : key))
    return { endpoint, encryptedKeys }
  }
}
