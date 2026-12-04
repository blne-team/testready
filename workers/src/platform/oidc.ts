import * as oidc from 'openid-client'

export interface OidcSettings {
  APP_ORIGIN: string
  OIDC_ISSUER: string
  OIDC_CLIENT_ID: string
  OIDC_CLIENT_SECRET: string
}

const callbackPath = '/api/v1/auth/callback'

export function randomToken() {
  return oidc.randomState()
}

export class OidcProvider {
  constructor(private readonly settings: OidcSettings) {}

  private configuration() {
    const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET } = this.settings
    return oidc.discovery(new URL(OIDC_ISSUER), OIDC_CLIENT_ID, OIDC_CLIENT_SECRET,
      oidc.ClientSecretPost(OIDC_CLIENT_SECRET), { execute: [oidc.enableNonRepudiationChecks] })
  }

  async begin() {
    const state = randomToken()
    const nonce = oidc.randomNonce()
    const verifier = oidc.randomPKCECodeVerifier()
    const [configuration, codeChallenge] = await Promise.all([
      this.configuration(), oidc.calculatePKCECodeChallenge(verifier),
    ])
    const url = oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: new URL(callbackPath, this.settings.APP_ORIGIN).href,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    })
    return { state, nonce, verifier, url: url.href }
  }

  async complete(search: string, state: string, challenge: { nonce: string; verifier: string }) {
    const configuration = await this.configuration()
    const callback = new URL(callbackPath, this.settings.APP_ORIGIN)
    callback.search = search
    const tokens = await oidc.authorizationCodeGrant(configuration, callback, {
      expectedState: state,
      expectedNonce: challenge.nonce,
      pkceCodeVerifier: challenge.verifier,
      idTokenExpected: true,
    })
    const claims = tokens.claims()
    if (!claims?.sub) throw new Error('OIDC response has no subject')
    return { issuer: claims.iss, subject: claims.sub, email: claims.email_verified === true && typeof claims.email === 'string' ? claims.email : null }
  }
}
