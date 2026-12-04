import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { configuredCapabilities, configuredMedia } from './ai/capabilities'
import { AiProviderError } from './ai/model'
import { aiManagerRoutes } from './ai/routes'
import { learningRoutes } from './learning/routes'
import { personalLearningRoutes } from './learning/personal-routes'
import { learningSessionRoutes } from './learning/session-routes'
import { removeUnusedLessonMedia } from './learning/lesson-media'
import { dataRoutes } from './management/data-routes'
import { managerRoutes } from './management/routes'
import { siteRoutes } from './management/site-routes'
import { accountRoutes } from './platform/account-routes'
import { authRoutes } from './platform/auth-routes'
import { hostedRoute } from './platform/authorization'
import type { App, Bindings } from './platform/http'
import { IdentityRepository } from './platform/identity'
import { practiceRoutes } from './practice/routes'
import { removeExpiredPracticeTutorRecords } from './practice/tutor-history'
import { practiceTutorRoutes } from './practice/tutor-routes'
import { removeExpiredTutorRuns } from './tutor/run'
import { tutorControlRoutes } from './tutor/control'
import { tutorSkillRoutes } from './tutor/skill-routes'
import { learningToolRoutes } from './tools/routes'

/** Scheduled removal of expired records and unused media. Each task runs to completion even when another fails. */
async function cleanUp(env: Bindings) {
  const tasks = {
    identity: () => new IdentityRepository(env.DB).cleanup(),
    lessonMedia: () => removeUnusedLessonMedia(env),
    tutorTurns: () => env.DB.prepare('DELETE FROM tutor_turns WHERE expires_at <= ?').bind(Date.now()).run(),
    practiceTutorRecords: () => removeExpiredPracticeTutorRecords(env.DB),
    tutorRuns: () => removeExpiredTutorRuns(env.DB),
    canvasOutputs: () => env.DB.prepare('DELETE FROM tutor_canvas_outputs WHERE expires_at <= ? AND note_items IS NULL AND drawing_items IS NULL')
      .bind(Date.now()).run(),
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

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (new URL(c.req.url).origin !== c.env.APP_ORIGIN) return c.json({ error: 'not_found' }, 404)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('Origin') !== c.env.APP_ORIGIN) {
    return c.json({ error: 'invalid_origin' }, 403)
  }
  const media = configuredMedia(c.env)
  c.set('aiMedia', media)
  c.set('aiCapabilities', configuredCapabilities(media))
  await next()
})

// D1 reports these transient conditions in the error message; the request can succeed when retried.
// https://developers.cloudflare.com/d1/best-practices/retry-queries/
const retryableStorageErrors = ['Network connection lost', 'storage caused object to be reset', 'reset because its code was updated', 'D1 DB is overloaded']

app.onError((error, c) => {
  if (error instanceof HTTPException && error.status === 400) return c.json({ error: 'invalid_request' }, 400)
  const requestId = c.req.header('CF-Ray')
  if (error instanceof AiProviderError) {
    console.warn('TestReady inference failed', { operation: c.get('operation'), providerStatus: error.status, requestId })
    return c.json({ error: 'ai_completion_failed' }, 502)
  }
  // The route pattern, not the URL, so identifiers and query strings stay out of the log.
  const failure = { method: c.req.method, route: c.req.routePath, requestId, error: error.name, message: error.message }
  if (retryableStorageErrors.some(text => error.message.includes(text))) {
    console.warn('TestReady storage unavailable', failure)
    return c.json({ error: 'service_unavailable' }, 503)
  }
  console.error('TestReady request failed', failure)
  return c.json({ error: 'internal_error' }, 500)
})
app.notFound(c => c.json({ error: 'not_found' }, 404))

route('GET', '/health', 'public', c => c.json({ ok: true }))

app.route('/auth', authRoutes)
app.route('/account', accountRoutes)
app.route('/', practiceRoutes)
app.route('/manager', managerRoutes)
app.route('/manager', aiManagerRoutes)
app.route('/manager', tutorSkillRoutes)
app.route('/manager', dataRoutes)
app.route('/manager', siteRoutes)
app.route('/tools', learningToolRoutes)
app.route('/learning/personal', personalLearningRoutes)
app.route('/learning', learningRoutes)
app.route('/learning', learningSessionRoutes('guided'))
app.route('/learning/personal', learningSessionRoutes('personal'))
app.route('/', practiceTutorRoutes)
app.route('/', tutorControlRoutes)

export default {
  fetch: app.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(cleanUp(env))
  },
} satisfies ExportedHandler<Bindings>
