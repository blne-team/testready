import { assistantLimits as limits, dayMs, type AssistantConversation, type AssistantConversationPage, type AssistantEvent, type AssistantJob, type AssistantPlace, type AssistantQuestion, type AssistantRunning, type AssistantTurn, type ItemPage } from '@testready/shared'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { examUnderWay, learnerMay } from '../../access/sql/conditions'
import { actingMember, allowed } from '../../access/sql/rule'
import { pageOf } from '../../platform/web/http'
import { cursorOf, type KeysetCursor } from '../../platform/web/request'
import { changeFields, changeOf } from './changes'
import type { RunTrace } from '../answers/run'

/** The status of a run its member stopped, and of one whose conversation they deleted. */
const [stopped, conversationGone] = [499, 410]

const summary = 'c.id, c.title, c.updated_at AS updatedAt'
/** Conversation `c` is the member's own. */
const mine = `c.organization_id = ?1 AND c.member_id = ${me}`
/** Run `run` is the member's and goes on: it has not ended, and began after ?3, since one that outlived its time is over. */
const going = `run.organization_id = ?1 AND run.member_id = ${actingMember} AND run.status IS NULL AND run.started_at > ?3`
/** Everything turn `t` rests on still opens for the member: as staff, as their own, or as a learner while its course is open. */
export const readable = `NOT EXISTS (SELECT 1 FROM json_each(t.sources) source WHERE NOT (${allowed('content.read', 'source.value')} OR ${allowed('personal.view', 'source.value')}
  OR (${allowed('learning.view', 'source.value')} AND NOT EXISTS (SELECT 1 FROM resource_scopes above JOIN collections shut ON shut.organization_id = ?1 AND shut.id = above.scope_id
    WHERE above.organization_id = ?1 AND above.resource_id = source.value AND (shut.published_at IS NULL OR shut.archived_at IS NOT NULL)))))`
const turnFields = `t.id, t.turn_index AS "index", t.place, t.question, t.about, t.picture_id AS picture, CASE WHEN ${readable} THEN t.reply END AS reply,
  (SELECT json_group_array(json_object('id', id, 'act', act, 'state', state, 'itemKind', itemKind, 'itemId', itemId, 'names', names, 'undoable', undoable))
    FROM (SELECT ${changeFields} FROM assistant_changes change WHERE change.organization_id = ?1 AND change.run_id = t.id ORDER BY change.position)) AS changes`
const turnOf = ({ place, changes, ...row }: Omit<AssistantTurn, 'place' | 'changes'> & { place: string; changes: string }): AssistantTurn =>
  ({ ...row, place: JSON.parse(place) as AssistantPlace, changes: (JSON.parse(changes) as Parameters<typeof changeOf>[0][]).map(changeOf) })

/** A conversation is named by where it began, if that has a name, and by what the first question pointed at or asked, on one line cut between words. */
function titleOf({ question, about }: AssistantQuestion, name?: string) {
  const asked = (about ?? question).split('\n')[0]!
  const line = (name ? `${name}: ${asked}` : asked).replace(/\s+/g, ' ').trim()
  if (line.length <= limits.titleChars) return line
  const cut = line.slice(0, limits.titleChars - 1)
  const space = cut.lastIndexOf(' ')
  return `${cut.slice(0, space > limits.titleChars / 2 ? space : cut.length)}…`
}

/** Why a question cannot be asked now. */
export type AskRefusal = 'not_found' | 'conversation_changed' | 'conversation_full' | 'conversation_limit' | 'assistant_busy'

/** A member's conversations with the assistant, and the runs that answer in them. Nobody else reads them. */
export class Conversations extends ScopedRepository {
  async page(cursor: KeysetCursor | null): Promise<ItemPage<AssistantConversation>> {
    const { results } = await this.prepare(`${withMe} SELECT ${summary} FROM conversations c WHERE ${mine} ${cursor ? 'AND (c.updated_at, c.id) < (?3, ?4)' : ''}
      ORDER BY c.updated_at DESC, c.id DESC LIMIT ${limits.conversationPage + 1}`, ...cursor ? [cursor.time, cursor.id] : []).all<AssistantConversation>()
    const { page, last } = pageOf(results, limits.conversationPage)
    return { items: page, nextCursor: last ? cursorOf(last.updatedAt, last.id) : null }
  }

