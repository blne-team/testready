import { defaultSiteLanguages, fallbackLocale, findLocale, isLocale, supportedLocales, type Locale, type SiteLanguages, type SiteLanguageSettings } from '@testready/shared'
import { liveAccount } from './access-sql'
import { digest } from './digest'
import { badRequest, fields } from './http'

/** The site's languages. Revision 0 means no owner has saved the setting and the default applies. */
export async function readSiteLanguages(db: D1Database): Promise<SiteLanguageSettings> {
  const row = await db.prepare(`SELECT enabled_locales AS enabled, default_locale AS defaultLocale, content_locale AS contentLocale, revision
    FROM site_language_settings WHERE id = 1`)
    .first<{ enabled: string; defaultLocale: Locale; contentLocale: Locale; revision: number }>()
  return row ? { ...row, enabled: JSON.parse(row.enabled) } : { ...defaultSiteLanguages, revision: 0 }
}

/** The language of the site's study content, for the prompts and text processing that depend on it. */
export async function contentLanguage(db: D1Database) {
  return findLocale((await readSiteLanguages(db)).contentLocale)!
}

/**
 * Decodes a language setting: distinct supported locales that include the fallback locale, a default among them, and any
 * supported content language. The enabled list is stored in `supportedLocales` order so equal settings compare equal.
 */
export function parseSiteLanguages(value: unknown): SiteLanguages {
  const { enabled, defaultLocale, contentLocale, ...extra } = fields(value)
  if (Object.keys(extra).length || !Array.isArray(enabled) || !enabled.every(isLocale) || new Set(enabled).size !== enabled.length) badRequest()
  if (!enabled.includes(fallbackLocale) || !isLocale(defaultLocale) || !enabled.includes(defaultLocale) || !isLocale(contentLocale)) badRequest()
  return { enabled: supportedLocales.map(locale => locale.code).filter(code => enabled.includes(code)), defaultLocale, contentLocale }
}

/** Saves the setting if `revision` is current and the session belongs to an owner; audits the change in the same batch. */
export async function updateSiteLanguages(db: D1Database, languages: SiteLanguages, revision: number, actorId: string, session: string) {
  const [updated] = await db.batch([
    db.prepare(`INSERT INTO site_language_settings (id, enabled_locales, default_locale, content_locale, revision)
      SELECT 1, ?1, ?2, ?3, ?4 + 1 WHERE COALESCE((SELECT revision FROM site_language_settings WHERE id = 1), 0) = ?4
        AND ${liveAccount('?5', "actor.role = 'owner'", '?6')}
      ON CONFLICT(id) DO UPDATE SET enabled_locales = excluded.enabled_locales, default_locale = excluded.default_locale,
        content_locale = excluded.content_locale, revision = excluded.revision`)
      .bind(JSON.stringify(languages.enabled), languages.defaultLocale, languages.contentLocale, revision, actorId, await digest(session)),
    db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
      SELECT ?, 'site.languages_updated', 'site_language_settings', ?, ? WHERE changes() = 1`)
      .bind(actorId, JSON.stringify(languages), Date.now()),
  ])
  return updated!.meta.changes === 1
}
