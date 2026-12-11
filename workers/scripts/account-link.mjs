import { createHash, randomBytes } from 'node:crypto'
import { accountLinkUrl } from '@testready/shared'
import { issueLinkSql } from '../src/platform/account-link-sql.ts'

/** `value` as a SQL literal. */
export const sqlLiteral = value => value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`

/**
 * A new one-time link for account `account`, as a deployment operator or the local preview issues it: its address on the
 * site at `origin`, and the SQL statement, with literal values, that issues it the way the site does when the account is
 * invited or active and matches `condition` (SQL over its `users` row).
 */
export function accountLink(account, origin, condition = '1') {
  const token = randomBytes(32).toString('base64url')
  const tokenDigest = sqlLiteral(createHash('sha256').update(token).digest('hex'))
  const sql = issueLinkSql({ tokenDigest, now: String(Date.now()) }, 'users', 'users',
    `users.id = ${sqlLiteral(account)} AND users.status IN ('invited', 'active') AND ${condition}`)
  return { url: accountLinkUrl(origin, token), sql: `${sql.trim()};` }
}
