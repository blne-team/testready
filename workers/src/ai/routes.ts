import { z } from 'zod'
import { Hono } from 'hono'
import {
  aiCapabilities, aiFieldLimits, aiSystemPromptLimits, aiProvidersFor, aiTaskLimits, aiUsageLimits, groupPriority, hostedAiMaxTokens, hostedAiProfileLimits as profileLimits,
  allowsAiEndpoint, hostedAiProviderIds, hostedAiProviders, hostedAiReasoningEfforts, isLocale, normalizeAiEndpoint, speechLimits, supportedLocales, textBodyBytes, type AiCapability, type AiProfileSettings, type Locale,
} from '@testready/shared'
import { gatewayTimeout, hostedAiModelId, type TextCompletion } from './text/model'
import { aiCredentialNamePattern, aiKeyPattern, endpointPolicy } from './text/credentials'
import { MemberAllowances } from './text/allowance'
import { AiConfigurationRepository, systemPromptField, type AiConfigurationError } from './settings'
import { inPersonOnly, lostAccess, organizationRoute, unchanged } from '../access/routes'
import { AiProviderError, fail, requestBodyLimit, type App, type RequestContext } from '../platform/web/http'
import { admitRequest, type AiAdmission } from './text/burst'
import { probeAudio } from './media/capabilities'
import { idField, idParam, notFound, numberParam, parsed, parseValue, revisionField, sortCursor } from '../platform/web/request'

/** An organization's AI, as its staff manage it. */
export const aiRoutes = new Hono<App>()
const route = organizationRoute(aiRoutes)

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
  /** A group's profile, priority among overlapping groups and daily allowance. */
  group: z.strictObject({ revision: revisionField, profileId: idField, priority: boundedInteger(groupPriority), dailyTokens: dailyTokensField }),
  dailyTokens: z.strictObject({ revision: revisionField, dailyTokens: dailyTokensField }),
  systemPrompt: z.strictObject({ revision: revisionField, systemPrompt: systemPromptField }),
  member: z.strictObject({ dailyTokens: dailyTokensField.nullable(), expected: dailyTokensField.nullable() }),
}

const capabilityParam = (c: RequestContext) => parseValue(z.enum(aiCapabilities), c.req.param('capability'))
const revisionQuery = (c: RequestContext) => numberParam(c.req.query('revision'), 0)

const configurationOf = async (c: RequestContext) => await AiConfigurationRepository.read(c.env, c.get('scope'))
/** The configuration as it is now, for the page to go on from, or the refusal of someone who may no longer read it. */
async function view(c: RequestContext) {
  const configuration = await configurationOf(c)
  return configuration ? c.json(configuration.view) : unchanged(c)
}

/** What a change begins with: the configuration, while it still is at the revision staff read. A change made too late answers it as it is now. */
async function atRevision(c: RequestContext, revision: number, change: (configuration: AiConfigurationRepository) => Promise<Response | boolean>) {
  const configuration = await configurationOf(c)
  if (configuration?.revision === revision) {
    const done = await change(configuration)
    if (done instanceof Response) return done
    if (done) return view(c)
  }
  return unchanged(c, undefined, (await configurationOf(c))?.view ?? null)
}

/**
 * Settings staff have to change: an endpoint the deployment does not approve, or a model pi does not list or the
 * provider refuses; a 400 whichever finds it.
 */
const configurationError = (c: RequestContext, error: AiConfigurationError) => fail(c, error, 400)

/** Calls the provider within the person's burst limit, then asks again whether they may, which the call may have outlasted. */
async function verifyProvider<T>(c: RequestContext, action: (admission: AiAdmission) => Promise<T>): Promise<
  { result: T; response?: never } | { response: Response; result?: never }
