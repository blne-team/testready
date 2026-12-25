import { accountLinkUrl } from '@testready/shared'
import { digest, randomToken } from '../src/platform/crypto/digest.ts'
import { issueRecoverySql } from '../src/sign-in/links/link-sql.ts'

/** `value` as a SQL literal. */
export const sqlLiteral = value => value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`

/**
 * A new one-time link that lets the holder of active account `account` create a passkey, as a deployment operator or the
 * local preview issues it: its address on the site at `origin`, and the SQL statement, with literal values, that issues it
 * while the account matches `condition` (SQL over its row, `account`).
 */
export async function accountLink(account, origin, condition = '1') {
  const token = randomToken()
  const sql = issueRecoverySql(sqlLiteral(await digest(token)), String(Date.now()), `account.id = ${sqlLiteral(account)} AND ${condition}`)
  return { url: accountLinkUrl(origin, token), sql: `${sql.trim()};` }
}
