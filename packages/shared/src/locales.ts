export const supportedLocales = [
  { code: 'zh', name: 'Simplified Chinese', nativeName: '简体中文', dir: 'ltr' },
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', dir: 'ltr' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', dir: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr' },
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', dir: 'ltr' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', dir: 'ltr' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl' },
] as const

export type Locale = typeof supportedLocales[number]['code']

export function findLocale(code: unknown) {
  return supportedLocales.find(locale => locale.code === code)
}

export function isLocale(code: unknown): code is Locale {
  return findLocale(code) !== undefined
}

/** The source locale: interface bundles and policies are translated from it, and the static page before the app starts uses it. */
export const sourceLocale: Locale = 'en'

/**
 * The site's languages, chosen by an owner on the Languages page. Interface languages are the translated chrome a visitor
 * can pick; the content language is the single language every exam, lecture and study material is written in.
 */
export interface SiteLanguages {
  /** Offered interface locales in `supportedLocales` order; at least one. */
  enabled: Locale[]
  /** The interface locale for visitors without an offered preference; one of `enabled`. */
  defaultLocale: Locale
  /** The language of the site's study content. It sets `lang` and direction on content, the language questions are
   * generated and graded in, and the common words search ignores. Independent of the offered interface languages. */
  contentLocale: Locale
}

export interface SiteLanguageSettings extends SiteLanguages {
  /** 0 until an owner first saves the setting. */
  revision: number
}

/**
 * Until an owner saves the setting, the site offers every supported interface language, each of which translates the whole
 * interface, with the source language as the default and content language.
 */
export const defaultSiteLanguages: SiteLanguages = {
  enabled: supportedLocales.map(({ code }) => code),
  defaultLocale: sourceLocale,
  contentLocale: sourceLocale,
}

/** Text direction for a supported locale; unknown codes read left to right. */
export function localeDirection(code: string): 'ltr' | 'rtl' {
  return findLocale(code)?.dir ?? 'ltr'
}