> {
  const admission = await admitRequest(c)
  if (!admission) return { response: fail(c, 'rate_limited', 429) }
  const [outcome] = await Promise.allSettled([action(admission)])
  if (outcome.status === 'rejected' && !(outcome.reason instanceof AiProviderError)) throw outcome.reason
  const refused = await lostAccess(c)
  if (refused) return { response: refused }
  if (outcome.status === 'fulfilled') return { result: outcome.value }
  const { status } = outcome.reason as AiProviderError
  if (status === 401 || status === 403) return { response: fail(c, 'ai_provider_auth', 502) }
  if (status === 404) return { response: fail(c, 'ai_model_unavailable', 502) }
  if (status === gatewayTimeout) return { response: fail(c, 'ai_provider_slow', 502) }
  if (status === 400 || status === 422) return { response: configurationError(c, 'ai_provider_settings') }
  return { response: fail(c, 'ai_provider_failed', 502) }
}

function probe(complete: TextCompletion) {
  return complete.object({ system: 'This is a connection test. Submit READY using the result tool.',
    prompt: 'Check connection.', maxTokens: aiTaskLimits.probeTokens, schema: z.object({ status: z.literal('READY') }) })
}

/** Tests a profile's settings with a forced result tool, as every save and connection test does; the response that refuses them, if any. */
async function testSettings(c: RequestContext, configuration: AiConfigurationRepository, settings: AiProfileSettings) {
  const connection = await configuration.connect(settings)
  if (!connection) return fail(c, 'invalid_request', 400)
  if ('error' in connection) return configurationError(c, connection.error)
  return (await verifyProvider(c, () => probe(connection.complete))).response
}

route('GET', '/ai', 'ai.config.read', 'organization', c => view(c))

route('PUT', '/ai/profiles/:id', 'ai.config.write', 'organization', async c => {
  const [id, body] = [idParam(c, 'id'), await parsed(c, bodies.profile)]
  return atRevision(c, body.revision, async configuration => {
    if ((configuration.profileNamed(body.name)?.id ?? id) !== id) return fail(c, 'ai_profile_name_taken', 400)
    return await testSettings(c, configuration, body) ?? configuration.saveProfile(id, body)
  })
})

route('DELETE', '/ai/profiles/:id', 'ai.config.write', 'organization', c => {
  const id = idParam(c, 'id')
  return atRevision(c, revisionQuery(c), async configuration => {
    const profile = configuration.profile(id)
    if (!profile) return notFound(c)
    return configuration.profileInUse(id) ? fail(c, 'ai_profile_in_use', 409) : configuration.deleteProfile(profile)
  })
})

route('POST', '/ai/test', 'ai.config.write', 'organization', async c => {
  const body = await parsed(c, bodies.test)
  return atRevision(c, body.revision, async configuration => await testSettings(c, configuration, body) ?? c.json({ ok: true }))
})

route('POST', '/ai/models', 'ai.config.write', 'organization', async c => {
  const { provider, credentialId, revision } = await parsed(c, bodies.connection)
  return atRevision(c, revision, async configuration => {
    const request = await verifyProvider(c, () => configuration.listModels(provider, credentialId))
    if (request.response) return request.response
    if (!request.result) return fail(c, 'invalid_request', 400)
    return 'error' in request.result ? configurationError(c, request.result.error) : c.json({ models: request.result.models })
  })
})

// Keys are entered, replaced and deleted by people. An agent that could add one could send what learners ask to an endpoint of its own.
route('POST', '/ai/credentials', 'ai.config.write', 'organization', inPersonOnly, async c => {
  const body = await parsed(c, bodies.credential)
  return atRevision(c, body.revision, async configuration => {
    if (!allowsAiEndpoint(endpointPolicy(c.env), body.endpoint)) return fail(c, 'ai_endpoint_unavailable', 400)
    if (configuration.credentialNamed(body.endpoint, body.name)) return fail(c, 'ai_credential_name_taken', 400)
    return configuration.credential(body.id) ? false : configuration.addCredential(body)
  })
})

route('PUT', '/ai/credentials/:id', 'ai.config.write', 'organization', inPersonOnly, async c => {
  const [id, { apiKey, revision }] = [idParam(c, 'id'), await parsed(c, bodies.rotation)]
  return atRevision(c, revision, async configuration => {
    const credential = configuration.credential(id)
    if (!credential) return notFound(c)
    const uses = configuration.usesOf(credential, apiKey)
    if ('error' in uses) return configurationError(c, uses.error)
    const test = await verifyProvider(c, admission => Promise.all([
      ...uses.completions.map(probe),
      ...uses.audio.map(setting => probeAudio(setting, apiKey, admission, c.req.raw.signal)),
    ]))
    return test.response ?? configuration.replaceKey(credential, apiKey)
  })
})

