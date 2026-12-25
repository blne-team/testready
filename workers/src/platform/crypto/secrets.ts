import { fromBase64, toBase64 } from './digest'
import type { Bindings } from '../web/http'

/**
 * Secrets kept in D1, organizations' AI provider keys and sign-in providers' client secrets, sealed with AES-GCM under the
 * deployment's `CONFIG_ENCRYPTION_KEY` (32 random bytes in base64). Every sealed secret is bound to its owner: the kind
 * of record, the record's id and what the secret is good for (an AI key's endpoint, a client secret's issuer), so a
 * sealed value opens for no other record and no other endpoint or issuer. A lesson view's ticket, which only the site's own
 * browser carries, is sealed the same way and stored nowhere (`mcp/lesson-view.ts`).
 */
export interface SecretOwner {
  kind: 'ai_credential' | 'sign_in_provider' | 'lesson_view'
  /** The record's id; for one of an organization, after the organization's. */
  id: string
  /** What the secret is sent to: an AI key's endpoint, or a sign-in provider's issuer. */
  audience: string
}

const context = ({ kind, id, audience }: SecretOwner) => new TextEncoder().encode(`${kind}\n${id}\n${audience}`)

/**
 * The deployment's `CONFIG_ENCRYPTION_KEY`, or null when it has none, in which case the site stores no secrets: no AI
 * endpoint is usable and no sign-in provider can be added. A malformed value is a deployment error.
 */
export function configEncryptionSecret(env: Bindings) {
  const secret = env.CONFIG_ENCRYPTION_KEY
  if (!secret) return null
  if (!/^[a-z0-9+/]{43}=$/i.test(secret)) throw new Error('CONFIG_ENCRYPTION_KEY is not 32 bytes in base64')
  return secret
}

function encryptionKey(env: Bindings) {
  const secret = configEncryptionSecret(env)
  if (!secret) throw new Error('CONFIG_ENCRYPTION_KEY is not set, so the site cannot store secrets')
  return crypto.subtle.importKey('raw', fromBase64(secret), 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Secret `plaintext` of `owner`, sealed for storage. */
export async function sealSecret(env: Bindings, owner: SecretOwner, plaintext: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context(owner) }, await encryptionKey(env), new TextEncoder().encode(plaintext),
  )
  return `${toBase64(iv)}.${toBase64(new Uint8Array(ciphertext))}`
}

/** What `sealed` holds for `owner`, or null when it does not open: it was not sealed here for this owner, or under another key. */
export async function openSealed(env: Bindings, owner: SecretOwner, sealed: string) {
  const key = await encryptionKey(env)
  try {
    const [iv, ciphertext] = sealed.split('.')
    return new TextDecoder().decode(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv!), additionalData: context(owner) }, key, fromBase64(ciphertext!)))
  } catch {
    return null
  }
}

/**
 * The secret `sealed` holds for `owner`. A value that does not open, because `CONFIG_ENCRYPTION_KEY` changed since it was
 * sealed or it was moved to another record, is a deployment error: the message names the record, never the secret.
 */
export async function openSecret(env: Bindings, owner: SecretOwner, sealed: string) {
  const secret = await openSealed(env, owner, sealed)
  if (secret === null) throw new Error(`The stored ${owner.kind} ${owner.id} does not open with CONFIG_ENCRYPTION_KEY; enter it again`)
  return secret
}
