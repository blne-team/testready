import { z } from 'zod'
import { findLocale, isLocale, supportedLocales, type Locale, type SiteLanguages, type SiteLanguageSettings } from '@testready/shared'
import { ownerAccess } from './access-sql'
import { auditStatement } from './audit'
import { revisionField } from './request'

/** The site's languages: one seeded row (schema.sql, `defaultSiteLanguages` at revision 0) that only an owner changes. */
export async function readSiteLanguages(db: D1Database): Promise<SiteLanguageSettings> {
  const row = (await db.prepare(`SELECT enabled_locales AS enabled, default_locale AS defaultLocale, content_locale AS contentLocale, revision
    FROM site_language_settings WHERE id = 1`)
    .first<{ enabled: string; defaultLocale: Locale; contentLocale: Locale; revision: number }>())!
  return { ...row, enabled: JSON.parse(row.enabled) }
}

/** The site's content language as a SQL expression, for a read that needs it beside its rows. */
export const contentLocaleSql = '(SELECT content_locale FROM site_language_settings WHERE id = 1)'

/** The language of the site's study content, for the prompts and text processing that depend on it. */
export async function contentLanguage(db: D1Database) {
  return findLocale((await readSiteLanguages(db)).contentLocale)!
}

const locale = z.custom<Locale>(isLocale)

/**
 * `PUT /manager/site/languages`: distinct supported locales, a default among them, and
 * any supported content language, at the revision the owner read. The enabled list is stored in `supportedLocales` order
 * so equal settings compare equal.
 */
export const siteLanguagesBody = z.strictObject({
  enabled: z.array(locale).refine(enabled => new Set(enabled).size === enabled.length),
  defaultLocale: locale,
  contentLocale: locale,
  revision: revisionField,
}).refine(({ enabled, defaultLocale }) => enabled.includes(defaultLocale))
  .transform(({ enabled, revision, ...languages }) => ({
    languages: { enabled: supportedLocales.map(({ code }) => code).filter(code => enabled.includes(code)), ...languages } satisfies SiteLanguages,
    revision,
  }))

/** Saves the setting if `revision` is current and the session belongs to an owner; audits the change in the same batch. */
export async function updateSiteLanguages(db: D1Database, languages: SiteLanguages, revision: number, actor: string, session: string) {
  const [updated] = await db.batch([
    db.prepare(`UPDATE site_language_settings SET enabled_locales = ?1, default_locale = ?2, content_locale = ?3, revision = revision + 1
      WHERE id = 1 AND revision = ?4 AND ${ownerAccess('?5', '?6')}`)
      .bind(JSON.stringify(languages.enabled), languages.defaultLocale, languages.contentLocale, revision, actor, session),
    auditStatement(db, { actor, session, action: 'site.languages_updated', target: 'site_language_settings', detail: languages }),
  ])
  return updated!.meta.changes === 1
}
