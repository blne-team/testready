import type { PluralizationRule } from 'vue-i18n'
import { supportedLocales, type Locale } from '@testready/shared'
import { en, type CountKey, type Messages, type TextKey } from './en'

export type { Locale } from '@testready/shared'
export { localeDirection } from '@testready/shared'
export type { CountKey, Messages, TextKey }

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

/** The CLDR plural categories, in the order a count message lists its branches. */
const pluralCategoryOrder: readonly Intl.LDMLPluralRule[] = ['zero', 'one', 'two', 'few', 'many', 'other']

/**
 * Each locale's plural rule for vue-i18n: the branch of a count message that a count selects, by the CLDR rules
 * `Intl.PluralRules` carries. A count message has one branch per plural category of its locale, separated by ` | ` in
 * `pluralCategoryOrder`: English lists `one | other`, Russian `one | few | many | other`, Arabic all six categories and
 * Chinese a single branch.
 */
export const pluralRules = Object.fromEntries(supportedLocales.map(({ code }) => {
  const rules = new Intl.PluralRules(code)
  const { pluralCategories } = rules.resolvedOptions()
  const categories = pluralCategoryOrder.filter(category => pluralCategories.includes(category))
  const rule: PluralizationRule = count => categories.indexOf(rules.select(count))
  return [code, rule]
})) as Record<Locale, PluralizationRule>
