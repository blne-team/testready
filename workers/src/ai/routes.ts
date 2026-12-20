import { z } from 'zod'
import { Hono } from 'hono'
import {
  aiCapabilities, aiFieldLimits, aiSystemPromptLimits, aiProvidersFor, aiTaskLimits, aiUsageLimits, groupPriority, hostedAiMaxTokens, hostedAiProfileLimits as profileLimits,
  allowsAiEndpoint, hostedAiProviderIds, hostedAiProviders, hostedAiReasoningEfforts, isLocale, normalizeAiEndpoint, speechLimits, supportedLocales, textBodyBytes, type AiCapability, type Locale,
} from '@testready/shared'
import { hostedAiModelId, type TextCompletion } from './model'
import { aiCredentialNamePattern, aiKeyPattern, endpointPolicy } from './credentials'
import { HostedAiConfiguration, saveAccountAllowance, systemPromptField, type AiConfigurationError } from './settings'
import { hostedRoute, reauthorize, unchanged } from '../platform/authorization'
import { AiProviderError, fail, requestBodyLimit, type App, type RequestContext } from '../platform/http'
import { editorOf } from '../platform/site-settings'
import { withinAiBurst, type AiAdmission } from './burst'
import { probeAudio } from './capabilities'
import { idField, idParam, notFound, numberParam, parsed, parseValue, revisionField } from '../platform/request'

export const aiManagerRoutes = new Hono<App>()
const route = hostedRoute(aiManagerRoutes)

const bounded = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max)
const boundedInteger = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max)
const dailyTokensField = boundedInteger({ min: aiUsageLimits.minDailyTokens, max: aiUsageLimits.maxDailyTokens })
const nameField = z.string().trim().regex(aiCredentialNamePattern)

/** A public HTTPS API base URL, normalized; the deployment still has to approve it. */
const endpointField = z.string().transform((value, context) =>
  normalizeAiEndpoint(value) ?? (context.addIssue({ code: 'custom', message: 'Not a public HTTPS endpoint' }), z.NEVER))

/** A model profile's settings: a text provider, the key it connects with, its model and request settings. */
const settingsShape = {
  revision: revisionField,
  provider: z.enum(hostedAiProviderIds),
  credentialId: idField,
  model: z.string().regex(hostedAiModelId),
  temperature: bounded(profileLimits.temperature).nullable(),
  topP: bounded(profileLimits.topP).nullable(),
  maxTokens: z.number().int().min(1).max(hostedAiMaxTokens).nullable(),
  reasoningEffort: z.enum(hostedAiReasoningEfforts).nullable(),
  timeoutSeconds: boundedInteger(profileLimits.timeoutSeconds),
  retries: boundedInteger(profileLimits.retries),
}

const voiceField = z.string().trim().min(1).max(aiFieldLimits.voiceChars)

const bodies = {
  connection: z.strictObject({ revision: revisionField, provider: z.enum(hostedAiProviderIds), credentialId: idField }),
  test: z.strictObject(settingsShape),
  profile: z.strictObject({ ...settingsShape, name: nameField, makeDefault: z.boolean() }),
  credential: z.strictObject({ revision: revisionField, id: idField, endpoint: endpointField, name: nameField, apiKey: z.string().regex(aiKeyPattern) }),
  rotation: z.strictObject({ revision: revisionField, apiKey: z.string().regex(aiKeyPattern) }),
  media: z.strictObject({
    revision: revisionField, provider: z.enum(aiCapabilities.flatMap(capability => aiProvidersFor<AiCapability>(capability))),
    credentialId: idField, model: z.string().regex(hostedAiModelId), voice: voiceField.nullable(),
    /** Speech's voices of particular languages, one per language at most; empty for other capabilities. */
    voices: z.array(z.strictObject({
      language: z.custom<Locale>(isLocale), voice: voiceField,
      speed: z.number().min(speechLimits.speed.min).max(speechLimits.speed.max).multipleOf(speechLimits.speed.step),
    }))
      .max(supportedLocales.length).refine(voices => new Set(voices.map(voice => voice.language)).size === voices.length),
  }),
  /** A group's profile, priority among overlapping groups and daily allowance; all null remove the group's assignment. */
  group: z.strictObject({
    revision: revisionField, profileId: idField.nullable(), priority: boundedInteger(groupPriority).nullable(), dailyTokens: dailyTokensField.nullable(),
  }).refine(body => (body.profileId === null) === (body.priority === null) && (body.profileId === null) === (body.dailyTokens === null)),
  usage: z.strictObject({ revision: revisionField, dailyTokens: dailyTokensField }),
  systemPrompt: z.strictObject({ revision: revisionField, systemPrompt: systemPromptField }),
  account: z.strictObject({ dailyTokens: dailyTokensField.nullable(), expected: dailyTokensField.nullable() }),
}

