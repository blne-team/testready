import { findLocale, type Locale } from '@testready/shared'

/** The language of an organization's study content, for the prompts and text processing that depend on it. */
export async function contentLanguage({ db, organization }: { db: D1Database; organization: string }) {
  return findLocale((await db.prepare('SELECT content_locale FROM organization_settings WHERE organization_id = ?').bind(organization).first<Locale>('content_locale'))!)!
}
