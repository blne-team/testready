import type { Locale } from '@testready/shared'

export type PolicyKind = 'privacy' | 'terms'

type PolicyLoader = () => Promise<{ default: string }>

/** Every locale's privacy policy and terms, each fetched when first opened. The record type requires both for every locale. */
export const policies: Record<Locale, Record<PolicyKind, PolicyLoader>> = {
  zh: { privacy: () => import('./zh/privacy.md?raw'), terms: () => import('./zh/terms.md?raw') },
  en: { privacy: () => import('./en/privacy.md?raw'), terms: () => import('./en/terms.md?raw') },
  ja: { privacy: () => import('./ja/privacy.md?raw'), terms: () => import('./ja/terms.md?raw') },
  ko: { privacy: () => import('./ko/privacy.md?raw'), terms: () => import('./ko/terms.md?raw') },
  es: { privacy: () => import('./es/privacy.md?raw'), terms: () => import('./es/terms.md?raw') },
  fr: { privacy: () => import('./fr/privacy.md?raw'), terms: () => import('./fr/terms.md?raw') },
  de: { privacy: () => import('./de/privacy.md?raw'), terms: () => import('./de/terms.md?raw') },
  ru: { privacy: () => import('./ru/privacy.md?raw'), terms: () => import('./ru/terms.md?raw') },
  ar: { privacy: () => import('./ar/privacy.md?raw'), terms: () => import('./ar/terms.md?raw') },
}
