import { setupNetwork } from '@msw/cloudflare'
import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, beforeAll, beforeEach } from 'vitest'
import { audioCalls, audioProviderHandlers } from './audio-providers'
import { fishAudioDouble } from './fish-audio'
import { forgetPeople } from './api'
import { markAudit } from './fixtures'
import { identityProvider } from './identity-provider'
import { imageProvider } from './image-provider'
import { modelProvider } from './model-provider'

// Outbound requests from the Workers under test reach only the sign-in provider, model provider, Fish Audio and image provider doubles.
const network = setupNetwork()

// Each test file starts from empty bindings with the schema and catalog seed loaded once; its tests share that database,
// so each test creates the accounts and content it uses and reads only those.
beforeAll(async () => {
  network.configure({ onUnhandledFrame: 'error' })
  network.enable()
  await reset()
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
})

// Every test starts with fresh provider doubles and no signed-in people, and reads only the audit entries it records.
beforeEach(async () => {
  await markAudit()
  network.resetHandlers(...identityProvider.handlers(), ...modelProvider.handlers(), ...fishAudioDouble.handlers(), ...imageProvider.handlers(), ...audioProviderHandlers())
  forgetPeople()
  identityProvider.reset()
  modelProvider.reset()
  fishAudioDouble.reset()
  audioCalls.length = 0
  imageProvider.reset()
})

afterAll(() => {
  network.disable()
})