  /** The conversation's turns before turn `before`, or its latest, and whether an answer to another is on its way. */
  async read(id: string, before: number): Promise<AssistantConversationPage | null> {
    const [found, turns, runs] = await this.db.batch([
      this.prepare(`${withMe} SELECT ${summary} FROM conversations c WHERE ${mine} AND c.id = ?3`, id),
      this.prepare(`${withMe} SELECT ${turnFields} FROM conversations c JOIN conversation_turns t ON t.organization_id = ?1 AND t.conversation_id = c.id
        WHERE ${mine} AND c.id = ?3 AND t.turn_index < ?4 ORDER BY t.turn_index DESC LIMIT ${limits.turnPage + 1}`, id, before),
      this.prepare(`SELECT 1 FROM assistant_runs run WHERE ${going} AND run.conversation_id = ?4 LIMIT 1`, Date.now() - limits.runMs, id),
    ])
    const conversation = found!.results[0] as AssistantConversation | undefined
    if (!conversation) return null
    const { page, last } = pageOf(turns!.results as Parameters<typeof turnOf>[0][], limits.turnPage)
    return { conversation, turns: page.reverse().map(turnOf), before: last?.index ?? null, running: runs!.results.length > 0 }
  }

  /** The conversation the member is being answered in now, the latest of them, with the turns before; null when there is none. */
  async running(): Promise<AssistantRunning | null> {
    const conversation = await this.prepare(`SELECT run.conversation_id FROM assistant_runs run WHERE ${going} ORDER BY run.started_at DESC LIMIT 1`, Date.now() - limits.runMs).first<string>('conversation_id')
    if (!conversation) return null
    // A conversation is there once its first turn is.
    const { turns, before } = await this.read(conversation, Number.MAX_SAFE_INTEGER) ?? { turns: [], before: null }
    return { conversation, turns, before }
  }

  /**
   * Deletes a conversation, with what its runs keep of the changes made in it and the pictures shown in it, whose keys it
   * answers; null when it is not theirs. A run that still answers in it (`run`) ends, and keeps nothing.
   */
  async remove(id: string) {
    const [ended, , pictures, gone] = await this.db.batch([
      this.prepare(`UPDATE assistant_runs SET status = ${conversationGone} WHERE organization_id = ?1 AND conversation_id = ?3 AND member_id = ${actingMember} AND (status IS NULL OR status = ${stopped})
        AND EXISTS (SELECT 1 FROM conversations WHERE organization_id = ?1 AND id = ?3) RETURNING id, started_at AS began`, id),
      this.prepare(`DELETE FROM assistant_changes WHERE organization_id = ?1 AND run_id IN (SELECT id FROM assistant_runs WHERE organization_id = ?1 AND conversation_id = ?3 AND member_id = ${actingMember})`, id),
      this.prepare(`${withMe} DELETE FROM stored_files WHERE organization_id = ?1 AND kind = 'conversation_picture'
        AND key IN (SELECT t.picture_id FROM conversations c JOIN conversation_turns t ON t.organization_id = ?1 AND t.conversation_id = c.id WHERE ${mine} AND c.id = ?3)
        AND NOT EXISTS (SELECT 1 FROM conversation_turns other WHERE other.organization_id = ?1 AND other.picture_id = stored_files.key AND other.conversation_id <> ?3) RETURNING key`, id),
      this.prepare(`${withMe} DELETE FROM conversations AS c WHERE ${mine} AND c.id = ?3 RETURNING id`, id),
    ])
    const run = (ended!.results as { id: string; began: number }[]).find(({ began }) => began > Date.now() - limits.runMs)?.id ?? null
    return gone!.results.length ? { run, pictures: (pictures!.results as { key: string }[]).map(({ key }) => key) } : null
  }

  /** The turn a question was answered with before, when it is sent again. */
  async answered(id: string, question: string): Promise<Extract<AssistantEvent, { turn: unknown }> | null> {
    const row = await this.prepare(`${withMe} SELECT ${turnFields}, c.title, c.updated_at AS updatedAt FROM conversations c JOIN conversation_turns t ON t.organization_id = ?1 AND t.conversation_id = c.id
      WHERE ${mine} AND c.id = ?3 AND t.id = ?4`, id, question).first<Parameters<typeof turnOf>[0] & { title: string; updatedAt: number }>()
    if (!row) return null
    const { title, updatedAt, ...turn } = row
    return { turn: turnOf(turn), conversation: { id, title, updatedAt } }
  }

