import { env } from 'cloudflare:workers'
import { http } from 'msw'
import { expect } from 'vitest'

/** Claims the identity provider issues, and ways to make the issued ID token invalid. */
export interface IdentityClaims {
  email?: string
  email_verified?: boolean
  nonce?: string
  aud?: string
  /** Corrupts the ID token signature. */
  tamper?: boolean
}

interface AuthorizationCode extends IdentityClaims {
  sub: string
  challenge: string
  expiresAt: number
}

const keyId = 'test-key'
const encoder = new TextEncoder()

function base64url(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

const encodeJson = (value: unknown) => base64url(encoder.encode(JSON.stringify(value)))
const sha256 = async (value: string) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))

/**
 * An OpenID Connect provider at `OIDC_ISSUER` that signs RS256 ID tokens. It enforces the client secret, redirect URI,
 * PKCE verifier and single use of authorization codes, as Cloudflare Access does.
 */
class IdentityProvider {
  private codes = new Map<string, AuthorizationCode>()
  private signingKey?: Promise<{ privateKey: CryptoKey; publicJwk: JsonWebKey }>

  get issuer() {
    return env.OIDC_ISSUER
  }

  get callbackUrl() {
    return `${env.APP_ORIGIN}/api/v1/auth/callback`
  }

  reset() {
    this.codes.clear()
  }

  /** Approves the authorization request at `authorizationUrl` for `subject` and returns the callback URL. */
  async authorize(authorizationUrl: string, subject: string, claims: IdentityClaims = {}) {
    const url = new URL(authorizationUrl)
    expect(`${url.origin}${url.pathname}`).toBe(`${this.issuer}/authorization`)
    expect(url.searchParams.get('client_id')).toBe(env.OIDC_CLIENT_ID)
    expect(url.searchParams.get('redirect_uri')).toBe(this.callbackUrl)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    const code = crypto.randomUUID()
    this.codes.set(code, {
      sub: subject, nonce: url.searchParams.get('nonce') ?? undefined, challenge: url.searchParams.get('code_challenge') ?? '',
      aud: env.OIDC_CLIENT_ID, expiresAt: Date.now() + 60_000, ...claims,
    })
    const callback = new URL(this.callbackUrl)
    callback.searchParams.set('state', url.searchParams.get('state') ?? '')
    callback.searchParams.set('code', code)
    return callback
  }

  handlers() {
    return [
      http.get(`${this.issuer}/.well-known/openid-configuration`, () => Response.json({
        issuer: this.issuer, authorization_endpoint: `${this.issuer}/authorization`, token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`, response_types_supported: ['code'], token_endpoint_auth_methods_supported: ['client_secret_post'],
        code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'],
      })),
      http.get(`${this.issuer}/jwks`, async () => Response.json({ keys: [(await this.key()).publicJwk] })),
      http.post(`${this.issuer}/token`, async ({ request }) => this.token(new URLSearchParams(await request.text()))),
    ]
  }

  private async token(form: URLSearchParams) {
    const code = this.codes.get(form.get('code') ?? '')
    this.codes.delete(form.get('code') ?? '')
    if (!code || code.expiresAt < Date.now()) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    if (form.get('client_secret') !== env.OIDC_CLIENT_SECRET) return Response.json({ error: 'invalid_client' }, { status: 401 })
    if (form.get('redirect_uri') !== this.callbackUrl || await sha256(form.get('code_verifier') ?? '') !== code.challenge) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 })
    }
    return Response.json({ token_type: 'Bearer', access_token: 'integration-only', id_token: await this.idToken(code) })
  }

  private async idToken({ sub, nonce, aud, email, email_verified = !!email, tamper }: AuthorizationCode) {
    const time = Math.floor(Date.now() / 1000)
    const signed = `${encodeJson({ alg: 'RS256', kid: keyId })}.${encodeJson({ iss: this.issuer, sub, nonce, aud, email, email_verified, iat: time, exp: time + 60 })}`
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (await this.key()).privateKey, encoder.encode(signed)))
    if (tamper) signature[0] ^= 0xff
    return `${signed}.${base64url(signature)}`
  }

  private key() {
    this.signingKey ??= (async () => {
      const pair = await crypto.subtle.generateKey(
        { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
        true, ['sign', 'verify'],
      ) as CryptoKeyPair
      const { kty, n, e } = await crypto.subtle.exportKey('jwk', pair.publicKey) as JsonWebKey
      return { privateKey: pair.privateKey, publicJwk: { kty, n, e, kid: keyId, alg: 'RS256', use: 'sig' } }
    })()
    return this.signingKey
  }
}

export const identityProvider = new IdentityProvider()
