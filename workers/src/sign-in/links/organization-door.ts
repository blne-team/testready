import type { Locale, OrganizationLanguages, PublicOrganization } from '@testready/shared'

export type LanguageRow = { enabled: string; defaultLocale: Locale; contentLocale: Locale }
export const languageFields = 'settings.enabled_locales AS enabled, settings.default_locale AS defaultLocale, settings.content_locale AS contentLocale'
export const languagesOf = (row: LanguageRow): OrganizationLanguages => ({ enabled: JSON.parse(row.enabled), default: row.defaultLocale, content: row.contentLocale })

/** What a visitor who is not signed in sees of an active organization at address `slug`: its name, languages and whether people may register. */
export async function publicOrganization(db: D1Database, slug: string): Promise<PublicOrganization | null> {
  const row = await db.prepare(`SELECT organization.id, organization.slug, organization.name, ${languageFields}, settings.registration, settings.allowed_domains AS domains
    FROM organizations organization JOIN organization_settings settings ON settings.organization_id = organization.id
    WHERE organization.slug = ? AND organization.status = 'active'`).bind(slug)
    .first<LanguageRow & { id: string; slug: string; name: string; registration: number; domains: string }>()
  return row && {
    organization: { id: row.id, slug: row.slug, name: row.name }, languages: languagesOf(row),
    registration: { open: row.registration === 1, domains: JSON.parse(row.domains) },
  }
}

/**
 * SQL that is true while organization `organization` lets a provider sign-in whose verified email is in `domain` (both SQL
 * expressions, the domain in lowercase) join without an invitation: it is active, registration is open, and the domain is
 * allowed or any is.
 */
export const registrationOpenTo = (organization: string, domain: string) => `EXISTS (SELECT 1 FROM organization_settings settings
  JOIN organizations open ON open.id = settings.organization_id AND open.status = 'active'
  WHERE settings.organization_id = ${organization} AND settings.registration = 1 AND (json_array_length(settings.allowed_domains) = 0
    OR EXISTS (SELECT 1 FROM json_each(settings.allowed_domains) allowed WHERE allowed.value = ${domain})))`
