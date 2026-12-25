import { dayMs, type MemberAiAllowance } from '@testready/shared'
import { actingMember, allowed } from '../../access/sql/rule'
import type { Scope } from '../../access/access'
import { ScopedRepository } from '../../access/repository'
import { groupSetting } from '../../platform/storage/group-settings'
import type { CompletionAllowance } from './model'

/**
 * How many tokens a member may use of the organization's text models in a UTC day (`aiUsageLimits`): their own allowance,
 * else that of the group assignment that gives them their model, else the organization's. In the SQL here ?1 is the
 * organization, and a member or a day is a SQL expression.
 */

const own = (member: string) => `(SELECT daily_tokens FROM ai_member_allowances WHERE organization_id = ?1 AND member_id = ${member})`
const ofGroup = (member: string) => groupSetting('ai_group_assignments', 'daily_tokens', member)
/** SQL: the daily tokens of member `member`. */
export const dailyAllowance = (member: string) => `COALESCE(${own(member)}, ${ofGroup(member)}, (SELECT daily_tokens FROM ai_settings WHERE organization_id = ?1))`
const used = (member: string, day: string) => `IFNULL((SELECT tokens FROM ai_daily_usage WHERE organization_id = ?1 AND member_id = ${member} AND day = ${day}), 0)`
/** SQL: the tokens member `member` has left on day `day`; the one check of the allowance. */
export const remainingTokens = (member: string, day: string) => `${dailyAllowance(member)} - ${used(member, day)}`

/** The UTC day the allowance counts in, as days since the Unix epoch. */
export const usageDay = () => Math.floor(Date.now() / dayMs)


/** Counts what member `member` uses, also when their session ends before the answer comes. */
export const recordUsage = ({ db, organization }: Pick<Scope, 'db' | 'organization'>, member: string) => async (tokens: number) => {
  const day = usageDay()
  const [, , left] = await db.batch<{ remaining: number }>([
    db.prepare(`INSERT INTO ai_daily_usage (organization_id, member_id, day, tokens)
      SELECT organization_id, id, ?3, ?4 FROM memberships WHERE organization_id = ?1 AND id = ?2 AND ?4 > 0
      ON CONFLICT (organization_id, member_id, day) DO UPDATE SET tokens = tokens + excluded.tokens`).bind(organization, member, day, tokens),
    db.prepare('DELETE FROM ai_daily_usage WHERE organization_id = ? AND member_id = ? AND day < ?').bind(organization, member, day),
    db.prepare(`SELECT ${remainingTokens('?2', '?3')} AS remaining`).bind(organization, member, day),
  ])
  return left!.results[0]!.remaining
}

/**
 * The allowance of the member behind the session for a request that runs on no text model, such as a transcription, or
 * `ai_daily_limit` when nothing is left of it. It is the same allowance their model counts against.
 */
export async function mediaAllowance(scope: Scope): Promise<CompletionAllowance | 'ai_daily_limit'> {
  const row = await scope.db.prepare(`WITH acting AS (SELECT ${actingMember} AS id) SELECT id, ${remainingTokens('acting.id', '?3')} AS remaining FROM acting WHERE id IS NOT NULL`)
    .bind(scope.organization, scope.session, usageDay()).first<{ id: string; remaining: number }>()
  return row && row.remaining > 0 ? { remaining: row.remaining, record: recordUsage(scope, row.id) } : 'ai_daily_limit'
}

/** The allowances staff give single members. */
export class MemberAllowances extends ScopedRepository {
  /** Member `id`'s allowance, for staff who may read the organization's AI and see its people; null for others. */
  async of(id: string): Promise<MemberAiAllowance | null> {
    return await this.prepare(`SELECT ${own('?3')} AS own, ${dailyAllowance('?3')} AS effective, ${used('?3', '?4')} AS usedToday,
        CASE WHEN ${own('?3')} IS NOT NULL THEN 'member' WHEN ${ofGroup('?3')} IS NOT NULL THEN 'group' ELSE 'organization' END AS source
      FROM memberships member WHERE member.organization_id = ?1 AND member.id = ?3 AND ${allowed('members.read', '?1')} AND ${allowed('ai.config.read', '?1')}`, id, usageDay())
      .first<MemberAiAllowance>()
  }

  /** Gives member `id` `tokens` a day of their own, or takes that away (null), while it still is `expected`; whether it did. */
  async set(id: string, tokens: number | null, expected: number | null) {
    const guard = `EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ?3) AND ${own('?3')} IS ?4 AND ${allowed('ai.config.write', '?1')} AND ${allowed('members.read', '?1')}`
    const [saved] = await this.db.batch([
      tokens === null
        ? this.prepare(`DELETE FROM ai_member_allowances WHERE organization_id = ?1 AND member_id = ?3 AND ${guard} RETURNING member_id`, id, expected)
        : this.prepare(`INSERT INTO ai_member_allowances (organization_id, member_id, daily_tokens) SELECT ?1, ?3, ?5 WHERE ${guard}
            ON CONFLICT (organization_id, member_id) DO UPDATE SET daily_tokens = excluded.daily_tokens RETURNING member_id`, id, expected, tokens),
      this.audit({ action: 'ai.member_allowance_changed', target: id, detail: { dailyTokens: tokens } }),
    ])
    return saved!.results.length > 0
  }
}