const capabilityParam = (c: RequestContext) => parseValue(z.enum(aiCapabilities), c.req.param('capability'))
const revisionQuery = (c: RequestContext) => numberParam(c.req.query('revision'), 0)

/** The configuration as stored, when it is still at the revision the editor read: checked before any provider call. */
async function requestedConfiguration(c: RequestContext, revision: number) {
  const configuration = await HostedAiConfiguration.manage(c.env)
  return configuration.revision === revision ? configuration : null
}

async function view(c: RequestContext) {
  return c.json(await (await HostedAiConfiguration.manage(c.env)).view(await editorOf(c)))
}


/**
 * Settings the editor has to change: an endpoint the deployment does not approve, or a model pi does not list or the
 * provider refuses; a 400 whichever finds it.
 */
const configurationError = (c: RequestContext, error: AiConfigurationError) => fail(c, error, 400)

/** Calls the provider within the editor's burst limit, then rechecks the editor's access, which the call may have outlasted. */
async function verifyProvider<T>(c: RequestContext, action: (admission: AiAdmission) => Promise<T>): Promise<
  { result: T; response?: never } | { response: Response; result?: never }
> {
  const admission = await withinAiBurst(c.env, c.get('actor').id)
  if (!admission) return { response: fail(c, 'rate_limited', 429) }
  try {
    const result = await action(admission)
    const after = await reauthorize(c, 'ai.config.write')
    return after.response ? { response: after.response } : { result }
  } catch (error) {
    if (!(error instanceof AiProviderError)) throw error
    const after = await reauthorize(c, 'ai.config.write')
    if (after.response) return { response: after.response }
    const { status } = error
    if (status === 401 || status === 403) return { response: fail(c, 'ai_provider_auth', 502) }
    if (status === 400 || status === 422) return { response: configurationError(c, 'ai_provider_settings') }
    return { response: fail(c, 'ai_provider_failed', 502) }
  }
}

function probe(complete: TextCompletion) {
  return complete.object({ system: 'This is a connection test. Submit READY using the result tool.',
    prompt: 'Check connection.', maxTokens: aiTaskLimits.probeTokens, schema: z.object({ status: z.literal('READY') }) })
}

/** Tests the profile settings with a forced result tool: the check every save and connection test makes. */
async function testSettings(c: RequestContext, configuration: HostedAiConfiguration, body: z.output<typeof bodies.test>) {
  const connection = await configuration.connect(body)
  if (!connection) return fail(c, 'invalid_request', 400)
  if ('error' in connection) return configurationError(c, connection.error)
  return (await verifyProvider(c, () => probe(connection.complete))).response
}

route('GET', '/ai', 'ai.config.read', c => view(c))

route('PUT', '/ai/profiles/:id', 'ai.config.write', async c => {
  const id = idParam(c, 'id')
  const body = await parsed(c, bodies.profile)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  if (configuration.nameInUse(id, body.name)) return fail(c, 'ai_profile_name_taken', 400)
  const refused = await testSettings(c, configuration, body)
  if (refused) return refused
  return await configuration.saveProfile(id, body, await editorOf(c)) ? view(c) : unchanged(c)
})

route('DELETE', '/ai/profiles/:id', 'ai.config.write', async c => {
  const id = idParam(c, 'id')
  const configuration = await requestedConfiguration(c, revisionQuery(c))
  if (!configuration) return fail(c, 'management_conflict', 409)
  if (!configuration.hasProfile(id)) return notFound(c)
  if (configuration.profileInUse(id)) return fail(c, 'ai_profile_in_use', 409)
  return await configuration.deleteProfile(id, await editorOf(c)) ? view(c) : unchanged(c)
})

route('POST', '/ai/test', 'ai.config.write', async c => {
  const body = await parsed(c, bodies.test)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  return await testSettings(c, configuration, body) ?? c.json({ ok: true })
})

route('POST', '/ai/models', 'ai.config.write', async c => {
  const { provider, credentialId, revision } = await parsed(c, bodies.connection)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  const request = await verifyProvider(c, () => configuration.listModels(provider, credentialId))
  if (request.response) return request.response
  if (!request.result) return fail(c, 'invalid_request', 400)
  if ('error' in request.result) return configurationError(c, request.result.error)
  return c.json({ models: request.result.models })
})

route('POST', '/ai/credentials', 'ai.config.write', async c => {
  const body = await parsed(c, bodies.credential)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  if (!allowsAiEndpoint(endpointPolicy(c.env), body.endpoint)) return fail(c, 'ai_endpoint_unavailable', 400)
  if (configuration.credentialNameInUse(body.endpoint, body.name)) return fail(c, 'ai_credential_name_taken', 400)
  if (configuration.hasCredential(body.id)) return fail(c, 'management_conflict', 409)
  return await configuration.addCredential(body, await editorOf(c)) ? view(c) : unchanged(c)
})

