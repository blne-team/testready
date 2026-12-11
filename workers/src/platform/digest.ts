import { isoBase64URL } from '@simplewebauthn/server/helpers'

const tokenBytes = 32
/** The length of a `randomToken`: its bytes in unpadded base64url. */
export const randomTokenChars = Math.ceil(tokenBytes * 4 / 3)

/** A new secret token: 256 random bits, base64url-encoded, such as a session token or a one-time link's token. */
export const randomToken = () => isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(tokenBytes)))

/** The hex SHA-256 digest of `value`, as tokens are stored. */
export async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}
