import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie } from 'hono/cookie'
import { aiTraceRetentionLimits, isHostedAiProvider, type ExternalAiProvider } from '../../../packages/shared/src/hosted-ai'
import { hostedAiMaxTokens, hostedAiReasoningEfforts, workersAiReasoningEfforts, type HostedAiSettings } from '../../../packages/shared/src/saas'
import { AiProviderError, hostedAiModelId, type TextCompletion } from './model'
import { aiCredentialIdPattern, aiCredentialNamePattern, aiKeyPattern } from './credentials'
import { HostedAiConfiguration, type AiConfigurationError } from './settings'
import { readTraceRetention, updateTraceRetention } from './trace-retention'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { badRequest, fields, integer, payload, textField, uuid, type App, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'

export const aiManagerRoutes = new Hono<App>()
const route = hostedRoute(aiManagerRoutes)
const requestLimit = bodyLimit({ maxSize: 8 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) })

function readCredential(body: Record<string, unknown>) {
  const credentialId = body.credentialId == null ? null : textField(body.credentialId, aiCredentialIdPattern)
  if (body.newCredential === undefined) return { credentialId }
  if (credentialId !== null) return badRequest()
  const input = fields(body.newCredential)
  return { credentialId, newCredential: {
    name: textField(typeof input.name === 'string' ? input.name.trim() : input.name, aiCredentialNamePattern),
    apiKey: textField(input.apiKey, aiKeyPattern),
  } }
}

function readEndpoint(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 500) return badRequest()
  return value
}

function boundedInteger(value: unknown, min: number, max: number) {
  const number = integer(value, min)
  return number <= max ? number : badRequest()
}

function optionalNumber(value: unknown, min: number, max: number) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return badRequest()
  return value
}

function readExternalProvider(value: unknown): ExternalAiProvider {
  return isHostedAiProvider(value) && value !== 'workers-ai' ? value : badRequest()
}

function readSettings(body: Record<string, unknown>, credentialId: string | null): HostedAiSettings {
  const { provider, reasoningEffort } = body
  if (!isHostedAiProvider(provider)) return badRequest()
  const external = provider !== 'workers-ai'
  const efforts = external ? hostedAiReasoningEfforts : workersAiReasoningEfforts
  const effort = efforts.find(level => level === reasoningEffort)
  if (reasoningEffort !== null && !effort) return badRequest()
  return {
    provider, model: textField(body.model, hostedAiModelId),
    temperature: optionalNumber(body.temperature, 0, 2), topP: optionalNumber(body.topP, 0.001, 1),
    maxTokens: body.maxTokens === null ? null : boundedInteger(body.maxTokens, 1, hostedAiMaxTokens),
    endpoint: external ? readEndpoint(body.endpoint) : null,
    credentialId: external ? credentialId : null,
    reasoningEffort: effort ?? null,
    timeoutSeconds: external ? boundedInteger(body.timeoutSeconds, 5, 60) : 30,
    retries: external ? boundedInteger(body.retries, 0, 2) : 0,
  }
}

async function requestedConfiguration(c: RequestContext, revision: unknown) {
  const expected = integer(revision, 0)
  const configuration = await HostedAiConfiguration.manage(c.env)
  return configuration.revision === expected ? configuration : null
}

function profileId(configuration: HostedAiConfiguration, value: unknown) {
  if (typeof value !== 'string' || (!configuration.hasProfile(value) && !uuid.test(value))) return badRequest()
  return value
}

