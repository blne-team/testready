import { setupNetwork } from '@msw/cloudflare'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { audioCalls, audioProviderHandlers } from './audio-providers'
import { fishAudioDouble } from './fish-audio'
import { forgetPeople } from './api'
import { identityProvider } from './identity-provider'
import { imageProvider } from './image-provider'
import { modelProvider } from './model-provider'

// Outbound requests from the Workers under test reach only the sign-in provider, model provider, Fish Audio and image provider doubles.
const network = setupNetwork()

beforeAll(() => {
  network.configure({ onUnhandledFrame: 'error' })
  network.enable()
})

// Every test starts from the schema and catalog seed, with no accounts and fresh provider doubles.
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  network.resetHandlers(...identityProvider.handlers(), ...modelProvider.handlers(), ...fishAudioDouble.handlers(), ...imageProvider.handlers(), ...audioProviderHandlers())
  forgetPeople()
  identityProvider.reset()
  modelProvider.reset()
  fishAudioDouble.reset()
  audioCalls.length = 0
  imageProvider.reset()
})

afterEach(async () => {
  await reset()
})

afterAll(() => {
  network.disable()
})
