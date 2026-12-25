import { Buffer } from 'node:buffer'
import { isoBase64URL } from '@simplewebauthn/server/helpers'

/**
 * Tokens and the Worker's one base64 codec. This module imports nothing else from the Worker, so the operator scripts can
 * import it (`scripts/account-link.mjs`).
 */

type Alphabet = 'base64' | 'base64url'

/**
 * Bytes as base64 and back: standard base64 by default, or base64url without padding for tokens and passkey keys. The
 * runtime's own encoder writes it, since a picture's bytes take one in JavaScript most of a request's CPU time, and
 * SimpleWebAuthn's codec, which passkeys need anyway, reads it.
 */
export const toBase64 = (bytes: Uint8Array<ArrayBuffer>, alphabet: Alphabet = 'base64') => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(alphabet)
export const fromBase64 = (text: string, alphabet: Alphabet = 'base64') => isoBase64URL.toBuffer(text, alphabet)

const tokenBytes = 32
/** The length of a `randomToken`: its bytes in unpadded base64url. */
export const randomTokenChars = Math.ceil(tokenBytes * 4 / 3)

/** A new secret token: 256 random bits, base64url-encoded, such as a session token or a one-time link's token. */
export const randomToken = () => toBase64(crypto.getRandomValues(new Uint8Array(tokenBytes)), 'base64url')

/** Bytes as lowercase hex, the one encoding of digests: ours and the checksums R2 verified. */
export const hexOf = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')

/** The hex SHA-256 digest of `value`: a string, as tokens are stored, or bytes, as an upload declares them. */
export async function digest(value: string | Uint8Array<ArrayBuffer>): Promise<string> {
  return hexOf(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value))
}
