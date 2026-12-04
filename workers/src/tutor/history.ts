import { getCookie } from 'hono/cookie'
import { tutorLimits, type TutorFollowUp, type TutorReply, type TutorTurn } from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'
import type { CatalogReference } from '../catalog/search'
import { digest } from '../platform/digest'
import { badRequest, fields, textField, uuid, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import type { MaterialVersion, TutorOperation } from './materials'

/** A catalog search the tutor ran: the questions it returned and a digest of their content, rechecked row by row. */
export type CatalogEvidence = { query: string; hash: string; references: CatalogReference[] }

export interface TutorContext {
  initialExplanation: string
  recentTurns: TutorTurn[]
  materials: MaterialVersion[]
  catalog: CatalogEvidence[]
}

export const emptyTutorContext: TutorContext = { initialExplanation: '', recentTurns: [], materials: [], catalog: [] }

export function readTutorFollowUp(input: unknown): TutorFollowUp | undefined {
  if (input === undefined) return
  const { message, turnId, ...extra } = fields(input)
  if (Object.keys(extra).length || typeof message !== 'string' || !message.trim() || message.length > tutorLimits.messageChars) badRequest()
  return { message: message.trim(), turnId: textField(turnId, uuid) }
}

export function contextText(reply: TutorReply) {
  const explanation = reply.explanation.replace(/data:image\/[a-z+.-]+;base64,[\w+/=]+/gi, '')
  const descriptions = reply.images?.flatMap(image => image.alt ? [image.alt] : []) ?? []
  return [explanation, ...descriptions].join('\n').slice(0, tutorLimits.explanationChars)
}

export function nextTutorContext(previous: TutorContext, message: string | null, reply: TutorReply,
  materials: MaterialVersion[], catalog: CatalogEvidence[]): TutorContext {
  const explanation = contextText(reply)
  return {
    initialExplanation: message === null ? explanation : previous.initialExplanation,
    recentTurns: message === null ? [] : [...previous.recentTurns, { message, explanation }].slice(-tutorLimits.recentTurns),
    materials: [...new Map([...previous.materials, ...materials].map(item => [JSON.stringify(item), item])).values()],
    catalog: [...new Map([...previous.catalog, ...catalog].map(item => [JSON.stringify(item), item])).values()],
  }
}

export function tutorPrompt(previous: TutorContext, followUp?: TutorFollowUp) {
  return followUp && {
    message: followUp.message,
    initialExplanation: previous.initialExplanation,
    recentTurns: previous.recentTurns,
  }
}

export async function tutorHistory(c: RequestContext, scope: string[], followUp: TutorFollowUp | undefined,
  operation: TutorOperation) {
  const [session, scopeId] = await Promise.all([digest(getCookie(c, SESSION_COOKIE)!), digest(JSON.stringify(scope))])
  const actor = c.get('actor').id
  const access = liveAccount('?1', learningAccess(operation), '?2')
  const db = c.env.DB
  const saved = followUp && await db.prepare(`SELECT context, expires_at AS expiresAt FROM tutor_turns
    WHERE session_digest = ?2 AND id = ?3 AND scope = ?4 AND expires_at > ?5 AND ${access}`)
    .bind(actor, session, followUp.turnId, scopeId, Date.now()).first<{ context: string; expiresAt: number }>()
  if (followUp && !saved) return null
  const previous = saved ? JSON.parse(saved.context) as TutorContext : emptyTutorContext

  async function record(reply: TutorReply, materials: MaterialVersion[], catalog: CatalogEvidence[]) {
    const context = nextTutorContext(previous, followUp?.message ?? null, reply, materials, catalog)
    const id = crypto.randomUUID()
    const result = await db.prepare(`INSERT INTO tutor_turns (id, session_digest, scope, expires_at, context)
      SELECT ?3, ?2, ?4, ?5, ?6 WHERE ?5 > ?7 AND ${access}`)
      .bind(actor, session, id, scopeId, saved ? saved.expiresAt : Date.now() + tutorLimits.contextTtlMs, JSON.stringify(context), Date.now()).run()
    return result.meta.changes === 1 ? id : null
  }

  return { prompt: tutorPrompt(previous, followUp), previous, record }
}
