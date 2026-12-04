import { setupNetwork } from '@msw/cloudflare'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { fishAudioDouble } from './fish-audio'
import { identityProvider } from './identity-provider'
import { imageProvider } from './image-provider'
import { modelProvider } from './model-provider'
import { workersAi } from './workers-ai'

// Outbound requests from the Workers under test reach only the identity, model provider, Fish Audio and image provider doubles.
const network = setupNetwork()

beforeAll(() => {
  network.configure({ onUnhandledFrame: 'error' })
  network.enable()
})

// Every test starts from the schema and catalog seed, with no accounts and fresh provider doubles.
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  network.resetHandlers(...identityProvider.handlers(), ...modelProvider.handlers(), ...fishAudioDouble.handlers(), ...imageProvider.handlers())
  identityProvider.reset()
  modelProvider.reset()
  workersAi.reset()
  fishAudioDouble.reset()
  imageProvider.reset()
})

afterEach(async () => {
  await reset()
})

afterAll(() => {
  network.disable()
})
