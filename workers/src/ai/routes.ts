import { z } from 'zod'
import { Hono } from 'hono'
import {
  aiTaskLimits, aiUsageLimits, hostedAiMaxTokens, hostedAiProfileLimits as profileLimits, hostedAiProviderIds, hostedAiReasoningEfforts,
  normalizeAiEndpoint,
} from '@testready/shared'
import { hostedAiModelId, type TextCompletion } from './model'
import { aiCredentialIdPattern, aiCredentialNamePattern, aiKeyPattern } from './credentials'
import { HostedAiConfiguration, type AiConfigurationError } from './settings'
import { hostedRoute, reauthorize } from '../platform/authorization'
import { AiProviderError, type App, type RequestContext } from '../platform/http'
import { sessionToken } from '../platform/identity'
import { idField, idParam, notFound, parsed, parseValue, revisionField } from '../platform/request'

export const aiManagerRoutes = new Hono<App>()
const route = hostedRoute(aiManagerRoutes)

const bounded = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max)
const boundedInteger = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max)

/** A public HTTPS API base URL, normalized; the deployment still has to approve it. */
const endpointField = z.string().transform((value, context) =>
  normalizeAiEndpoint(value) ?? (context.addIssue({ code: 'custom', message: 'Not a public HTTPS endpoint' }), z.NEVER))

/**
 * The provider, endpoint and credential a request connects with: a stored or deployment credential by id, or a new key
 * to store (never both), at the configuration revision the editor read.
 */
const connectionShape = {
  revision: revisionField,
  provider: z.enum(hostedAiProviderIds),
  endpoint: endpointField,
  credentialId: z.string().regex(aiCredentialIdPattern).nullish().transform(id => id ?? null),
  newCredential: z.strictObject({ name: z.string().trim().regex(aiCredentialNamePattern), apiKey: z.string().regex(aiKeyPattern) }).optional(),
}
const oneCredential = (body: { credentialId: string | null; newCredential?: object }) => body.credentialId === null || !body.newCredential

const settingsShape = {
  ...connectionShape,
  model: z.string().regex(hostedAiModelId),
  temperature: bounded(profileLimits.temperature).nullable(),
  topP: bounded(profileLimits.topP).nullable(),
  maxTokens: z.number().int().min(1).max(hostedAiMaxTokens).nullable(),
  reasoningEffort: z.enum(hostedAiReasoningEfforts).nullable(),
  timeoutSeconds: boundedInteger(profileLimits.timeoutSeconds),
  retries: boundedInteger(profileLimits.retries),
}

const connectionBody = z.strictObject(connectionShape).refine(oneCredential)
/** A profile as the editor saves it, or tests it before saving. */
const profileBody = z.strictObject({
  ...settingsShape, profileId: idField, name: z.string().trim().regex(aiCredentialNamePattern), makeDefault: z.boolean(),
}).refine(oneCredential)
const rotationBody = z.strictObject({ revision: revisionField, apiKey: z.string().regex(aiKeyPattern) })
/** A group's profile and its priority among overlapping groups; both null remove the group's assignment. */
const groupBody = z.strictObject({
  revision: revisionField, profileId: idField.nullable(), priority: boundedInteger(profileLimits.priority).nullable(),
}).refine(body => (body.profileId === null) === (body.priority === null))
const usageBody = z.strictObject({ revision: revisionField, dailyTokens: boundedInteger({ min: aiUsageLimits.minDailyTokens, max: aiUsageLimits.maxDailyTokens }) })

/** The settings of a profile, from a validated body: the request settings and the credential chosen by id. */
function profileSettings(body: z.output<typeof profileBody>) {
  const { provider, endpoint, credentialId, model, temperature, topP, maxTokens, reasoningEffort, timeoutSeconds, retries } = body
  return { provider, endpoint, credentialId, model, temperature, topP, maxTokens, reasoningEffort, timeoutSeconds, retries }
}

/** The configuration as stored, when it is still at the revision the editor read: checked before any provider call. */
async function requestedConfiguration(c: RequestContext, revision: number) {
  const configuration = await HostedAiConfiguration.manage(c.env)
  return configuration.revision === revision ? configuration : null
}

async function view(c: RequestContext) {
  return c.json(await (await HostedAiConfiguration.manage(c.env)).view(c.get('actor').id, sessionToken(c)))
}

/** The answer when a guarded write changed nothing: the editor lost access, or the configuration moved on. */
async function conflict(c: RequestContext) {
  return (await reauthorize(c, 'ai.configure')).response ?? c.json({ error: 'management_conflict' }, 409)
}

function configurationError(c: RequestContext, error: AiConfigurationError) {
  return c.json({ error }, error === 'ai_unavailable' ? 503 : 400)
}

