import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { aiManagerRoutes } from './ai/routes'
import { learningRoutes } from './learning/routes'
import { authoringRoutes } from './learning/authoring-routes'
import { composingRoutes } from './learning/composing-routes'
import { removeExpiredProposals } from './learning/board-proposals'
import { catalogRoutes } from './catalog/routes'
import { removeUnusedFiles } from './learning/stored-file-uses'
import { dataRoutes } from './management/data-routes'
import { contentRoutes } from './management/content-routes'
import { materialRoutes } from './management/material-routes'
import { readingRoutes } from './catalog/reading-routes'
import { ownMaterialRoutes } from './learning/own-material-routes'
import { studyRoutes } from './learning/study-routes'
import { memberRoutes } from './management/member-routes'
import { platformRoutes } from './management/platform-routes'
import { accessRoutes } from './management/access-routes'
import { settingsRoutes } from './management/settings-routes'
import { accountRoutes } from './sign-in/account-routes'
import { authRoutes } from './sign-in/auth-routes'
import { providerRoutes } from './sign-in/provider-routes'
import { hostedRoute } from './platform/authorization'
import { notFound, RequestValidationError, validationMessages } from './platform/request'
import { errorBody, fail, type App, type Bindings } from './platform/http'
import { IdentityRepository } from './platform/identity'
import { removeExpiredReceipts } from './practice/attempts'
import { removeUnfinishedSaves } from './catalog/materials'
import { practiceRoutes } from './practice/routes'
import { removeExpiredTutorRecords } from './tutor/conversations'
import { tutorSkillRoutes } from './tutor/skill-routes'
import { learningToolRoutes } from './tools/routes'
import { tutorConversationRoutes } from './tools/tutor-conversations'
import { tutorTrialRoutes } from './tools/tutor-trials'
import { accountExportRoutes } from './tools/account-export'
import OAuthProvider from '@cloudflare/workers-oauth-provider'
import { agentAccessLevels, agentLimits, dayMs, minuteMs, secondMs } from '@testready/shared'

import { agentConnectionRoutes } from './mcp/connections'
import { consentRoutes } from './mcp/consent'
import { lessonViewRoutes } from './mcp/lesson-view'
import { mcpHandler } from './mcp/server'
import { agentEndpoints } from './platform/agent-endpoints'
import { apiBase } from './platform/auth-endpoints'

/**
 * Scheduled removal of expired records and unused stored files. Each task runs to completion even when another fails;
 * the run fails, with every task's error logged, when any did.
 */
async function cleanUp(env: Bindings) {
  const tasks = {
    identity: () => new IdentityRepository(env.DB).cleanup(),
    attemptReceipts: () => removeExpiredReceipts(env.DB),
    storedFiles: () => removeUnusedFiles(env),
    materialSaves: () => removeUnfinishedSaves(env.DB),
    tutorRecords: () => removeExpiredTutorRecords(env.DB),
    proposals: () => removeExpiredProposals(env.DB),
  }
  const results = await Promise.allSettled(Object.values(tasks).map(task => task()))
  const failures = results.flatMap((result, index) => result.status === 'rejected' ? [{ task: Object.keys(tasks)[index], reason: result.reason }] : [])
  for (const { task, reason } of failures) {
    const error = reason instanceof Error ? reason : new Error(String(reason))
    console.error('TestReady cleanup failed', { task, error: error.name, message: error.message })
  }
  if (failures.length) throw new AggregateError(failures.map(failure => failure.reason), 'TestReady cleanup failed')
}

/** @internal The tests read which routes it has. */
export const app = new Hono<App>().basePath(apiBase)
const route = hostedRoute(app)

// Set on the response each route returns, including the stored objects routes serve as their own Response. The public
// site Worker adds HSTS to everything it forwards.
app.use('*', secureHeaders({
  contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
  strictTransportSecurity: false,
}))
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  if (new URL(c.req.url).origin !== c.env.APP_ORIGIN) return notFound(c)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('Origin') !== c.env.APP_ORIGIN) {
    return fail(c, 'invalid_origin', 403)
  }
  await next()
})

app.onError((error, c) => {
  if (error instanceof RequestValidationError) return fail(c, 'invalid_request', 400, { issues: validationMessages(error.issues) })
  const { status, error: code } = errorBody(c, error)
  return fail(c, code, status)
})
app.notFound(notFound)

route('GET', '/health', 'public', c => c.json({ ok: true }))

app.route('/', authRoutes)
app.route('/', providerRoutes)
app.route('/account', accountRoutes)
app.route('/platform', platformRoutes)
app.route('/', memberRoutes)
app.route('/', accessRoutes)
app.route('/', settingsRoutes)
app.route('/', contentRoutes)
app.route('/', materialRoutes)
app.route('/', readingRoutes)
app.route('/', ownMaterialRoutes)
app.route('/', studyRoutes)
app.route('/account', accountExportRoutes)
app.route('/catalog', catalogRoutes)
app.route('/', practiceRoutes)
app.route('/manager', aiManagerRoutes)
app.route('/manager', tutorSkillRoutes)
app.route('/manager', dataRoutes)
app.route('/tools', learningToolRoutes)
app.route('/', authoringRoutes)
app.route('/', composingRoutes)
app.route('/learning', learningRoutes)
app.route('/', tutorConversationRoutes)
app.route('/', tutorTrialRoutes)
app.route('/', consentRoutes)
app.route('/account', agentConnectionRoutes)
app.route('/', lessonViewRoutes(app.fetch))

/**
 * Agents connect through OAuth: the library serves discovery, client registration, tokens and revocation, and admits
 * `/api/v1/mcp` only with a verified token; everything else, including the consent API, is the app. The provider is made
 * on the first request, when the deployment's origin, which is the issuer and names the MCP resource, is known.
 */
let provider: OAuthProvider<Bindings> | undefined
function oauthProvider(env: Bindings) {
  provider ??= new OAuthProvider<Bindings>({
    apiRoute: agentEndpoints.mcp,
    apiHandler: mcpHandler(app.fetch),
    defaultHandler: { fetch: app.fetch },
    authorizeEndpoint: agentEndpoints.authorize,
    tokenEndpoint: agentEndpoints.token,
    clientRegistrationEndpoint: agentEndpoints.register,
    // The person connecting the agent picks its access on the consent page, so no scope is required up front.
    scopesSupported: [...agentAccessLevels],
    // The library counts in seconds; a refresh token lasts as long as the agent's session.
    accessTokenTTL: agentLimits.accessTokenMinutes * minuteMs / secondMs,
    refreshTokenTTL: agentLimits.sessionDays * dayMs / secondMs,
    resourceMetadata: { resource: `${env.APP_ORIGIN}${agentEndpoints.mcp}`, authorization_servers: [env.APP_ORIGIN] },
  })
  return provider
}

export default {
  fetch: (request, env, ctx) => oauthProvider(env).fetch(request, env, ctx),
  // Awaited, so a failed task fails the scheduled run.
  scheduled: (_event, env) => cleanUp(env),
} satisfies ExportedHandler<Bindings>
