export const supportedLocales = [
  { code: 'zh', name: 'Simplified Chinese', nativeName: '简体中文', dir: 'ltr' },
  { code: 'zh-TW', name: 'Traditional Chinese', nativeName: '繁體中文', dir: 'ltr' },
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

/** The locale every interface message falls back to. The site always offers it because it is the only complete bundle. */
export const fallbackLocale: Locale = 'en'

/** Interface languages the site offers: an owner chooses them in the manager workspace; content locales are separate. */
export interface SiteLanguages {
  /** Offered locales in `supportedLocales` order; always includes `fallbackLocale`. */
  enabled: Locale[]
  /** The locale for visitors without an offered preference; one of `enabled`. */
  defaultLocale: Locale
}

export interface SiteLanguageSettings extends SiteLanguages {
  /** 0 until an owner first saves the setting. */
  revision: number
}

/** Until an owner saves the setting, every supported locale is offered and the fallback locale is the default. */
export const defaultSiteLanguages: SiteLanguages = {
  enabled: supportedLocales.map(locale => locale.code),
  defaultLocale: fallbackLocale,
}

/** Text direction for a supported locale; unknown codes read left to right. */
export function localeDirection(code: string): 'ltr' | 'rtl' {
  return findLocale(code)?.dir ?? 'ltr'
}
