import { accountLinkLimits } from '@testready/shared'

/**
 * The SQL that issues a one-time link as the token digest `tokenDigest` at time `now` (SQL expressions) to the account row
 * `account` of `from` that `condition` selects, replacing the account's previous link and returning the new expiry as
 * `expiresAt`. The expiry follows from the account's status: an invitation while it is invited, a recovery once active.
 * The application Worker binds the expressions as parameters; a deployment operator's script writes them as literals.
 * This module imports nothing else from the Worker, so the operator scripts can import it.
 */
export const issueLinkSql = ({ tokenDigest, now }: { tokenDigest: string; now: string }, account: string, from: string, condition: string) => `
  INSERT INTO account_links (token_digest, user_id, created_at, expires_at)
  SELECT ${tokenDigest}, ${account}.id, ${now},
    ${now} + CASE ${account}.status WHEN 'invited' THEN ${accountLinkLimits.invitationMs} ELSE ${accountLinkLimits.recoveryMs} END
  FROM ${from} WHERE ${condition}
  ON CONFLICT (user_id) DO UPDATE SET token_digest = excluded.token_digest, created_at = excluded.created_at, expires_at = excluded.expires_at
  RETURNING expires_at AS expiresAt`