  /**
   * Begins the run that answers `question` in conversation `id`, unless something stands in its way. The turn itself is
   * kept with its reply, so a question that fails leaves nothing behind. One run answers in a conversation at a time; one
   * that outlived its time is over.
   */
  async begin(id: string, { id: turn, previous }: AssistantQuestion, job: AssistantJob, model: object): Promise<AskRefusal | null> {
    const now = Date.now()
    const count = '(SELECT COUNT(*) FROM conversation_turns WHERE organization_id = ?1 AND conversation_id = ?3)'
    const taken = `EXISTS (SELECT 1 FROM conversations WHERE organization_id = ?1 AND id = ?3 AND member_id <> ${actingMember})`
    const room = `(SELECT COUNT(*) FROM conversations WHERE organization_id = ?1 AND member_id = ${actingMember}) < ${limits.conversations}`
    const [, begun, state] = await this.db.batch([
      this.db.prepare('UPDATE assistant_runs SET status = 504 WHERE organization_id = ? AND conversation_id = ? AND status IS NULL AND started_at < ?').bind(this.scope.organization, id, now - limits.runMs),
      this.prepare(`INSERT INTO assistant_runs (organization_id, id, member_id, conversation_id, job, started_at, trace)
        SELECT ?1, ?4, member.id, ?3, ?6, ?7, ?8 FROM memberships member WHERE member.organization_id = ?1 AND member.id = ${actingMember}
          AND NOT ${taken} AND ${count} = ?5 AND ?5 < ${limits.turns} AND (?5 > 0 OR ${room}) ON CONFLICT DO NOTHING RETURNING id`, id, turn, previous, job, now, JSON.stringify({ model })),
      this.prepare(`SELECT ${taken} AS taken, ${count} AS turns, ${room} AS room`, id),
    ])
    if (begun!.results.length) return null
    const { taken: elsewhere, turns, room: free } = state!.results[0] as { taken: number; turns: number; room: number }
    if (elsewhere) return 'not_found'
    if (turns !== previous) return 'conversation_changed'
    if (turns >= limits.turns) return 'conversation_full'
    return !turns && !free ? 'conversation_limit' : 'assistant_busy'
  }

  /** The latest turns before a question, oldest first, that still open for the member, each with what became of its changes. */
  async history(id: string): Promise<{ question: string; picture: string | null; reply: string }[]> {
    const { results } = await this.prepare(`${withMe} SELECT t.question, t.picture_id AS picture, substr(t.reply, 1, ${limits.historyChars}) || IFNULL((SELECT char(10) || '[changes: ' || group_concat(json_object('act', act, 'state', state, 'kind', item_kind, 'id', item_id, 'name', json_extract(names, '$.item')), ', ') || ']'
        FROM assistant_changes WHERE organization_id = ?1 AND run_id = t.id), '') AS reply FROM conversations c JOIN conversation_turns t ON t.organization_id = ?1 AND t.conversation_id = c.id
      WHERE ${mine} AND c.id = ?3 AND ${readable} ORDER BY t.turn_index DESC LIMIT ${limits.historyTurns}`, id).all<{ question: string; picture: string | null; reply: string }>()
    return results.reverse()
  }

  /** Whether the run still goes on: it was not stopped, the member is still one, and no timed exam of theirs has begun. */
  async goesOn(run: string) {
    return !!await this.prepare(`SELECT 1 FROM assistant_runs WHERE organization_id = ?1 AND id = ?3 AND status IS NULL AND member_id = ${actingMember} AND NOT ${examUnderWay}`, run).first()
  }

  /** Whether the run is the member's, who may then follow it. */
  async owns(run: string) {
    return !!await this.prepare(`SELECT 1 FROM assistant_runs WHERE organization_id = ?1 AND id = ?3 AND member_id = ${actingMember}`, run).first()
  }

  /** Stops the member's run; whether it was still going. */
  async stop(run: string) {
    return (await this.prepare(`UPDATE assistant_runs SET status = ${stopped} WHERE organization_id = ?1 AND id = ?3 AND status IS NULL AND member_id = ${actingMember} RETURNING id`, run).all()).results.length > 0
  }

