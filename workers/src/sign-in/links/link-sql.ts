import { accountLinkLimits } from '@testready/shared'

/**
 * The SQL that issues a one-time link to the row `condition` selects, as token digest `tokenDigest` at time `now` (all SQL
 * expressions), replacing the one it had and returning when the new one ends as `expiresAt`. The Worker binds the
 * expressions as parameters; a deployment operator's script writes them as literals, so this module imports nothing else
 * from the Worker.
 */
const issued = 'token_digest = excluded.token_digest, created_at = excluded.created_at, expires_at = excluded.expires_at RETURNING expires_at AS expiresAt'

/** An invitation for membership row `member`. */
export const issueInvitationSql = (tokenDigest: string, now: string, condition: string) => `INSERT INTO invitation_links (token_digest, organization_id, member_id, created_at, expires_at)
  SELECT ${tokenDigest}, member.organization_id, member.id, ${now}, ${now} + ${accountLinkLimits.invitationMs} FROM memberships member WHERE member.status = 'invited' AND ${condition}
  ON CONFLICT (organization_id, member_id) DO UPDATE SET ${issued}`

/** A recovery link for account row `account`. */
export const issueRecoverySql = (tokenDigest: string, now: string, condition: string) => `INSERT INTO recovery_links (token_digest, account_id, created_at, expires_at)
  SELECT ${tokenDigest}, account.id, ${now}, ${now} + ${accountLinkLimits.recoveryMs} FROM accounts account WHERE account.status = 'active' AND ${condition}
  ON CONFLICT (account_id) DO UPDATE SET ${issued}`
