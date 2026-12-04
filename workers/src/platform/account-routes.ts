import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { liveAccount } from './access-sql'
import { hostedRoute } from './authorization'
import { digest } from './digest'
import { badRequest, fields, payload, type App } from './http'
import { SESSION_COOKIE } from './identity'

/** Self-service settings for the signed-in account. */
export const accountRoutes = new Hono<App>()
const route = hostedRoute(accountRoutes)

route('PUT', '/preferences', 'session', async c => {
  const { saveAiConversations, ...extra } = fields(await payload(c))
  if (typeof saveAiConversations !== 'boolean' || Object.keys(extra).length) return badRequest()
  const { DB } = c.env
  const actor = c.get('actor').id
  // Turning saving off also deletes content already saved; run metadata stays until it expires.
  const optedOut = 'user_id = ?1 AND content IS NOT NULL AND (SELECT save_ai_conversations FROM users WHERE id = ?1) = 0'
  const optedOutLearner = '(SELECT save_ai_conversations FROM users WHERE id = ?1) = 0'
  const [result] = await DB.batch([
    DB.prepare(`UPDATE users SET save_ai_conversations = ?3 WHERE id = ?1 AND ${liveAccount('?1', '1', '?2')}`)
      .bind(actor, await digest(getCookie(c, SESSION_COOKIE)!), saveAiConversations ? 1 : 0),
    DB.prepare(`UPDATE practice_tutor_runs SET content = NULL WHERE ${optedOut}`).bind(actor),
    DB.prepare(`UPDATE tutor_runs SET content = NULL WHERE ${optedOut}`).bind(actor),
    DB.prepare(`UPDATE practice_tutor_turns SET reply = json_remove(reply, '$.steers')
      WHERE user_id = ?1 AND ${optedOutLearner} AND json_type(reply, '$.steers') IS NOT NULL`).bind(actor),
    DB.prepare(`UPDATE learning_session_turns SET reply = json_remove(reply, '$.steers')
      WHERE session_id IN (SELECT id FROM learning_sessions WHERE user_id = ?1)
        AND ${optedOutLearner} AND json_type(reply, '$.steers') IS NOT NULL`).bind(actor),
  ])
  return result!.meta.changes === 1 ? c.body(null, 204) : c.json({ error: 'sign_in_required' }, 401)
})
