import { z } from 'zod'
import { tutorLimits, type SavedPracticeTutorTurn, type TutorFollowUp, type TutorReply, type TutorTurn } from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'
import type { CatalogReference } from '../catalog/search'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { AccountRepository, idField, trimmedField } from '../platform/request'
import type { MaterialVersion } from './materials'
import { consentedSteers, storedTutorReply, type TutorRun } from './run'

/** A catalog search the tutor ran: the questions it returned and a digest of their content, rechecked row by row. */
export type CatalogEvidence = { query: string; hash: string; references: CatalogReference[] }

/**
 * What a follow-up continues from: the conversation's opening turn and its most recent turns, and the evidence every turn
 * relied on, which is rechecked before a reply is released.
 */
export interface TutorContext {
  turns: TutorTurn[]
  materials: MaterialVersion[]
  catalog: CatalogEvidence[]
}

/** The `followUp` of a tutor request body: the learner's message and the turn it continues. */
export const tutorFollowUpField = z.strictObject({ message: trimmedField(tutorLimits.messageChars), turnId: idField })

/** The text of a reply that later turns see: no inline image data, with the images' descriptions, within `explanationChars`. */
export function contextText(reply: TutorReply) {
  const explanation = reply.explanation.replace(/data:image\/[a-z+.-]+;base64,[\w+/=]+/gi, '')
  const descriptions = reply.images?.flatMap(image => image.alt ? [image.alt] : []) ?? []
  return [explanation, ...descriptions].join('\n').slice(0, tutorLimits.explanationChars)
}

const unique = <T>(items: T[]) => [...new Map(items.map(item => [JSON.stringify(item), item])).values()]

/** The context after a turn: the opening turn stays, follow-ups keep the latest `recentTurns`, and evidence accumulates. */
function nextTutorContext(previous: TutorContext | null, message: string, reply: TutorReply,
  materials: MaterialVersion[], catalog: CatalogEvidence[]): TutorContext {
  const turn = { message, explanation: contextText(reply) }
  const [opening, ...recent] = previous?.turns ?? []
  return {
    turns: opening ? [opening, ...[...recent, turn].slice(-tutorLimits.recentTurns)] : [turn],
    materials: unique([...previous?.materials ?? [], ...materials]),
    catalog: unique([...previous?.catalog ?? [], ...catalog]),
  }
}

/** Whether a conversation may continue from `context`: it depends on no more evidence than the caps allow. */
const withinCaps = (context: TutorContext) =>
  context.catalog.length <= tutorLimits.contextCatalog && context.materials.length <= tutorLimits.contextMaterials

/**
 * Who a conversation belongs to. `access` is SQL that admits the account (?1) in its session (?2); for a Practice
 * conversation ?5 and ?6 bind its attempt and question. A conversation expires `ttlMs` after it starts and holds at most
 * `turnLimit` turns.
 */
type TurnOwner = { access: string; ttlMs: number; turnLimit?: number } & (
  | { kind: 'search' }
  | { kind: 'practice'; attemptId: string; questionId: string }
)

interface StoredTurn {
  id: string
  conversationId: string
  position: number
  expiresAt: number
  context: string
  open: number
}

/**
 * The turns of Search and Practice Tutor conversations. Every read and write rechecks the owner's access in SQL; a turn
 * is recorded in the same batch that finalizes the run that answered it.
 */
export class TutorTurns extends AccountRepository {
  private readonly scope: Promise<string>

  /** `scope` names what the conversation is about; `opening` is the request its first explanation answers. */
  constructor(c: RequestContext, private readonly owner: TurnOwner, scope: unknown[], private readonly opening: string) {
    super(c)
    this.scope = digest(JSON.stringify(scope))
  }

  private get filter() {
    const session = this.owner.kind === 'search' ? 'AND t.session_digest = ?2' : ''
    return `t.user_id = ?1 AND t.kind = '${this.owner.kind}' AND t.scope = ?3 AND t.expires_at > ?4 ${session}
      AND t.attempt_id IS ?5 AND t.question_id IS ?6 AND ${this.owner.access}`
  }

  private async binding() {
    const { owner } = this
    const practice = owner.kind === 'practice' ? [owner.attemptId, owner.questionId] : [null, null]
    return [...await this.args(), await this.scope, Date.now(), ...practice] as const
  }

  /** The turn `id`, or the last turn of the latest conversation. */
  private async find(id?: string) {
    const latestConversation = `t.conversation_id = (SELECT root.id FROM tutor_turns root
      WHERE root.user_id = ?1 AND root.scope = ?3 AND root.attempt_id IS ?5 AND root.question_id IS ?6
        AND root.position = 0 AND root.expires_at > ?4 ORDER BY root.id DESC LIMIT 1)`
    return this.db.prepare(`SELECT t.id, t.conversation_id AS conversationId, t.position, t.expires_at AS expiresAt, t.context, t.open
      FROM tutor_turns t WHERE ${this.filter} AND ${id ? 't.id = ?7' : latestConversation}
      ORDER BY t.position DESC LIMIT 1`).bind(...await this.binding(), ...(id ? [id] : [])).first<StoredTurn>()
  }

