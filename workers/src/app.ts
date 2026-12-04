import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { configuredCapabilities } from './ai/capabilities'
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
import { learningToolRoutes } from './tools/routes'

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
  c.set('aiCapabilities', configuredCapabilities(c.env))
  await next()
})

app.onError((error, c) => {
  if (error instanceof HTTPException && error.status === 400) return c.json({ error: 'invalid_request' }, 400)
  if (error instanceof AiProviderError) {
    console.warn('TestReady inference failed', { operation: c.get('operation'), providerStatus: error.status, requestId: c.req.header('CF-Ray') })
    return c.json({ error: 'ai_completion_failed' }, 502)
  }
  console.error('TestReady request failed', { method: c.req.method, requestId: c.req.header('CF-Ray'), error: error.name })
  return c.json({ error: 'service_unavailable' }, 503)
})
app.notFound(c => c.json({ error: 'not_found' }, 404))

route('GET', '/health', 'public', c => c.json({ ok: true }))

app.route('/auth', authRoutes)
app.route('/account', accountRoutes)
app.route('/', practiceRoutes)
app.route('/manager', managerRoutes)
app.route('/manager', aiManagerRoutes)
app.route('/manager', dataRoutes)
app.route('/manager', siteRoutes)
app.route('/tools', learningToolRoutes)
app.route('/learning/personal', personalLearningRoutes)
app.route('/learning', learningRoutes)
app.route('/learning', learningSessionRoutes('guided'))
app.route('/learning/personal', learningSessionRoutes('personal'))
app.route('/', practiceTutorRoutes)

export default {
  fetch: app.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(Promise.all([
      new IdentityRepository(env.DB).cleanup(),
      removeUnusedLessonMedia(env),
      env.DB.prepare('DELETE FROM tutor_turns WHERE expires_at <= ?').bind(Date.now()).run(),
      removeExpiredPracticeTutorRecords(env.DB),
      removeExpiredTutorRuns(env.DB),
      env.DB.prepare('DELETE FROM tutor_canvas_outputs WHERE expires_at <= ? AND note_items IS NULL AND drawing_items IS NULL').bind(Date.now()).run(),
    ]))
  },
} satisfies ExportedHandler<Bindings>
