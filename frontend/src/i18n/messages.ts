import { shallowReactive } from 'vue'
import { supportedLocales, type Locale } from '@testready/shared/locales'
import { en, type MessageKey, type Messages } from './en'

export type { Locale } from '@testready/shared/locales'
export { localeDirection } from '@testready/shared/locales'
export type { MessageKey }

/** English ships with the app; every other bundle is a separate chunk, fetched when its locale is first used. */
const loaders: Record<Locale, () => Promise<Partial<Messages>>> = {
  en: async () => en,
  ar: async () => (await import('./ar')).ar,
  de: async () => (await import('./de')).de,
  es: async () => (await import('./es')).es,
  fr: async () => (await import('./fr')).fr,
  ja: async () => (await import('./ja')).ja,
  ko: async () => (await import('./ko')).ko,
  ru: async () => (await import('./ru')).ru,
  zh: async () => (await import('./zh')).zh,
  'zh-TW': async () => (await import('./zh-TW')).zhTW,
}
/** The bundles loaded so far; reactive so text re-renders when a bundle arrives. */
const loaded = shallowReactive<Partial<Record<Locale, Partial<Messages>>>>({ en })
const messageKeys = Object.keys(en) as MessageKey[]

/**
 * Loads a locale's bundle once. Until it arrives, or if it cannot be fetched, the locale's text shows in English and a
 * later call tries again.
 */
export async function loadMessages(locale: Locale): Promise<void> {
  if (loaded[locale]) return
  try {
    loaded[locale] = await loaders[locale]()
  } catch {
    // English stays in place.
  }
}

/** Missing translations, and those of a bundle still loading, fall back to English (`fallbackLocale`), the only complete bundle. */
export function getMessage(locale: Locale, key: MessageKey): string {
  return loaded[locale]?.[key] ?? en[key]
}

/** How much of the interface each locale's bundle translates; the rest shows in the fallback locale. Loads every bundle. */
export function translationCoverage() {
  return Promise.all(supportedLocales.map(async locale => {
    const bundle = await loaders[locale.code]()
    const translated = messageKeys.filter(key => Object.hasOwn(bundle, key)).length
    return { ...locale, translated, total: messageKeys.length, percent: Math.floor((translated / messageKeys.length) * 100) }
  }))
}