  /**
   * Keeps the turn, its conversation with the first one, and what the run did; null when it was stopped, its conversation deleted or access ended
   * meanwhile. A turn that changed something is kept however it ended, so that its changes can be seen and undone.
   */
  async keep(id: string, asked: AssistantQuestion, name: string | undefined, reply: string, sources: string[], trace: RunTrace): Promise<Extract<AssistantEvent, { turn: unknown }> | null> {
    const { id: turn, previous, place, question, about, picture, locale } = asked
    const now = Date.now()
    const running = `EXISTS (SELECT 1 FROM assistant_runs run WHERE run.organization_id = ?1 AND run.id = ?4 AND run.member_id = ${actingMember} AND (run.status IS NULL OR (run.status <> ${conversationGone} AND EXISTS (SELECT 1 FROM assistant_changes WHERE organization_id = ?1 AND run_id = ?4))))`
    const title = titleOf(asked, name)
    const [, kept] = await this.db.batch([
      this.prepare(`INSERT INTO conversations (organization_id, id, member_id, title, updated_at) SELECT ?1, ?3, ${actingMember}, ?5, ?6 WHERE ${running}
        ON CONFLICT (organization_id, id) DO UPDATE SET updated_at = excluded.updated_at`, id, turn, title, now),
      this.prepare(`INSERT INTO conversation_turns (organization_id, id, conversation_id, turn_index, place, locale, question, about, picture_id, reply, sources)
        SELECT ?1, ?4, ?3, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12 WHERE ${running} RETURNING id`, id, turn, previous + 1, JSON.stringify(place), locale, question, about ?? null, picture ?? null, reply.slice(0, limits.replyChars), JSON.stringify(sources)),
      this.finishing(turn, 200, trace),
    ])
    return kept!.results.length ? this.answered(id, turn) : null
  }

  /** The end of a run. What was said in it is kept for those who let the organization review it. */
  private finishing(run: string, status: number, { content, ...trace }: RunTrace) {
    const words = JSON.stringify(content ?? null)
    return this.db.prepare(`UPDATE assistant_runs SET status = ?3, trace = ?4,
        content = CASE WHEN (SELECT save_conversations FROM memberships WHERE organization_id = ?1 AND id = assistant_runs.member_id) = 1 THEN ?5 END
      WHERE organization_id = ?1 AND id = ?2 AND status IS NULL`).bind(this.scope.organization, run, status, JSON.stringify(trace), content && words.length <= limits.contentChars ? words : null)
  }
  /** Ends a run that was lost on its way, as a failure. A turn is kept of it when it had changed something. */
  async endLost(id: string, asked: AssistantQuestion, name: string | undefined, model: object) {
    const trace: RunTrace = { model, rounds: [], tools: [] }
    const changed = await this.db.prepare('SELECT 1 FROM assistant_changes WHERE organization_id = ? AND run_id = ? LIMIT 1').bind(this.scope.organization, asked.id).first()
    if (!changed || !await this.keep(id, asked, name, '', [], trace)) await this.finish(asked.id, 500, trace)
  }

  finish(run: string, status: number, trace: RunTrace) { return this.finishing(run, status, trace).run() }

  /** Whether the member may have lecture `id` explained, where they learn it. */
  async explains(id: string) {
    return !!await this.prepare(`SELECT 1 FROM learning_lectures l JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id
      WHERE l.organization_id = ?1 AND l.id = ?3 AND ${learnerMay('learning.explain', 'l.id', 'g')}`, id).first()
  }

  /** What the authors of learning `id` say about teaching it, once published. */
  async guide(id: string) {
    return this.prepare(`SELECT publication FROM learning_guides WHERE organization_id = ?1 AND learning_id = ?3 AND ${allowed('learning.view', '?3')}`, id).first<string | null>('publication')
  }
}

/** Removes the records of runs older than their organization keeps them. Conversations stay until their member deletes them. */
export const removeOldRuns = (db: D1Database) => db.prepare(`DELETE FROM assistant_runs WHERE started_at <= ?1 - (SELECT trace_days FROM organization_settings settings WHERE settings.organization_id = assistant_runs.organization_id) * ${dayMs}`).bind(Date.now()).run()
