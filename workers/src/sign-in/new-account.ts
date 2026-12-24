import { invitationOpen, type InvitationLink } from './links'

/**
 * The statement that creates the account claiming invitation `link` while the link is open and `condition` (SQL over its
 * `args`, from ?1) holds, with passkey user handle `handle`.
 */
export function newAccountStatement(db: D1Database, { id, name, handle }: { id: string; name: string; handle: string }, link: InvitationLink,
  condition: { sql: string; args: readonly unknown[] }) {
  const at = (index: number) => `?${condition.args.length + index}`
  return db.prepare(`INSERT INTO accounts (id, name, webauthn_user_id, created_at) SELECT ${at(1)}, ${at(2)}, ${at(3)}, ${at(4)}
    WHERE ${invitationOpen(at(5), at(4))} AND ${condition.sql} RETURNING id`)
    .bind(...condition.args, id, name, handle, Date.now(), link.tokenDigest)
}
