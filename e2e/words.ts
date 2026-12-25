import { createI18n } from 'vue-i18n'
import { isLocale, type Locale } from '@testready/shared'
import { loadMessages, pluralRules, type CountKey, type TextKey } from '../frontend/src/i18n/messages.ts'

/** The interface's own words in a learner's language, so that a journey finds each control by the name they see. */
export interface Words {
  locale: Locale
  (key: TextKey, named?: Record<string, unknown>): string
  (key: CountKey, count: number): string
  (key: CountKey, named: Record<string, unknown>, count: number): string
}

export async function wordsOf(tag: string): Promise<Words> {
  const language = tag.split('-')[0]!
  const locale: Locale = isLocale(language) ? language : 'en'
  const { global } = createI18n({ legacy: false, locale, fallbackLocale: false, messages: { [locale]: await loadMessages(locale) }, pluralRules })
  return Object.assign((key: string, ...rest: unknown[]) => (global.t as (...args: unknown[]) => string)(key, ...rest), { locale }) as Words
}