function view(c: RequestContext, configuration: HostedAiConfiguration) {
  return configuration.view(c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
}

function configurationError(c: RequestContext, error: AiConfigurationError) {
  return c.json({ error }, error === 'ai_unavailable' ? 503 : 400)
}

async function verifyProvider<T>(c: RequestContext, action: () => Promise<T>): Promise<
  { result: T; response?: never } | { response: Response; result?: never }
> {
  const limiter = c.env.LEARNING_AI_LIMIT
  if (!limiter) return { response: c.json({ error: 'ai_unavailable' }, 503) }
  const { success } = await limiter.limit({ key: `manager-ai:${c.get('actor').id}` })
  if (!success) return { response: c.json({ error: 'rate_limited' }, 429) }
  const before = await reauthorize(c, 'ai.configure')
  if (before.response) return { response: before.response }
  try {
    const result = await action()
    const after = await reauthorize(c, 'ai.configure')
    return after.response ? { response: after.response } : { result }
  } catch (error) {
    const after = await reauthorize(c, 'ai.configure')
    if (after.response) return { response: after.response }
    const status = error instanceof AiProviderError ? error.status : undefined
    if (status === 401 || status === 403) return { response: c.json({ error: 'ai_provider_auth' }, 502) }
    if (status === 400 || status === 422) return { response: c.json({ error: 'ai_provider_settings' }, 502) }
    return { response: c.json({ error: 'ai_provider_failed' }, 502) }
  }
}

function probe(complete: TextCompletion) {
  return complete({ system: 'This is a connection test. Reply with READY.', prompt: 'Check connection.', maxTokens: 2048 })
}

route('GET', '/ai', 'ai.config', async c => c.json(await view(c, await HostedAiConfiguration.manage(c.env))))

route('PUT', '/ai', 'ai.configure', requestLimit, async c => {
  const body = await payload(c)
  const { credentialId, newCredential } = readCredential(body)
  const settings = readSettings(body, credentialId)
  if (settings.provider === 'workers-ai' && (credentialId || newCredential)) return badRequest()
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const id = profileId(configuration, body.profileId)
  const name = textField(typeof body.name === 'string' ? body.name.trim() : body.name, aiCredentialNamePattern)
  if (typeof body.makeDefault !== 'boolean') return badRequest()
  if (configuration.nameInUse(id, name)) return c.json({ error: 'ai_profile_name_taken' }, 400)
  const connection = await configuration.connect(settings, newCredential)
  if (connection.error) return configurationError(c, connection.error)
  const test = await verifyProvider(c, () => probe(connection.complete))
  if (test.response) return test.response
  const saved = await configuration.saveProfile({ profileId: id, name, makeDefault: body.makeDefault, newCredential },
    settings, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  const authorization = await reauthorize(c, 'ai.configure')
  if (authorization.response) return authorization.response
  if (!saved) return c.json({ error: 'management_conflict' }, 409)
  return c.json(await view(c, await HostedAiConfiguration.manage(c.env)))
})

route('PUT', '/ai/credentials/:credentialId', 'ai.configure', requestLimit, async c => {
  const id = textField(c.req.param('credentialId'), aiCredentialIdPattern)
  const body = await payload(c)
  const apiKey = textField(body.apiKey, aiKeyPattern)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const rotation = await configuration.prepareCredentialRotation(id, apiKey)
  if (!rotation) return c.json({ error: 'not_found' }, 404)
  const test = await verifyProvider(c, () => Promise.all(rotation.completions.map(probe)))
  if (test.response) return test.response
  const saved = await configuration.rotateCredential(id, rotation, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  const authorization = await reauthorize(c, 'ai.configure')
  if (authorization.response) return authorization.response
  if (!saved) return c.json({ error: 'management_conflict' }, 409)
  return c.json(await view(c, await HostedAiConfiguration.manage(c.env)))
})

route('PUT', '/ai/groups/:groupId', 'ai.configure', requestLimit, async c => {
  const groupId = textField(c.req.param('groupId'), uuid)
  const body = await payload(c)
  const revision = integer(body.revision, 0)
  const actor = c.get('actor').id
  const session = getCookie(c, SESSION_COOKIE)!
  const configuration = await HostedAiConfiguration.manage(c.env)
  if (!(await configuration.canAssignGroup(groupId, actor, session))) {
    const authorization = await reauthorize(c, 'ai.configure')
    return authorization.response ?? c.json({ error: 'not_found' }, 404)
  }
  if (configuration.revision !== revision) return c.json({ error: 'management_conflict' }, 409)
  const id = body.profileId === null ? null : profileId(configuration, body.profileId)
  if (id !== null && !configuration.hasProfile(id)) return badRequest()
  const priority = id === null ? null : boundedInteger(body.priority, 1, 1_000_000)
  const saved = await configuration.assignGroup(groupId, { profileId: id, priority, revision: configuration.revision }, actor, session)
  const authorization = await reauthorize(c, 'ai.configure')
  if (authorization.response) return authorization.response
  const latest = await HostedAiConfiguration.manage(c.env)
  if (!saved) {
    if (!(await latest.canAssignGroup(groupId, actor, session))) return c.json({ error: 'not_found' }, 404)
    if (latest.revision !== configuration.revision) return c.json({ error: 'management_conflict' }, 409)
    if (id !== null) return c.json({ error: 'ai_priority_taken' }, 400)
  }
  return c.json(await view(c, latest))
})

route('PUT', '/ai/trace-retention', 'ai.configure', requestLimit, async c => {
  const body = fields(await payload(c))
  const days = integer(body.days, aiTraceRetentionLimits.minDays)
  if (days > aiTraceRetentionLimits.maxDays) return badRequest()
  const saved = await updateTraceRetention(c.env.DB, { days, revision: integer(body.revision, 0) }, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
  if (!saved) return (await reauthorize(c, 'ai.configure')).response ?? c.json({ error: 'management_conflict' }, 409)
  return c.json(await readTraceRetention(c.env.DB))
})

route('POST', '/ai/models', 'ai.configure', requestLimit, async c => {
  const body = await payload(c)
  const provider = readExternalProvider(body.provider)
  const endpoint = readEndpoint(body.endpoint)
  const { credentialId, newCredential } = readCredential(body)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const request = await verifyProvider(c, () => configuration.listModels(provider, endpoint, credentialId, newCredential))
  if (request.response) return request.response
  if ('error' in request.result) return configurationError(c, request.result.error)
  return c.json({ models: request.result.models })
})

route('POST', '/ai/test', 'ai.configure', requestLimit, async c => {
  const body = await payload(c)
  const { credentialId, newCredential } = readCredential(body)
  const settings = readSettings(body, credentialId)
  if (settings.provider === 'workers-ai' && (credentialId || newCredential)) return badRequest()
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const connection = await configuration.connect(settings, newCredential)
  if (connection.error) return configurationError(c, connection.error)
  const test = await verifyProvider(c, () => probe(connection.complete))
  return test.response ?? c.json({ ok: true })
})