  /** The latest conversation's transcript, when `accessible` still admits the evidence it relied on. */
  async read(accessible: (context: TutorContext) => Promise<boolean>): Promise<{ turns: SavedPracticeTutorTurn[] }> {
    const latest = await this.find()
    if (!latest || !await accessible(JSON.parse(latest.context))) return { turns: [] }
    const { results } = await this.db.prepare(`SELECT t.id, t.message, t.reply, t.reported_at AS reportedAt
      FROM tutor_turns t WHERE ${this.filter} AND t.conversation_id = ?7 AND t.position <= ?8
      ORDER BY t.position`).bind(...await this.binding(), latest.conversationId, latest.position)
      .all<{ id: string; message: string | null; reply: string; reportedAt: number | null }>()
    return { turns: results.map(({ id, message, reply, reportedAt }) => ({
      message, reply: { ...JSON.parse(reply), turnId: id }, reported: reportedAt !== null,
    })) }
  }

  /**
   * The conversation a question continues: for a follow-up, its turn, which must be open, the last of its conversation
   * and within the turn limit; null otherwise. `record` stores the answered turn with the run that answered it.
   */
  async conversation(run: TutorRun, followUp?: TutorFollowUp) {
    const parent = followUp && await this.find(followUp.turnId)
    if (followUp) {
      if (!parent?.open || parent.position + 1 >= (this.owner.turnLimit ?? Infinity)) return null
      const next = await this.db.prepare('SELECT 1 FROM tutor_turns WHERE conversation_id = ? AND position = ?')
        .bind(parent.conversationId, parent.position + 1).first()
      if (next) return null
    }
    const previous = parent ? JSON.parse(parent.context) as TutorContext : null
    const keepsTranscript = this.owner.kind === 'practice'
    return {
      prompt: followUp && previous ? { message: followUp.message, history: previous.turns } : undefined,
      previous: { materials: previous?.materials ?? [], catalog: previous?.catalog ?? [] },
      /** Records the reply as the conversation's next turn, named by the run; false when the conversation moved on. */
      record: async (reply: TutorReply, materials: MaterialVersion[], catalog: CatalogEvidence[]) => {
        const message = followUp?.message ?? null
        const context = nextTutorContext(previous, message ?? this.opening, reply, materials, catalog)
        const stored = keepsTranscript ? JSON.stringify(storedTutorReply(reply)) : null
        const turn = this.db.prepare(`INSERT INTO tutor_turns (id, user_id, kind, session_digest, attempt_id, question_id, scope,
            conversation_id, position, expires_at, message, reply, context, open)
          SELECT ?7, ?1, '${this.owner.kind}', ${this.owner.kind === 'search' ? '?2' : 'NULL'}, ?5, ?6, ?3,
            ?8, ?9, ?10, ?11, ${keepsTranscript ? consentedSteers('?1', '?12') : '?12'}, ?13, ?14
          WHERE ?10 > ?4 AND EXISTS (SELECT 1 FROM tutor_runs WHERE id = ?7) AND ${this.owner.access}
          ON CONFLICT(conversation_id, position) DO NOTHING`)
          .bind(...await this.binding(), run.id, parent?.conversationId ?? run.id, (parent?.position ?? -1) + 1,
            parent?.expiresAt ?? Date.now() + this.owner.ttlMs, keepsTranscript ? message : null, stored,
            JSON.stringify(context), withinCaps(context) ? 1 : 0)
        return run.commit(turn)
      },
    }
  }

  /** Marks a Practice Tutor turn as shared with the site owner, when its evidence is still accessible. */
  async report(turnId: string, accessible: (context: TutorContext) => Promise<boolean>) {
    const turn = await this.find(turnId)
    if (!turn || !await accessible(JSON.parse(turn.context))) return false
    const result = await this.db.prepare(`UPDATE tutor_turns AS t SET reported_at = COALESCE(reported_at, ?4)
      WHERE ${this.filter} AND t.id = ?7`).bind(...await this.binding(), turnId).run()
    return result.meta.changes === 1
  }
}

/** A Search tutor conversation about `query`: it lives with the sign-in session for `contextTtlMs`. */
export const searchTurns = (c: RequestContext, query: string) => new TutorTurns(c, {
  kind: 'search', access: liveAccount('?1', learningAccess('ai.explain'), '?2'), ttlMs: tutorLimits.contextTtlMs,
}, ['ai.explain', query], query)
