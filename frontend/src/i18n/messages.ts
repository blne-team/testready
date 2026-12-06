import type { Locale } from '@testready/shared'
import { en, type MessageKey, type Messages } from './en'

export type { Locale } from '@testready/shared'
export { localeDirection } from '@testready/shared'
export type { MessageKey, Messages }

/**
 * English ships with the app; every other bundle is a separate chunk, fetched when its locale is first used. Each bundle
 * translates every message, which the `Messages` type of its export enforces.
 */
const loaders: Record<Locale, () => Promise<Messages>> = {
  en: async () => en,
  ar: async () => (await import('./ar')).ar,
  de: async () => (await import('./de')).de,
  es: async () => (await import('./es')).es,
  fr: async () => (await import('./fr')).fr,
  ja: async () => (await import('./ja')).ja,
  ko: async () => (await import('./ko')).ko,
  ru: async () => (await import('./ru')).ru,
  zh: async () => (await import('./zh')).zh,
}
const bundles = new Map<Locale, Promise<Messages>>()

/** A locale's bundle, fetched once; a fetch that fails is forgotten so the next call tries again. */
export function loadMessages(locale: Locale): Promise<Messages> {
  let bundle = bundles.get(locale)
  if (!bundle) {
    bundle = loaders[locale]()
    bundles.set(locale, bundle)
    bundle.catch(() => bundles.delete(locale))
  }
  return bundle
}
