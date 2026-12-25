import { env } from 'cloudflare:workers'
import { newId } from '@testready/shared'
import { http } from 'msw'
import { sealClientSecret } from '../../src/sign-in/providers/sign-in-providers'

/** Claims the provider puts in an ID token, and ways to make the token invalid. */
export interface IdentityClaims {
  email?: string
  /** Left out of the token unless given, as some providers leave it out. */
  email_verified?: boolean
  name?: string
  nonce?: string
  aud?: string
  /** Corrupts the ID token signature. */
  tamper?: boolean
}

interface ApprovedCode extends IdentityClaims {
  sub: string
  challenge: string
  expiresAt: number
}

const client = {
  issuer: 'https://id.example.test', clientId: 'testready-integration', clientSecret: 'integration-only',
  callbackUrl: `${env.APP_ORIGIN}/api/v1/auth/provider/callback`,
}
const keyId = 'stand-in-key'
const encoder = new TextEncoder()
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const encodeJson = (value: unknown) => base64url(encoder.encode(JSON.stringify(value)))
const sha256 = async (value: string) => base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))

/**
 * A stand-in OpenID Connect provider for the Worker tests: discovery, signing keys, and a token endpoint that issues RS256
 * ID tokens for the codes it approved. Like a real provider it enforces the client secret, the redirect URI, the PKCE
 * verifier and the single use of codes.
 */
function identityProviderDouble() {
  const { issuer } = client
  const codes = new Map<string, ApprovedCode>()
  const keys = (async () => {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'],
    ) as CryptoKeyPair
    const { kty, n, e } = await crypto.subtle.exportKey('jwk', pair.publicKey) as JsonWebKey
    return { privateKey: pair.privateKey, publicJwk: { kty, n, e, kid: keyId, alg: 'RS256', use: 'sig' } }
  })()

  async function idToken({ sub, nonce, aud = client.clientId, email, email_verified, name, tamper }: ApprovedCode) {
    const time = Math.floor(Date.now() / 1000)
    const claims = { iss: issuer, sub, aud, nonce, email, email_verified, name, iat: time, exp: time + 60 }
    const signed = `${encodeJson({ alg: 'RS256', kid: keyId })}.${encodeJson(claims)}`
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (await keys).privateKey, encoder.encode(signed)))
    if (tamper) signature[0]! ^= 0xff
    return `${signed}.${base64url(signature)}`
  }

  async function token(form: URLSearchParams) {
    const code = codes.get(form.get('code') ?? '')
    codes.delete(form.get('code') ?? '')
    if (!code || code.expiresAt < Date.now() || form.get('client_secret') !== client.clientSecret || form.get('redirect_uri') !== client.callbackUrl ||
      await sha256(form.get('code_verifier') ?? '') !== code.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    return Response.json({ token_type: 'Bearer', access_token: 'stand-in', id_token: await idToken(code) })
  }


  return {
    issuer,

    reset() {
      codes.clear()
    },

    /** Answers a request the application Worker sends to the provider: discovery, the signing keys, or a token request. */
    async handle(request: { url: string; method: string; text(): Promise<string> }) {
      if (request.url === `${issuer}/.well-known/openid-configuration`) return Response.json({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'], token_endpoint_auth_methods_supported: ['client_secret_post'],
        code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'],
      })
      if (request.url === `${issuer}/jwks`) return Response.json({ keys: [(await keys).publicJwk] })
      if (request.url === `${issuer}/token` && request.method === 'POST') return token(new URLSearchParams(await request.text()))
      return new Response(null, { status: 404 })
    },

    /**
     * Approves authorization request `authorizationUrl` as `subject` with `claims`, and returns the callback URL the
     * browser goes back to. A request that is not this client's, for this redirect URI with S256 PKCE, is refused.
     */
    approve(authorizationUrl: string, subject: string, claims: IdentityClaims = {}) {
      const params = new URL(authorizationUrl).searchParams
      if (params.get('client_id') !== client.clientId || params.get('redirect_uri') !== client.callbackUrl ||
        params.get('code_challenge_method') !== 'S256' || params.get('response_type') !== 'code') {
        throw new Error('The authorization request is not this client\'s')
      }
      const code = newId()
      codes.set(code, { sub: subject, nonce: params.get('nonce') ?? undefined, challenge: params.get('code_challenge') ?? '', expiresAt: Date.now() + 60_000, ...claims })
      const callback = new URL(client.callbackUrl)
      callback.searchParams.set('state', params.get('state') ?? '')
      callback.searchParams.set('code', code)
      return callback
    },
  }
}

const provider = identityProviderDouble()
const id = newId()

/**
 * The test site's sign-in provider: a stand-in the Workers under test reach through the network double. `offer` adds
 * it to the site as an owner would under Site → Sign-in.
 */
export const identityProvider = {
  id,
  name: 'Campus',
  issuer: client.issuer,
  clientId: client.clientId,
  reset: provider.reset,
  authorize: provider.approve,
  handlers: () => [http.all(`${provider.issuer}/*`, ({ request }) => provider.handle(request))],
  offer: async () => {
    await env.DB.prepare(`INSERT INTO sign_in_providers (id, name, issuer, client_id, client_secret, emails_verified) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT (id) DO NOTHING`)
      .bind(id, 'Campus', client.issuer, client.clientId, await sealClientSecret(env, id, client.issuer, client.clientSecret)).run()
  },
}
