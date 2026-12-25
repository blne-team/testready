import { z } from 'zod'
import { accountLinkUrl, type AccountLinkPreview } from '@testready/shared'
import { organizationAudit } from '../../access/audit'
import { digest, randomToken, randomTokenChars } from '../../platform/crypto/digest'

/**
 * One-time links. An invitation admits a person to the membership staff prepared for them, and attaches their account to
 * it: the one they have, or one the claim creates. A recovery link adds a way to sign in to an account. A link is the
 * site's address with a 256-bit random token in the URL fragment, so the token never reaches a server log; the SPA posts
 * it in a request body, and D1 keeps only its digest.
 */
export async function newLinkToken(origin: string) {
  const token = randomToken()
  return { url: accountLinkUrl(origin, token), tokenDigest: await digest(token) }
}

/**
 * A one-time link's token as a request carries it: any text, since a truncated or garbled token names no link and answers
 * `link_invalid` like an unknown one, not a malformed request.
 */
export const linkTokenField = z.string()
const linkToken = new RegExp(`^[A-Za-z0-9_-]{${randomTokenChars}}$`)

export interface InvitationLink { purpose: 'invitation'; tokenDigest: string; organizationId: string; organization: string; memberId: string; name: string; email: string | null }
export interface RecoveryLink { purpose: 'recovery'; tokenDigest: string; accountId: string; name: string; webauthnUserId: string; passkeys: number }
export type ClaimableLink = InvitationLink | RecoveryLink

/** SQL that is true while invitation `tokenDigest` can be claimed at `now` (SQL expressions). */
export const invitationOpen = (tokenDigest: string, now: string) => `EXISTS (SELECT 1 FROM invitation_links link
  JOIN memberships invited ON invited.organization_id = link.organization_id AND invited.id = link.member_id AND invited.status = 'invited'
  JOIN organizations inviting ON inviting.id = link.organization_id AND inviting.status = 'active'
  WHERE link.token_digest = ${tokenDigest} AND link.expires_at > ${now})`
/** SQL that is true while recovery link `tokenDigest` can be claimed at `now` for account `account` (SQL expressions). */
export const recoveryOpen = (tokenDigest: string, account: string, now: string) => `EXISTS (SELECT 1 FROM recovery_links link
  JOIN accounts recovered ON recovered.id = link.account_id AND recovered.status = 'active'
  WHERE link.token_digest = ${tokenDigest} AND link.account_id = ${account} AND link.expires_at > ${now})`

/** The link whose token has digest `tokenDigest`, while it can be claimed, or null. */
export async function claimableLink(db: D1Database, tokenDigest: string): Promise<ClaimableLink | null> {
  const now = Date.now()
  const [invitation, recovery] = await db.batch([
    db.prepare(`SELECT 'invitation' AS purpose, link.token_digest AS tokenDigest, link.organization_id AS organizationId, organization.name AS organization,
        member.id AS memberId, member.name, member.email
      FROM invitation_links link JOIN organizations organization ON organization.id = link.organization_id
      JOIN memberships member ON member.organization_id = link.organization_id AND member.id = link.member_id
      WHERE link.token_digest = ?1 AND ${invitationOpen('?1', '?2')}`).bind(tokenDigest, now),
    db.prepare(`SELECT 'recovery' AS purpose, link.token_digest AS tokenDigest, account.id AS accountId, account.name, account.webauthn_user_id AS webauthnUserId,
        (SELECT COUNT(*) FROM passkeys WHERE account_id = account.id) AS passkeys
      FROM recovery_links link JOIN accounts account ON account.id = link.account_id
      WHERE link.token_digest = ?1 AND ${recoveryOpen('?1', 'account.id', '?2')}`).bind(tokenDigest, now),
  ])
  return (invitation!.results[0] ?? recovery!.results[0] ?? null) as ClaimableLink | null
}

/** The claimable link a request's `token` names, or null, also for text that is no link token. */
export async function linkOfToken(db: D1Database, token: string) {
  return linkToken.test(token) ? claimableLink(db, await digest(token)) : null
}

/** What anyone holding the link reads of it before they claim it. */
export const linkPreview = (link: ClaimableLink): AccountLinkPreview =>
  link.purpose === 'invitation' ? { purpose: link.purpose, name: link.name, organization: link.organization } : { purpose: link.purpose, name: link.name }

/**
 * The passkey user handle of the account an invitation will create, which the browser needs before the account exists: the
 * same each time the link is opened, and saying nothing about the person.
 */
export const invitedHandle = (tokenDigest: string) => digest(`webauthn-user:${tokenDigest}`)

/**
 * The statements that attach account `account` to the membership `link` invites them to, and use the link up, in one
 * batch; the first returns a row when it did. Nothing changes for an account that is already a member of the organization,
 * so the link stays for whom it was meant. Joining also ends the account's open recovery link: staff may only recover an
 * account that belongs nowhere else, which this join may have changed.
 */
export function joinStatements(db: D1Database, link: InvitationLink, account: string, session: string) {
  const { organizationId, memberId, tokenDigest } = link
  const joined = `EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ?2 AND account_id = ?3)`
  return [
    db.prepare(`UPDATE memberships SET account_id = ?3, status = 'active', revision = revision + 1
      WHERE organization_id = ?1 AND id = ?2 AND status = 'invited' AND ${invitationOpen('?4', '?5')}
        AND EXISTS (SELECT 1 FROM accounts WHERE id = ?3 AND status = 'active')
        AND NOT EXISTS (SELECT 1 FROM memberships held WHERE held.organization_id = ?1 AND held.account_id = ?3)
      RETURNING id`).bind(organizationId, memberId, account, tokenDigest, Date.now()),
    db.prepare(`DELETE FROM recovery_links WHERE account_id = ?3 AND ${joined} AND changes() = 1`).bind(organizationId, memberId, account),
    db.prepare(`DELETE FROM invitation_links WHERE token_digest = ?4 AND ${joined} RETURNING member_id`).bind(organizationId, memberId, account, tokenDigest),
    organizationAudit(db, { organization: organizationId, session }, { action: 'member.joined', target: memberId, actor: memberId }),
  ]
}
