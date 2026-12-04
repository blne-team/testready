import { setupNetwork } from '@msw/cloudflare'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { identityProvider } from './identity-provider'
import { modelProvider } from './model-provider'
import { workersAi } from './workers-ai'

// Outbound requests from the Workers under test reach only the identity and model provider doubles.
const network = setupNetwork()

beforeAll(() => {
  network.configure({ onUnhandledFrame: 'error' })
  network.enable()
})

// Every test starts from the schema and catalog seed, with no accounts and fresh provider doubles.
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  network.resetHandlers(...identityProvider.handlers(), ...modelProvider.handlers())
  identityProvider.reset()
  modelProvider.reset()
  workersAi.reset()
})

afterEach(async () => {
  await reset()
})

afterAll(() => {
  network.disable()
})
