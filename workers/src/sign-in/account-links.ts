import { accountLinkUrl, type AccountLinkPreview, type AuditDetails } from '@testready/shared'
import { issueLinkSql } from './account-link-sql'
import { z } from 'zod'
import { auditStatement, type AuditEntry } from '../platform/audit'
import { digest, randomToken, randomTokenChars } from '../platform/digest'
import { IdentityRepository } from '../platform/identity'

/**
 * One-time links that admit a person to their account: an invitation while the account is invited, a recovery link once
 * it is active. A link is the site address with a 256-bit random token in the URL fragment, so the token never reaches
 * a server log; the SPA posts it in a request body. D1 keeps only the token's digest (`account_links`).
 */
export async function newLinkToken(origin: string) {
  const token = randomToken()
  return { url: accountLinkUrl(origin, token), tokenDigest: await digest(token) }
}

/**
 * The statement that issues account `account`'s link (a `users` row alias in `from`, selected by `condition` over the `?`
 * arguments in `args`) as `tokenDigest`, replacing the account's previous link; it returns the link's `expiresAt`.
 */
export function issueLinkStatement(db: D1Database, tokenDigest: string, account: string, from: string, condition: string, args: readonly unknown[]) {
  const now = Date.now()
  return db.prepare(issueLinkSql({ tokenDigest: '?', now: '?' }, account, from, condition)).bind(tokenDigest, now, now, ...args)
}

export interface ClaimableLink extends AccountLinkPreview {
  userId: string
  tokenDigest: string
  email: string | null
  webauthnUserId: string
  passkeys: number
}

/**
 * Whether the link whose digest is `tokenDigest` admits account `account` at time `now` (SQL expressions): it is
 * unexpired, and the account is invited (an invitation) or active (a recovery).
 */
export const linkAdmits = (tokenDigest: string, account: string, now: string) => `EXISTS (SELECT 1 FROM account_links link
  JOIN users admitted ON admitted.id = link.user_id WHERE link.token_digest = ${tokenDigest} AND link.user_id = ${account}
    AND link.expires_at > ${now} AND admitted.status IN ('invited', 'active'))`

/**
 * A one-time link's token as a request carries it: any text, since a truncated or garbled token names no link and answers
 * `link_invalid` like an unknown one (`linkOfToken`), not a malformed request.
 */
export const linkTokenField = z.string()
const linkToken = new RegExp(`^[A-Za-z0-9_-]{${randomTokenChars}}$`)

/** The account that the link whose token digest is `tokenDigest` admits while the link is claimable, or null. */
export async function claimableLink(db: D1Database, tokenDigest: string) {
  const account = await db.prepare(`
    SELECT u.id AS userId, u.name, u.email, u.webauthn_user_id AS webauthnUserId,
      CASE u.status WHEN 'invited' THEN 'invitation' ELSE 'recovery' END AS purpose,
      (SELECT COUNT(*) FROM passkeys WHERE user_id = u.id) AS passkeys
    FROM users u WHERE ${linkAdmits('?1', 'u.id', '?2')}
  `).bind(tokenDigest, Date.now()).first<Omit<ClaimableLink, 'tokenDigest'>>()
  return account && { ...account, tokenDigest }
}

/** The claimable link a request's `token` names (`claimableLink`), or null, also for text that is no link token. */
export async function linkOfToken(db: D1Database, token: string) {
  return linkToken.test(token) ? claimableLink(db, await digest(token)) : null
}

/** The sign-in method a claim adds to the link's account, as its audit entry records it. */
type ClaimedMethod = { [A in 'account.passkey_added' | 'account.identity_linked']: { action: A; detail: AuditDetails[A] } }[
  'account.passkey_added' | 'account.identity_linked']

/**
 * The statements that claim `link` with a new sign-in method, to run in one batch after the statement that stores the
 * method while the link is still claimable: they use the link, activate an invited account, start browser session
 * `sessionToken`, and record the method added and that the account joined or recovered access. Each runs only once the
 * method is stored, which `stored` (SQL over its `args`) tells.
 */
export async function claimLinkStatements(db: D1Database, link: ClaimableLink, sessionToken: string,
  stored: { sql: string; args: readonly unknown[] }, method: ClaimedMethod) {
  const session = await digest(sessionToken)
  const entry = { actor: link.userId, session, target: link.userId }
  return [
    db.prepare(`DELETE FROM account_links WHERE token_digest = ? AND ${stored.sql}`).bind(link.tokenDigest, ...stored.args),
    db.prepare(`UPDATE users SET status = 'active' WHERE id = ? AND status = 'invited' AND ${stored.sql}`).bind(link.userId, ...stored.args),
    await new IdentityRepository(db).sessionStatement(sessionToken, '?', [link.userId, ...stored.args], stored.sql),
    auditStatement(db, { ...entry, ...method } as AuditEntry<ClaimedMethod['action']>, stored),
    auditStatement(db, { ...entry, action: link.purpose === 'invitation' ? 'account.joined' : 'account.recovered' }, stored),
  ]
}
