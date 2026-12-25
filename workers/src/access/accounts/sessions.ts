import { sessionLimits } from '@testready/shared'
import { sqlNow } from '../../platform/clock'
import { digest } from '../../platform/crypto/digest'

/** The person signed in to this browser. */
export interface SignedInAccount { id: string; name: string; operator: boolean; expiresAt: number }

/** SQL for the account of browser session `session` (an expression for its digest), while it is live; an agent's session has none. */
export const browserAccount = (session: string) => `(SELECT own.account_id FROM sessions own JOIN accounts holder ON holder.id = own.account_id AND holder.status = 'active'
  WHERE own.token_digest = ${session} AND own.agent = 0 AND own.expires_at > ${sqlNow})`
/** SQL that is true while browser session `session` is an operator's. */
export const byOperator = (session: string) => `EXISTS (SELECT 1 FROM accounts operator WHERE operator.id = ${browserAccount(session)} AND operator.operator = 1)`

/**
 * SQL for the member of organization ?1 whose own records the person behind browser session ?2 may take away: also while
 * their membership is suspended, or the organization is, for as long as they are its member.
 */
export const recordsOf = `(SELECT owner.id FROM memberships owner WHERE owner.organization_id = ?1 AND owner.account_id = ${browserAccount('?2')} AND owner.status IN ('active', 'suspended'))`

export async function signedInAccount(db: D1Database, session: string): Promise<SignedInAccount | null> {
  const row = await db.prepare(`SELECT account.id, account.name, account.operator, live.expires_at AS expiresAt
    FROM accounts account JOIN sessions live ON live.token_digest = ?1 WHERE account.id = ${browserAccount('?1')}`)
    .bind(session).first<Omit<SignedInAccount, 'operator'> & { operator: number }>()
  return row && { ...row, operator: row.operator === 1 }
}

/**
 * The statement that starts browser session `token` for account `account` while the account is active and `condition`
 * holds (both SQL over `args`, from ?1), in the batch that signs the person in. It returns a row when it started one.
 */
export async function sessionStatement(db: D1Database, token: string, account: string, args: readonly unknown[], condition = '1') {
  return db.prepare(`INSERT INTO sessions (token_digest, account_id, expires_at)
    SELECT ?${args.length + 1}, account.id, ?${args.length + 2} FROM accounts account WHERE account.id = ${account} AND account.status = 'active' AND ${condition}
    RETURNING account_id AS accountId`).bind(...args, await digest(token), Date.now() + sessionLimits.browserMs)
}

/**
 * The statements that end every session of account `account` (SQL over `args`, from ?1) while `condition` holds. Agents go
 * first, each taking its own session with it.
 */
export const endSessions = (db: D1Database, account: string, args: readonly unknown[], condition = '1') => [
  db.prepare(`DELETE FROM resources WHERE ${condition} AND (organization_id, id) IN (SELECT agent.organization_id, agent.id FROM agent_connections agent
    JOIN sessions held ON held.token_digest = agent.session_digest WHERE held.account_id = ${account})`).bind(...args),
  db.prepare(`DELETE FROM sessions WHERE account_id = ${account} AND ${condition}`).bind(...args),
]
