import { z } from 'zod'
import { emailDomainPattern, siteSignInLimits, type SiteRegistration, type SiteSignInSettings } from '@testready/shared'
import type { Bindings } from '../platform/http'
import { read, readBatch } from '../platform/reads'
import { idField, revisionField } from '../platform/request'
import { saveSiteSetting, type SettingEditor } from '../platform/site-settings'
import { providerCallbackUrl, signInProvidersRead } from './sign-in-providers'

type SignInRow = { registration: number; allowedDomains: string; registrationGroupId: string | null; revision: number }

/** How people join the site: one seeded row (schema.sql, registration off at revision 0) that only an owner changes. */
export const siteSignInRead = (db: D1Database) => read(db.prepare(`SELECT registration, allowed_domains AS allowedDomains,
  registration_group_id AS registrationGroupId, revision FROM site_sign_in_settings WHERE id = 1`),
([row]: SignInRow[]): SiteRegistration & { revision: number } =>
  ({ ...row!, registration: row!.registration === 1, allowedDomains: JSON.parse(row!.allowedDomains) }))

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

/** Saves the setting if `revision` is current, the session belongs to an owner and the group, if named, exists; audited. */
export const updateSiteSignIn = (db: D1Database, editor: SettingEditor, signIn: SiteRegistration, revision: number) =>
  saveSiteSetting(db, editor, {
    table: 'site_sign_in_settings', revision, access: 'owner',
    values: { registration: Number(signIn.registration), allowed_domains: JSON.stringify(signIn.allowedDomains), registration_group_id: signIn.registrationGroupId },
    condition: { sql: '? IS NULL OR EXISTS (SELECT 1 FROM learner_groups WHERE id = ?)', args: [signIn.registrationGroupId, signIn.registrationGroupId] },
  }, { action: 'site.sign_in_updated', target: 'site_sign_in_settings', detail: signIn })

/**
 * Everything the owner manages under Site → Sign-in: registration, the providers, and the redirect URI they register. The
 * groups a registered account can join are the manager workspace's group directory (`GET /manager/groups`).
 */
export async function siteSignInSettings(env: Bindings): Promise<SiteSignInSettings> {
  const [signIn, providers] = await readBatch(env.DB, [siteSignInRead(env.DB), signInProvidersRead(env.DB)])
  return { ...signIn, providers, redirectUri: providerCallbackUrl(env).href }
}