route('PUT', '/ai/credentials/:id', 'ai.config.write', async c => {
  const id = idParam(c, 'id')
  const { apiKey, revision } = await parsed(c, bodies.rotation)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  const rotation = await configuration.prepareCredentialRotation(id, apiKey)
  if (!rotation) return notFound(c)
  if (rotation.error) return configurationError(c, rotation.error)
  const test = await verifyProvider(c, admission => Promise.all([
    ...rotation.completions.map(probe),
    ...rotation.audio.map(setting => probeAudio(setting, apiKey, admission, c.req.raw.signal)),
  ]))
  if (test.response) return test.response
  return await configuration.rotateCredential(id, rotation.sealedKey, await editorOf(c)) ? view(c) : unchanged(c)
})

route('DELETE', '/ai/credentials/:id', 'ai.config.write', async c => {
  const id = idParam(c, 'id')
  const configuration = await requestedConfiguration(c, revisionQuery(c))
  if (!configuration) return fail(c, 'management_conflict', 409)
  if (!configuration.hasCredential(id)) return notFound(c)
  if (configuration.credentialInUse(id)) return fail(c, 'ai_credential_in_use', 409)
  return await configuration.deleteCredential(id, await editorOf(c)) ? view(c) : unchanged(c)
})

route('PUT', '/ai/media/:capability', 'ai.config.write', async c => {
  const capability: AiCapability = capabilityParam(c)
  const { revision, ...input } = await parsed(c, bodies.media)
  if (!(aiProvidersFor(capability) as string[]).includes(input.provider)) return fail(c, 'invalid_request', 400)
  if (capability !== 'speech' && input.voices.length) return fail(c, 'invalid_request', 400)
  // A provider that takes no pace speaks every language at its own.
  if (!hostedAiProviders[input.provider].speechSpeed && input.voices.some(voice => voice.speed !== speechLimits.speed.normal)) return fail(c, 'invalid_request', 400)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  const media = await configuration.prepareMedia(capability, input)
  if (!media) return fail(c, 'invalid_request', 400)
  if ('error' in media) return configurationError(c, media.error)
  if (capability !== 'image') {
    const test = await verifyProvider(c, admission => probeAudio(media.setting, media.apiKey, admission, c.req.raw.signal))
    if (test.response) return test.response
  }
  return await configuration.saveMedia(media.setting, await editorOf(c)) ? view(c) : unchanged(c)
})

route('DELETE', '/ai/media/:capability', 'ai.config.write', async c => {
  const capability = capabilityParam(c)
  const configuration = await requestedConfiguration(c, revisionQuery(c))
  if (!configuration) return fail(c, 'management_conflict', 409)
  if (!configuration.offers(capability)) return notFound(c)
  return await configuration.removeMedia(capability, await editorOf(c)) ? view(c) : unchanged(c)
})

route('PUT', '/ai/groups/:groupId', 'ai.config.write', async c => {
  const groupId = idParam(c, 'groupId')
  const { revision, ...assignment } = await parsed(c, bodies.group)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  const editor = await editorOf(c)
  if (!await configuration.canAssignGroup(groupId, editor)) return notFound(c)
  // Removing an assignment the group does not have finds nothing to remove; assigning needs a profile that exists.
  if (assignment.profileId === null && !configuration.groupAssigned(groupId)) return notFound(c)
  if (assignment.profileId !== null && !configuration.hasProfile(assignment.profileId)) return fail(c, 'invalid_request', 400)
  return await configuration.assignGroup(groupId, assignment, editor) ? view(c) : unchanged(c)
})

route('PUT', '/ai/usage', 'ai.config.write', async c => {
  const { dailyTokens, revision } = await parsed(c, bodies.usage)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  return await configuration.saveDailyTokens(dailyTokens, await editorOf(c)) ? view(c) : unchanged(c)
})

route('PUT', '/ai/system-prompt', 'ai.config.write', requestBodyLimit(textBodyBytes(aiSystemPromptLimits.chars)), async c => {
  const { systemPrompt, revision } = await parsed(c, bodies.systemPrompt)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return fail(c, 'management_conflict', 409)
  return await configuration.saveSystemPrompt(systemPrompt, await editorOf(c)) ? view(c) : unchanged(c)
})

route('PUT', '/ai/accounts/:id', 'ai.config.write', async c => {
  const id = idParam(c, 'id')
  const allowance = await saveAccountAllowance(c.env.DB, id, await parsed(c, bodies.account), await editorOf(c))
  if (allowance) return c.json(allowance)
  const directory = (await reauthorize(c, 'accounts.read')).response
  return directory ?? unchanged(c, async () => !!await c.env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(id).first())
})