/** Calls the provider within the editor's burst limit, then rechecks the editor's access, which the call may have outlasted. */
async function verifyProvider<T>(c: RequestContext, action: () => Promise<T>): Promise<
  { result: T; response?: never } | { response: Response; result?: never }
> {
  const { success } = await c.env.LEARNING_AI_LIMIT.limit({ key: `manager-ai:${c.get('actor').id}` })
  if (!success) return { response: c.json({ error: 'rate_limited' }, 429) }
  try {
    const result = await action()
    const after = await reauthorize(c, 'ai.configure')
    return after.response ? { response: after.response } : { result }
  } catch (error) {
    if (!(error instanceof AiProviderError)) throw error
    const after = await reauthorize(c, 'ai.configure')
    if (after.response) return { response: after.response }
    const { status } = error
    if (status === 401 || status === 403) return { response: c.json({ error: 'ai_provider_auth' }, 502) }
    if (status === 400 || status === 422) return { response: c.json({ error: 'ai_provider_settings' }, 502) }
    return { response: c.json({ error: 'ai_provider_failed' }, 502) }
  }
}

function probe(complete: TextCompletion) {
  return complete.object({ system: 'This is a connection test. Submit READY using the result tool.',
    prompt: 'Check connection.', maxTokens: aiTaskLimits.probeTokens, schema: z.object({ status: z.literal('READY') }) })
}

route('GET', '/ai', 'ai.config', c => view(c))

route('PUT', '/ai', 'ai.configure', async c => {
  const body = await parsed(c, profileBody)
  const settings = profileSettings(body)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  if (configuration.nameInUse(body.profileId, body.name)) return c.json({ error: 'ai_profile_name_taken' }, 400)
  const connection = await configuration.connect(settings, body.newCredential)
  if (connection.error) return configurationError(c, connection.error)
  const test = await verifyProvider(c, () => probe(connection.complete))
  if (test.response) return test.response
  const saved = await configuration.saveProfile(body, settings, c.get('actor').id, sessionToken(c))
  return saved ? view(c) : conflict(c)
})

route('PUT', '/ai/credentials/:credentialId', 'ai.configure', async c => {
  const id = parseValue(z.string().regex(aiCredentialIdPattern), c.req.param('credentialId'))
  const { apiKey, revision } = await parsed(c, rotationBody)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const rotation = await configuration.prepareCredentialRotation(id, apiKey)
  if (!rotation) return notFound(c)
  if (rotation.error) return configurationError(c, rotation.error)
  const test = await verifyProvider(c, () => Promise.all(rotation.completions.map(probe)))
  if (test.response) return test.response
  const saved = await configuration.rotateCredential(id, rotation, c.get('actor').id, sessionToken(c))
  return saved ? view(c) : conflict(c)
})

route('PUT', '/ai/groups/:groupId', 'ai.configure', async c => {
  const groupId = idParam(c, 'groupId')
  const input = await parsed(c, groupBody)
  const actor = c.get('actor').id
  const session = sessionToken(c)
  const saved = await (await HostedAiConfiguration.manage(c.env)).assignGroup(groupId, input, actor, session)
  if (saved) return view(c)
  const authorization = await reauthorize(c, 'ai.configure')
  if (authorization.response) return authorization.response
  const latest = await HostedAiConfiguration.manage(c.env)
  if (!(await latest.canAssignGroup(groupId, actor, session))) return notFound(c)
  if (latest.revision !== input.revision) return c.json({ error: 'management_conflict' }, 409)
  if (input.profileId !== null && !latest.hasProfile(input.profileId)) return c.json({ error: 'invalid_request' }, 400)
  return c.json({ error: 'ai_priority_taken' }, 400)
})

route('PUT', '/ai/usage', 'ai.configure', async c => {
  const { dailyTokens, revision } = await parsed(c, usageBody)
  const saved = await HostedAiConfiguration.saveDailyTokens(c.env.DB, { dailyTokens, revision }, c.get('actor').id, sessionToken(c))
  return saved ? view(c) : conflict(c)
})

route('POST', '/ai/models', 'ai.configure', async c => {
  const { provider, endpoint, credentialId, newCredential, revision } = await parsed(c, connectionBody)
  const configuration = await requestedConfiguration(c, revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const request = await verifyProvider(c, () => configuration.listModels(provider, endpoint, credentialId, newCredential))
  if (request.response) return request.response
  if ('error' in request.result) return configurationError(c, request.result.error)
  return c.json({ models: request.result.models })
})

route('POST', '/ai/test', 'ai.configure', async c => {
  const body = await parsed(c, profileBody)
  const configuration = await requestedConfiguration(c, body.revision)
  if (!configuration) return c.json({ error: 'management_conflict' }, 409)
  const connection = await configuration.connect(profileSettings(body), body.newCredential)
  if (connection.error) return configurationError(c, connection.error)
  const test = await verifyProvider(c, () => probe(connection.complete))
  return test.response ?? c.json({ ok: true })
})
