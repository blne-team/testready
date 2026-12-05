import { Hono } from 'hono'
import { z } from 'zod'
import { liveAccount } from './access-sql'
import { hostedRoute } from './authorization'
import type { App } from './http'
import { sessionDigest } from './identity'
import { parsed } from './request'

/** Self-service settings for the signed-in account. */
export const accountRoutes = new Hono<App>()
const route = hostedRoute(accountRoutes)

const preferencesBody = z.strictObject({ saveAiConversations: z.boolean() })

route('PUT', '/preferences', 'session', async c => {
  const { saveAiConversations } = await parsed(c, preferencesBody)
  const { DB } = c.env
  const actor = c.get('actor').id
  // Turning saving off also deletes content already saved; run metadata stays until it expires.
  const optedOut = 'user_id = ?1 AND content IS NOT NULL AND (SELECT save_ai_conversations FROM users WHERE id = ?1) = 0'
  const optedOutLearner = '(SELECT save_ai_conversations FROM users WHERE id = ?1) = 0'
  const [result] = await DB.batch([
    DB.prepare(`UPDATE users SET save_ai_conversations = ?3 WHERE id = ?1 AND ${liveAccount('?1', '1', '?2')}`)
      .bind(actor, await sessionDigest(c), saveAiConversations ? 1 : 0),
    DB.prepare(`UPDATE tutor_runs SET content = NULL WHERE ${optedOut}`).bind(actor),
    DB.prepare(`UPDATE tutor_turns SET reply = json_remove(reply, '$.steers')
      WHERE user_id = ?1 AND ${optedOutLearner} AND json_type(reply, '$.steers') IS NOT NULL`).bind(actor),
    DB.prepare(`UPDATE learning_session_turns SET reply = json_remove(reply, '$.steers')
      WHERE session_id IN (SELECT id FROM learning_sessions WHERE user_id = ?1)
        AND ${optedOutLearner} AND json_type(reply, '$.steers') IS NOT NULL`).bind(actor),
  ])
  return result!.meta.changes === 1 ? c.body(null, 204) : c.json({ error: 'sign_in_required' }, 401)
})
