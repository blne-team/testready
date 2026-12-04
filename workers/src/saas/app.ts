import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { draftQuestionLimits, practiceAnswerLimit, type AttemptCommand, type CatalogVersion } from '../../../packages/shared/src/saas'
import { findLocale } from '../../../packages/shared/src/locales'
import { judgeAnswerWithChat } from '../judge'
import { CatalogRepository } from './catalog'
import { IdentityRepository, LOGIN_COOKIE, LOGIN_TTL, SESSION_COOKIE, SESSION_TTL } from './identity'
import { OidcProvider, randomToken } from './oidc'
import { applyCommand } from './practice'
import { PracticeRepository } from './practice-repository'
import { badRequest, identifier, integer, payload, textField, uuid, type App, type Bindings, type RequestContext } from './http'
import { managerRoutes } from './manager'
import { learningToolRoutes } from './learning-tools'
import { learningRoutes } from './learning-routes'
import { learningSessionRoutes } from './learning-session-routes'
import { personalLearningRoutes } from './personal-learning-routes'
import { hostedRoute, reauthorize, sessionAccount } from './authorization'
import { learningChat } from './ai-access'
import { aiManagerRoutes } from './manage-ai'
import { AiProviderError } from './ai-provider'
import { practiceTutorRoutes } from './practice-tutor-routes'
import { removeUnusedLessonMedia } from './lesson-media'

const app = new Hono<App>().basePath('/api/v1')
const route = hostedRoute(app)
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/' } as const

app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (new URL(c.req.url).origin !== c.env.APP_ORIGIN) return c.json({ error: 'not_found' }, 404)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('Origin') !== c.env.APP_ORIGIN) {
    return c.json({ error: 'invalid_origin' }, 403)
  }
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

const redirectToPractice = (c: RequestContext, status: 'success' | 'failed') =>
  c.redirect(`/#/my-practice?sign-in=${status}`, 303)

route('GET', '/health', 'public', c => c.json({ ok: true }))

route('POST', '/auth/start', 'public', async c => {
  const browser = randomToken()
  const { url, state, nonce, verifier } = await new OidcProvider(c.env).begin()
  await new IdentityRepository(c.env.DB).beginLogin(state, browser, { nonce, verifier })
  setCookie(c, LOGIN_COOKIE, browser, { ...cookieOptions, maxAge: LOGIN_TTL })
  return c.json({ url })
})

route('GET', '/auth/callback', 'public', async c => {
  const state = c.req.query('state')
  const browser = getCookie(c, LOGIN_COOKIE)
  if (!state || !browser) return redirectToPractice(c, 'failed')

  const identities = new IdentityRepository(c.env.DB)
  const challenge = await identities.consumeLogin(state, browser)
  if (!challenge) return redirectToPractice(c, 'failed')
  setCookie(c, LOGIN_COOKIE, '', { ...cookieOptions, maxAge: 0 })

  const provider = new OidcProvider(c.env)
  const identity = await provider.complete(new URL(c.req.url).search, state, challenge).catch(() => null)
  if (!identity) return redirectToPractice(c, 'failed')
  const token = randomToken()
  if (!(await identities.signIn(identity.issuer, identity.subject, identity.email, token))) return redirectToPractice(c, 'failed')
  const previous = getCookie(c, SESSION_COOKIE)
  if (previous) await identities.revoke(previous)
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL })
  return redirectToPractice(c, 'success')
})

route('GET', '/auth/session', 'public', async c => c.json({ account: await sessionAccount(c) }))

route('POST', '/auth/logout', 'public', async c => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await new IdentityRepository(c.env.DB).revoke(token)
  setCookie(c, SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 })
  return c.body(null, 204)
})

route('GET', '/catalog/sets', 'practice.read', async c =>
  c.json({ sets: await new CatalogRepository(c.env.DB).list(c.get('actor').id, getCookie(c, SESSION_COOKIE)!) }))

app.route('/manager', managerRoutes)
app.route('/manager', aiManagerRoutes)
app.route('/tools', learningToolRoutes)
app.route('/learning/personal', personalLearningRoutes)
app.route('/learning', learningRoutes)
app.route('/learning', learningSessionRoutes('guided'))
app.route('/learning/personal', learningSessionRoutes('personal'))
app.route('/', practiceTutorRoutes)

const store = (c: RequestContext) => new PracticeRepository(c.env.DB, c.get('actor').id, getCookie(c, SESSION_COOKIE)!)
const payloadLimit = bodyLimit({ maxSize: 16 * 1024, onError: c => c.json({ error: 'invalid_request' }, 413) })

