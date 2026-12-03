import { ar, de, en, es, fr, ja, ko, ru, zh, zhTW, type Locale, type LocaleMessages } from './locales'
import { resolveCopy, type MessageKey } from '../config/copy'
import { product } from '../config/product'

const builtInMessages: Record<Locale, LocaleMessages> = {
  ar, de, en, es, fr, ja, ko, ru, zh, 'zh-TW': zhTW,
}

export function isLocale(value: string): value is Locale {
  return Object.hasOwn(builtInMessages, value)
}

export function getMessage(locale: Locale, key: MessageKey): string {
  const builtInKey = key as keyof LocaleMessages
  return resolveCopy(locale, key)
    ?? builtInMessages[locale][builtInKey]
    ?? resolveCopy(product.defaultLocale, key)
    ?? builtInMessages[product.defaultLocale][builtInKey]
    ?? resolveCopy('en', key)
    ?? en[builtInKey]
    ?? key
}