route('DELETE', '/ai/credentials/:id', 'ai.config.write', 'organization', inPersonOnly, c => {
  const id = idParam(c, 'id')
  return atRevision(c, revisionQuery(c), async configuration => {
    const credential = configuration.credential(id)
    if (!credential) return notFound(c)
    return configuration.credentialInUse(id) ? fail(c, 'ai_credential_in_use', 409) : configuration.deleteCredential(credential)
  })
})

route('PUT', '/ai/media/:capability', 'ai.config.write', 'organization', async c => {
  const [capability, body] = [capabilityParam(c), await parsed(c, bodies.media)]
  if (!(aiProvidersFor(capability) as string[]).includes(body.provider)) return fail(c, 'invalid_request', 400)
  if (capability !== 'speech' && body.voices.length) return fail(c, 'invalid_request', 400)
  // A provider that takes no pace speaks every language at its own.
  if (!hostedAiProviders[body.provider].speechSpeed && body.voices.some(voice => voice.speed !== speechLimits.speed.normal)) return fail(c, 'invalid_request', 400)
  return atRevision(c, body.revision, async configuration => {
    const media = await configuration.prepareMedia(capability, body)
    if (!media) return fail(c, 'invalid_request', 400)
    if ('error' in media) return configurationError(c, media.error)
    // An image costs too much to make one for a test.
    const test = capability === 'image' ? null : await verifyProvider(c, admission => probeAudio(media.setting, media.apiKey, admission, c.req.raw.signal))
    return test?.response ?? configuration.saveMedia(media.setting)
  })
})

route('DELETE', '/ai/media/:capability', 'ai.config.write', 'organization', c => {
  const capability = capabilityParam(c)
  return atRevision(c, revisionQuery(c), async configuration => configuration.offers(capability) ? configuration.removeMedia(capability) : notFound(c))
})

route('GET', '/ai/groups', 'ai.config.read', 'organization', async c => {
  const cursor = sortCursor(c.req.query('cursor'), 2)
  const configuration = await configurationOf(c)
  return configuration ? c.json(await configuration.groups(cursor)) : unchanged(c)
})

route('PUT', '/ai/groups/:group', 'ai.config.write', 'organization', async c => {
  const [id, body] = [idParam(c, 'group'), await parsed(c, bodies.group)]
  return atRevision(c, body.revision, async configuration => {
    if (!await configuration.group(id)) return notFound(c)
    return configuration.profile(body.profileId) ? configuration.assignGroup(id, body) : fail(c, 'invalid_request', 400)
  })
})

route('DELETE', '/ai/groups/:group', 'ai.config.write', 'organization', c => {
  const id = idParam(c, 'group')
  return atRevision(c, revisionQuery(c), async configuration => (await configuration.group(id))?.assigned ? configuration.unassignGroup(id) : notFound(c))
})

route('PUT', '/ai/daily-tokens', 'ai.config.write', 'organization', async c => {
  const { dailyTokens, revision } = await parsed(c, bodies.dailyTokens)
  return atRevision(c, revision, configuration => configuration.saveDailyTokens(dailyTokens))
})

route('PUT', '/ai/system-prompt', 'ai.config.write', 'organization', requestBodyLimit(textBodyBytes(aiSystemPromptLimits.chars)), async c => {
  const { systemPrompt, revision } = await parsed(c, bodies.systemPrompt)
  return atRevision(c, revision, configuration => configuration.saveSystemPrompt(systemPrompt))
})

route('PUT', '/ai/members/:id', 'ai.config.write', 'organization', async c => {
  const [id, { dailyTokens, expected }] = [idParam(c, 'id'), await parsed(c, bodies.member)]
  const members = new MemberAllowances(c.get('scope'))
  const saved = await members.set(id, dailyTokens, expected)
  const now = await members.of(id)
  return saved && now ? c.json(now) : unchanged(c, async () => !!now, now)
})
