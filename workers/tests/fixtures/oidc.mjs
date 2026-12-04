import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'

export function mockOidc(origin) {
  const issuer = 'https://access.test/cdn-cgi/access/sso/oidc/testready'
  const authorizationPath = new URL(issuer).pathname + '/authorization'
  const client = 'testready-integration'
  const secret = 'integration-only'
  const callbackUrl = `${origin}/api/v1/auth/callback`
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' }
  const codes = new Map()
  const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url')

  function idToken({ sub, nonce, aud, email, email_verified = !!email }) {
    const time = Math.floor(Date.now() / 1000)
    const encoded = `${base64({ alg: 'RS256', kid: jwk.kid })}.${base64({ sub, nonce, aud, email, email_verified, iss: issuer, iat: time, exp: time + 60 })}`
    return `${encoded}.${sign('sha256', Buffer.from(encoded), privateKey).toString('base64url')}`
  }

  async function identityProvider(request) {
    if (request.url === `${issuer}/.well-known/openid-configuration`) return Response.json({
      issuer, authorization_endpoint: `${issuer}/authorization`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
      response_types_supported: ['code'], token_endpoint_auth_methods_supported: ['client_secret_post'],
      code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'],
    })
    if (request.url === `${issuer}/jwks`) return Response.json({ keys: [jwk] })
    if (request.url === `${issuer}/token`) {
      const payload = new URLSearchParams(await request.text())
      const codeId = payload.get('code')
      const code = codes.get(codeId)
      if (!code || code.expiresAt < Date.now()) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      codes.delete(codeId)
      assert.equal(payload.get('client_secret'), secret)
      assert.equal(payload.get('redirect_uri'), callbackUrl)
      assert.equal(createHash('sha256').update(payload.get('code_verifier')).digest('base64url'), code.challenge)
      let token = idToken(code)
      if (code.tamper) {
        const [header, payload, signature] = token.split('.')
        token = `${header}.${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`
      }
      return Response.json({ token_type: 'Bearer', access_token: 'integration-only', id_token: token })
    }
    return new Response(null, { status: 404 })
  }

  function callback(authorization, sub, overrides = {}) {
    const url = new URL(authorization)
    assert.equal(url.searchParams.get('client_id'), client)
    assert.equal(url.searchParams.get('redirect_uri'), callbackUrl)
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    const code = crypto.randomUUID()
    const now = Date.now()
    for (const [id, previous] of codes) {
      if (previous.expiresAt < now) codes.delete(id)
    }
    codes.set(code, {
      sub, nonce: url.searchParams.get('nonce'), challenge: url.searchParams.get('code_challenge'),
      aud: client, expiresAt: now + 60_000, ...overrides,
    })
    const result = new URL(callbackUrl)
    result.searchParams.set('state', url.searchParams.get('state'))
    result.searchParams.set('code', code)
    return result.href
  }

  return {
    issuer, authorizationPath, callback, identityProvider,
    bindings: { APP_ORIGIN: origin, OIDC_ISSUER: issuer, OIDC_CLIENT_ID: client, OIDC_CLIENT_SECRET: secret },
  }
}