function readCursor(cursor: string | undefined) {
  if (cursor === undefined) return null
  const [updatedAt, id, ...extra] = cursor.split(':')
  if (extra.length || !updatedAt || !/^\d{1,16}$/.test(updatedAt)) badRequest()
  return { updatedAt: integer(Number(updatedAt), 0), id: textField(id, uuid) }
}

route('GET', '/practice/attempts', 'session', async c => c.json(await store(c).list(readCursor(c.req.query('cursor')))))
route('GET', '/practice/export', 'session', async c => c.json(await store(c).export(readCursor(c.req.query('cursor')))))

route('PUT', '/practice/attempts/:id', 'practice.write', payloadLimit, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const version: CatalogVersion = {
    slug: textField(body.slug, identifier), version: integer(body.version, 1), locale: textField(body.locale, identifier),
  }
  const attempts = store(c)
  let attempt = await attempts.load(id)
  if (!attempt) {
    const { success } = await c.env.ATTEMPT_START_LIMIT.limit({ key: c.get('actor').id })
    if (!success) return c.json({ error: 'rate_limited' }, 429)
    await attempts.start(id, version)
    attempt = await attempts.load(id)
  }
  if (!attempt) return c.json({ error: 'attempt_not_found' }, 404)
  if (attempt.set.slug !== version.slug || attempt.set.version !== version.version || attempt.set.locale !== version.locale) {
    return c.json({ error: 'attempt_conflict' }, 409)
  }
  return c.json({ attempt })
})

route('GET', '/practice/attempts/:id', 'practice.read', async c => {
  const attempt = await store(c).load(textField(c.req.param('id'), uuid), true)
  return attempt ? c.json({ attempt }) : c.json({ error: 'attempt_not_found' }, 404)
})

route('PATCH', '/practice/attempts/:id', 'practice.write', payloadLimit, async c => {
  const id = textField(c.req.param('id'), uuid)
  const body = await payload(c)
  const expectedRevision = integer(body.expectedRevision, 0)
  const mutationId = textField(body.mutationId, uuid)
  const raw = body.action as Record<string, unknown> | undefined
  let action: AttemptCommand['action']
  switch (raw?.type) {
    case 'answer': {
      const option = typeof raw.option === 'string' ? raw.option.trim() : ''
      if (!option || option.length > practiceAnswerLimit) return badRequest()
      action = { type: 'answer', questionId: textField(raw.questionId, identifier), option }
      break
    }
    case 'move':
      action = { type: 'move', position: integer(raw.position, 0) }
      break
    case 'finish':
      action = { type: 'finish' }
      break
    default:
      badRequest()
  }
  const attempts = store(c)
  const { status, ...result } = await applyCommand(attempts, id, { expectedRevision, mutationId, action }, async ({ locale, ...input }) => {
    const { chat, error } = await learningChat(c.env, c.get('actor').id)
    if (error) return error
    if (action.type !== 'answer' || !(await attempts.answerKey(id, action.questionId))) return 'not_allowed'
    const verdict = await judgeAnswerWithChat(chat, {
      ...input, language: findLocale(locale)?.name ?? locale,
    })
    return { correct: verdict.correct, aiFeedback: verdict.feedback.slice(0, draftQuestionLimits.analysis) }
  })
  const authorization = await reauthorize(c, 'practice.write')
  if (!authorization.account) return authorization.response
  if ('attempt' in result && result.attempt) {
    const attempt = await attempts.load(id)
    if (!attempt) return c.json({ error: 'attempt_not_found' }, 404)
    return c.json({ ...result, attempt }, status)
  }
  return c.json(result, status)
})

export default {
  fetch: app.fetch,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(Promise.all([
      new IdentityRepository(env.DB).cleanup(),
      removeUnusedLessonMedia(env),
      env.DB.prepare('DELETE FROM tutor_turns WHERE expires_at <= ?').bind(Date.now()).run(),
      env.DB.batch([
        env.DB.prepare('DELETE FROM practice_tutor_turns WHERE expires_at <= ?').bind(Date.now()),
        env.DB.prepare('DELETE FROM practice_tutor_runs WHERE expires_at <= ?').bind(Date.now()),
        env.DB.prepare('DELETE FROM tutor_runs WHERE expires_at <= ?').bind(Date.now()),
      ]),
      env.DB.prepare('DELETE FROM tutor_canvas_outputs WHERE expires_at <= ? AND note_items IS NULL AND drawing_items IS NULL').bind(Date.now()).run(),
    ]))
  },
} satisfies ExportedHandler<Bindings>
