import { env } from 'cloudflare:workers'
import { newId } from '@testready/shared'
import { http } from 'msw'
import { sealClientSecret } from '../../src/platform/sign-in-providers'
import { identityProviderDouble } from '../fixtures/identity-provider'

export type { IdentityClaims } from '../fixtures/identity-provider'

const client = {
  issuer: 'https://id.example.test', clientId: 'testready-integration', clientSecret: 'integration-only',
  callbackUrl: `${env.APP_ORIGIN}/api/v1/auth/provider/callback`,
}
const provider = identityProviderDouble(client)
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
