import { z } from 'zod'
import { signInProviderLimits, type SignInProviderInput } from '@testready/shared'
import { platformAudit } from '../../access/audit'
import { byOperator } from '../../access/accounts/sessions'
import { AuditSql } from '../../platform/audit'
import type { Bindings } from '../../platform/web/http'
import { revisionField } from '../../platform/web/request'
import { discoverable, sealClientSecret } from './sign-in-providers'

/** The operator who changes the platform's sign-in providers: their account, and the digest of their session. */
interface Operator { actor: string; session: string }

const visibleText = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}]+$/u)

/** `PUT /platform/sign-in-providers/:id`: a new provider with its secret (`revision` null), or a change to one. */
export const signInProviderBody = z.strictObject({
  name: visibleText(signInProviderLimits.nameChars),
  issuer: z.url().startsWith('https://').max(signInProviderLimits.issuerChars),
  clientId: visibleText(signInProviderLimits.clientIdChars),
  clientSecret: visibleText(signInProviderLimits.clientSecretChars).nullable(),
  emailsVerified: z.boolean(),
  revision: revisionField.nullable(),
}).refine(input => input.revision !== null || input.clientSecret !== null, 'A new provider needs its client secret') satisfies z.ZodType<SignInProviderInput>

/**
 * Adds provider `id` (`revision` null) or changes it at `revision`, keeping its issuer and, unless a new one is given, its
 * secret, while the session is an operator's; audited in the same batch. The saved provider's revision, or an outcome the route answers:
 * `unreachable` when the issuer publishes no OpenID Connect metadata, `taken` when another provider has the issuer, or
 * `conflict` (a stale revision, a changed issuer, the provider limit, or a session that is no longer an operator's).
 */
export async function saveSignInProvider(env: Bindings, { actor, session }: Operator, id: string, input: SignInProviderInput):
  Promise<number | 'taken' | 'unreachable' | 'conflict'> {
  const { DB } = env
  const taken = await DB.prepare('SELECT 1 FROM sign_in_providers WHERE issuer = ? AND id <> ?').bind(input.issuer, id).first()
  if (taken) return 'taken'
  if (!await discoverable(input.issuer, input.clientId)) return 'unreachable'
  const secret = input.clientSecret === null ? null : await sealClientSecret(env, id, input.issuer, input.clientSecret)
  const write = input.revision === null
    ? DB.prepare(`INSERT INTO sign_in_providers (id, name, issuer, client_id, client_secret, emails_verified)
        SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM sign_in_providers) < ?
          AND NOT EXISTS (SELECT 1 FROM sign_in_providers WHERE issuer = ?) AND ${byOperator('?')}
        ON CONFLICT (id) DO NOTHING RETURNING revision`)
      .bind(id, input.name, input.issuer, input.clientId, secret, Number(input.emailsVerified), signInProviderLimits.providers, input.issuer, session)
    : DB.prepare(`UPDATE sign_in_providers SET name = ?, client_id = ?, client_secret = COALESCE(?, client_secret), emails_verified = ?,
        revision = revision + 1 WHERE id = ? AND issuer = ? AND revision = ? AND ${byOperator('?')} RETURNING revision`)
      .bind(input.name, input.clientId, secret, Number(input.emailsVerified), id, input.issuer, input.revision, session)
  const [saved] = await DB.batch<{ revision: number }>([
    write,
    platformAudit(DB, actor, { action: 'sign_in_provider.saved', target: id, detail: { name: input.name, issuer: input.issuer } }),
  ])
  return saved!.results[0]?.revision ?? 'conflict'
}

/** Removes provider `id`, by an operator and audited in the same batch; whether it did. Its linked identities stay. */
export async function removeSignInProvider(db: D1Database, { actor, session }: Operator, id: string) {
  const [, removed] = await db.batch([
    platformAudit(db, actor, { action: 'sign_in_provider.removed', target: id, detail: new AuditSql("json_object('name', provider.name, 'issuer', provider.issuer)") },
      { from: 'sign_in_providers provider', sql: `provider.id = ?1 AND ${byOperator('?2')}`, args: [id, session] }),
    db.prepare('DELETE FROM sign_in_providers WHERE id = ? AND changes() = 1 RETURNING id').bind(id),
  ])
  return removed!.results.length === 1
}
