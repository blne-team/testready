import type { Locale } from '@testready/shared/locales'
import { product } from '../app/product'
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
export { supportedLocales as SUPPORTED_LOCALES } from '@testready/shared/locales'
export type { MessageKey }

const messages: Record<Locale, Partial<Messages>> = {
  ar, de, en, es, fr, ja, ko, ru, zh, 'zh-TW': zhTW,
}

export function isLocale(value: string): value is Locale {
  return Object.hasOwn(messages, value)
}

/** Missing translations fall back to the product's default locale, then English. */
export function getMessage(locale: Locale, key: MessageKey): string {
  return messages[locale][key] ?? messages[product.defaultLocale][key] ?? en[key]
}

export function localeDirection(locale: Locale) {
  return locale === 'ar' ? 'rtl' : 'ltr'
}
