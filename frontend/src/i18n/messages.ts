import type { Locale } from '@testready/shared/locales'
import { ar } from './ar'
import { de } from './de'
import { en, type MessageKey, type Messages } from './en'
import { es } from './es'
import { fr } from './fr'
import { ja } from './ja'
import { ko } from './ko'
import { ru } from './ru'
import { zh } from './zh'
import { zhTW } from './zh-TW'

export type { Locale } from '@testready/shared/locales'
export { localeDirection } from '@testready/shared/locales'
export type { MessageKey }

const messages: Record<Locale, Partial<Messages>> = {
  ar, de, en, es, fr, ja, ko, ru, zh, 'zh-TW': zhTW,
}
const messageKeys = Object.keys(en) as MessageKey[]

/** Missing translations fall back to English (`fallbackLocale`), the only complete bundle. */
export function getMessage(locale: Locale, key: MessageKey): string {
  return messages[locale][key] ?? en[key]
}

/** How much of the interface a locale's bundle translates; the rest shows in the fallback locale. */
export function translationCoverage(locale: Locale) {
  const bundle = messages[locale]
  return { translated: messageKeys.filter(key => Object.hasOwn(bundle, key)).length, total: messageKeys.length }
}
