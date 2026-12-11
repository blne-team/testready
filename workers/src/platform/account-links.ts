import { accountLinkUrl, type AccountLinkPreview } from '@testready/shared'
import { issueLinkSql } from './account-link-sql'
import { z } from 'zod'
import { digest, randomToken, randomTokenChars } from './digest'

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

interface ClaimableLink extends AccountLinkPreview {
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

/** A one-time link's token as a request carries it. */
export const linkTokenField = z.string().length(randomTokenChars).regex(/^[A-Za-z0-9_-]+$/)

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
