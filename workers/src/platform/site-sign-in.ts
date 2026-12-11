import { z } from 'zod'
import { emailDomainPattern, signInProviderLimits, siteSignInLimits, type SignInProviderInput, type SiteRegistration, type SiteSignInSettings } from '@testready/shared'
import { ownerAccess } from './access-sql'
import { auditDetailSql, auditStatement } from './audit'
import type { Bindings } from './http'
import { idField, revisionField } from './request'
import { discoverable, providerCallbackPath, readSignInProviders, sealClientSecret } from './sign-in-providers'

/** How people join the site: one seeded row (schema.sql, registration off at revision 0) that only an owner changes. */
export async function readSiteSignIn(db: D1Database): Promise<SiteRegistration & { revision: number }> {
  const row = (await db.prepare(`SELECT registration, allowed_domains AS allowedDomains, registration_group_id AS registrationGroupId, revision
    FROM site_sign_in_settings WHERE id = 1`).first<{ registration: number; allowedDomains: string; registrationGroupId: string | null; revision: number }>())!
  return { ...row, registration: row.registration === 1, allowedDomains: JSON.parse(row.allowedDomains) }
}

const domain = z.string().trim().toLowerCase().regex(emailDomainPattern)

/**
 * `PUT /manager/site/sign-in`: registration on or off, distinct allowed domains and the group a registered account joins
 * (none when null), at the revision the owner read.
 */
export const siteSignInBody = z.strictObject({
  registration: z.boolean(),
  allowedDomains: z.array(domain).max(siteSignInLimits.domains).refine(domains => new Set(domains).size === domains.length),
  registrationGroupId: idField.nullable(),
  revision: revisionField,
}).transform(({ revision, registration, allowedDomains, registrationGroupId }) =>
  ({ signIn: { registration, allowedDomains: [...allowedDomains].sort(), registrationGroupId } satisfies SiteRegistration, revision }))

/**
 * Saves the setting if `revision` is current, the session belongs to an owner and the group, if named, exists; audits the
 * change in the same batch.
 */
export async function updateSiteSignIn(db: D1Database, signIn: SiteRegistration, revision: number, actor: string, session: string) {
  const [updated] = await db.batch([
    db.prepare(`UPDATE site_sign_in_settings SET registration = ?1, allowed_domains = ?2, registration_group_id = ?6, revision = revision + 1
      WHERE id = 1 AND revision = ?3 AND ${ownerAccess('?4', '?5')} AND (?6 IS NULL OR EXISTS (SELECT 1 FROM learner_groups WHERE id = ?6))`)
      .bind(Number(signIn.registration), JSON.stringify(signIn.allowedDomains), revision, actor, session, signIn.registrationGroupId),
    auditStatement(db, { actor, session, action: 'site.sign_in_updated', target: 'site_sign_in_settings', detail: signIn }),
  ])
  return updated!.meta.changes === 1
}

/**
 * Whether the site lets a provider sign-in create an account for an email in domain `domain` (a SQL expression for the
 * lowercase part after the `@`): registration is on, and the domain is allowed or the list allows any.
 */
export const registrationOpenTo = (domain: string) => `EXISTS (SELECT 1 FROM site_sign_in_settings settings WHERE settings.id = 1
  AND settings.registration = 1 AND (json_array_length(settings.allowed_domains) = 0
    OR EXISTS (SELECT 1 FROM json_each(settings.allowed_domains) allowed WHERE allowed.value = ${domain})))`

/**
 * Everything the owner manages under Site → Sign-in: registration with the groups a registered account can join, the
 * providers, and the redirect URI they register.
 */
export async function siteSignInSettings(env: Bindings): Promise<SiteSignInSettings> {
  const [signIn, providers, { results: groups }] = await Promise.all([readSiteSignIn(env.DB), readSignInProviders(env.DB),
    env.DB.prepare('SELECT id, name FROM learner_groups ORDER BY name COLLATE NOCASE, id').all<{ id: string; name: string }>()])
  return { ...signIn, groups, providers, redirectUri: new URL(providerCallbackPath, env.APP_ORIGIN).href }
}

const visibleText = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}]+$/u)

/** `PUT /manager/site/sign-in/providers/:id`: a new provider with its secret (`revision` null), or a change to one. */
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
 * secret; owner-only and audited in the same batch. The saved provider's revision, or an outcome the route answers:
 * `unreachable` when the issuer publishes no OpenID Connect metadata, `taken` when another provider has the issuer, or
 * `conflict` (a stale revision, a changed issuer, the provider limit, or a session that is no longer an owner's).
 */
export async function saveSignInProvider(env: Bindings, id: string, input: SignInProviderInput, actor: string, session: string):
  Promise<number | 'taken' | 'unreachable' | 'conflict'> {
  const { DB } = env
  const taken = await DB.prepare('SELECT 1 FROM sign_in_providers WHERE issuer = ? AND id <> ?').bind(input.issuer, id).first()
  if (taken) return 'taken'
  if (!await discoverable(input.issuer, input.clientId)) return 'unreachable'
  const secret = input.clientSecret === null ? null : await sealClientSecret(env, id, input.issuer, input.clientSecret)
  const owner = ownerAccess('?', '?')
  const write = input.revision === null
    ? DB.prepare(`INSERT INTO sign_in_providers (id, name, issuer, client_id, client_secret, emails_verified)
        SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM sign_in_providers) < ?
          AND NOT EXISTS (SELECT 1 FROM sign_in_providers WHERE issuer = ?) AND ${owner}
        ON CONFLICT (id) DO NOTHING RETURNING revision`)
      .bind(id, input.name, input.issuer, input.clientId, secret, Number(input.emailsVerified), signInProviderLimits.providers, input.issuer, actor, session)
    : DB.prepare(`UPDATE sign_in_providers SET name = ?, client_id = ?, client_secret = COALESCE(?, client_secret), emails_verified = ?,
        revision = revision + 1 WHERE id = ? AND issuer = ? AND revision = ? AND ${owner} RETURNING revision`)
      .bind(input.name, input.clientId, secret, Number(input.emailsVerified), id, input.issuer, input.revision, actor, session)
  const [saved] = await DB.batch<{ revision: number }>([
    write,
    auditStatement(DB, { actor, session, action: 'site.sign_in_provider_saved', target: id, detail: { name: input.name, issuer: input.issuer } }),
  ])
  return saved!.results[0]?.revision ?? 'conflict'
}

/** Removes provider `id`, owner-only and audited in the same batch; whether it did. Its linked identities stay. */
export async function removeSignInProvider(db: D1Database, id: string, actor: string, session: string) {
  const [audited] = await db.batch([
    auditStatement(db, { actor, session, action: 'site.sign_in_provider_removed', target: id,
      detail: auditDetailSql<'site.sign_in_provider_removed'>({ name: 'provider.name', issuer: 'provider.issuer' }) },
    { from: 'sign_in_providers provider', sql: `provider.id = ? AND ${ownerAccess('?', '?')}`, args: [id, actor, session] }),
    db.prepare('DELETE FROM sign_in_providers WHERE id = ? AND changes() = 1').bind(id),
  ])
  return audited!.meta.changes === 1
}
