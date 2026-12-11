import type { Bindings } from './http'

/**
 * Secrets the site stores in D1, such as AI provider keys and sign-in providers' client secrets, sealed with AES-GCM under
 * the deployment's `CONFIG_ENCRYPTION_KEY` (32 random bytes in base64). Each secret is bound to a context naming what it
 * belongs to, so a sealed value cannot be moved to another record.
 */
export function configEncryptionSecret(env: Bindings) {
  const secret = env.CONFIG_ENCRYPTION_KEY
  if (!secret) return null
  if (!/^[a-z0-9+/]{43}=$/i.test(secret)) throw new Error('CONFIG_ENCRYPTION_KEY is not 32 bytes in base64')
  return secret
}

export async function importEncryptionKey(value: string) {
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0))
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

const encoder = new TextEncoder()

export async function seal(key: CryptoKey, context: string, plaintext: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, encoder.encode(plaintext),
  )
  return `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...new Uint8Array(ciphertext)))}`
}

export async function unseal(key: CryptoKey, context: string, sealed: string) {
  const [iv, ciphertext] = sealed.split('.')
  const bytes = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0))
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes(iv!), additionalData: encoder.encode(context) }, key, bytes(ciphertext!),
  )
  return new TextDecoder().decode(plaintext)
}
