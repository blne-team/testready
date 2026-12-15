import { z } from 'zod'
import { findLocale, isLocale, supportedLocales, type Locale, type SiteLanguages, type SiteLanguageSettings } from '@testready/shared'
import { read, readAlone } from './reads'
import { revisionField } from './request'
import { saveSiteSetting, type SettingEditor } from './site-settings'

type LanguagesRow = { enabled: string; defaultLocale: Locale; contentLocale: Locale; revision: number }

/** The site's languages: one seeded row (schema.sql, `defaultSiteLanguages` at revision 0) that only an owner changes. */
export const siteLanguagesRead = (db: D1Database) => read(db.prepare(`SELECT enabled_locales AS enabled, default_locale AS defaultLocale,
  content_locale AS contentLocale, revision FROM site_language_settings WHERE id = 1`),
([row]: LanguagesRow[]): SiteLanguageSettings => ({ ...row!, enabled: JSON.parse(row!.enabled) }))

export const readSiteLanguages = (db: D1Database) => readAlone(siteLanguagesRead(db))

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

/** Saves the setting if `revision` is current and the session belongs to an owner, audited (`saveSiteSetting`). */
export const updateSiteLanguages = (db: D1Database, editor: SettingEditor, languages: SiteLanguages, revision: number) =>
  saveSiteSetting(db, editor, {
    table: 'site_language_settings', revision, access: 'owner',
    values: { enabled_locales: JSON.stringify(languages.enabled), default_locale: languages.defaultLocale, content_locale: languages.contentLocale },
  }, { action: 'site.languages_updated', target: 'site_language_settings', detail: languages })
