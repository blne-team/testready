import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { configuredCapabilities, configuredMedia } from './ai/capabilities'
import { tutorModelOf } from './ai/learner-model'
import { aiManagerRoutes } from './ai/routes'
import { learningRoutes } from './learning/routes'
import { authoringRoutes } from './learning/authoring-routes'
import { composingRoutes } from './learning/composing-routes'
import { removeExpiredPlans } from './learning/authoring-sources'
import { learningSessionRoutes } from './learning/session-routes'
import { removeExpiredCanvasOutputs } from './learning/canvas-tutor'
import { removeUnusedRecordings } from './learning/lecture-recording'
import { removeUnusedBoardImages } from './learning/board-images'
import { removeUnusedQuestionImages } from './catalog/question-images'
import { removeUnusedMaterialDocuments } from './catalog/material-documents'
import { dataRoutes } from './management/data-routes'
import { managerRoutes } from './management/routes'
import { siteRoutes } from './management/site-routes'
import { accountRoutes } from './platform/account-routes'
import { authRoutes } from './platform/auth-routes'
import { providerRoutes } from './platform/provider-routes'
import { hostedRoute } from './platform/authorization'
import { RequestValidationError, validationMessages } from './platform/request'
import { errorBody, type App, type Bindings } from './platform/http'
import { IdentityRepository } from './platform/identity'
import { notFound } from './platform/request'
import { removeExpiredReceipts } from './practice/attempts'
import { practiceRoutes } from './practice/routes'
import { practiceTutorRoutes } from './practice/tutor-routes'
import { removeExpiredTutorRuns } from './tutor/run'
import { tutorControlRoutes } from './tutor/control'
import { tutorSkillRoutes } from './tutor/skill-routes'
import { learningToolRoutes } from './tools/routes'
import OAuthProvider from '@cloudflare/workers-oauth-provider'
import { agentAccessLevels, agentLimits, dayMs } from '@testready/shared'

import { agentConnectionRoutes } from './mcp/connections'
import { consentRoutes } from './mcp/consent'
import { mcpHandler } from './mcp/server'
import { agentEndpoints } from './platform/agent-endpoints'

/** Scheduled removal of expired records and unused media. Each task runs to completion even when another fails. */
async function cleanUp(env: Bindings) {
  const tasks = {
    identity: () => new IdentityRepository(env.DB).cleanup(),
    attemptReceipts: () => removeExpiredReceipts(env.DB),
    lectureRecordings: () => removeUnusedRecordings(env),
    boardImages: () => removeUnusedBoardImages(env),
    questionImages: () => removeUnusedQuestionImages(env),
    learningPlans: () => removeExpiredPlans(env),
    materialDocuments: () => removeUnusedMaterialDocuments(env),
    tutorRuns: () => removeExpiredTutorRuns(env.DB),
    canvasOutputs: () => removeExpiredCanvasOutputs(env.DB),
  }
  const results = await Promise.allSettled(Object.values(tasks).map(task => task()))
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const error = result.reason instanceof Error ? result.reason : new Error(String(result.reason))
      console.error('TestReady cleanup failed', { task: Object.keys(tasks)[index], error: error.name, message: error.message })
    }
  })
}

const app = new Hono<App>().basePath('/api/v1')
const route = hostedRoute(app)

// Set on the response each route returns, including the stored objects routes serve as their own Response. The public
// site Worker adds HSTS to everything it forwards.
app.use('*', secureHeaders({
  contentSecurityPolicy: { defaultSrc: ["'none'"], styleSrc: ["'unsafe-inline'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
  strictTransportSecurity: false,
}))
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  if (new URL(c.req.url).origin !== c.env.APP_ORIGIN) return notFound(c)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('Origin') !== c.env.APP_ORIGIN) {
    return c.json({ error: 'invalid_origin' }, 403)
  }
  const media = configuredMedia(c.env)
  c.set('aiMedia', media)
  c.set('aiCapabilities', configuredCapabilities(media))
  await next()
})

app.onError((error, c) => {
  if (error instanceof RequestValidationError) return c.json({ error: 'invalid_request', issues: validationMessages(error.issues) }, 400)
  const { status, error: code } = errorBody(c, error)
  return c.json({ error: code }, status)
})
app.notFound(notFound)

route('GET', '/health', 'public', c => c.json({ ok: true }))

app.route('/auth', authRoutes(tutorModelOf))
app.route('/auth/provider', providerRoutes)
app.route('/account', accountRoutes)
app.route('/', practiceRoutes)
app.route('/manager', managerRoutes)
app.route('/manager', aiManagerRoutes)
app.route('/manager', tutorSkillRoutes)
app.route('/manager', dataRoutes)
app.route('/manager', siteRoutes)
app.route('/tools', learningToolRoutes)
app.route('/learning/authoring', authoringRoutes)
app.route('/learning/authoring', composingRoutes)
app.route('/learning', learningRoutes)
app.route('/learning', learningSessionRoutes)
app.route('/', practiceTutorRoutes)
app.route('/', tutorControlRoutes)
app.route('/', consentRoutes)
app.route('/account/agents', agentConnectionRoutes)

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
    accessTokenTTL: agentLimits.accessTokenMinutes * 60,
    refreshTokenTTL: agentLimits.sessionDays * dayMs / 1000,
    resourceMetadata: { resource: `${env.APP_ORIGIN}${agentEndpoints.mcp}`, authorization_servers: [env.APP_ORIGIN] },
  })
  return provider
}

export default {
  fetch: (request, env, ctx) => oauthProvider(env).fetch(request, env, ctx),
  scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanUp(env))
  },
} satisfies ExportedHandler<Bindings>
