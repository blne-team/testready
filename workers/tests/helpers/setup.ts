import { applyD1Migrations, reset } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterAll, beforeAll, beforeEach } from 'vitest'
import { fishAudioDouble } from './fish-audio'
import { forgetPeople } from './api'
import { identityProvider } from './identity-provider'
import { imageProvider } from './image-provider'
import { modelProvider } from './model-provider'
import { network } from './network'

// Outbound requests from the Workers under test reach only the sign-in provider, model provider, Fish Audio and image
// provider doubles, and the doubles a test file adds. Each test file starts from empty bindings with the schema loaded
// once; its tests share that database, so each test creates the accounts
// and content it uses and reads only those.
beforeAll(async () => {
  network.configure({ onUnhandledFrame: 'error' })
  network.enable()
  await reset()
  await applyD1Migrations(env.DB, env.SCHEMA_MIGRATIONS)
})

// Every test starts with fresh provider doubles and no signed-in people.
beforeEach(async () => {
  network.resetHandlers(...identityProvider.handlers(), ...modelProvider.handlers(), ...fishAudioDouble.handlers(), ...imageProvider.handlers())
  forgetPeople()
  identityProvider.reset()
  modelProvider.reset()
  fishAudioDouble.reset()
  imageProvider.reset()
})

afterAll(() => {
  network.disable()
})
