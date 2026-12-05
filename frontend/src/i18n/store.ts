import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch, watchEffect } from 'vue'
import { defaultSiteLanguages, isLocale, supportedLocales, type SiteLanguages } from '@testready/shared'
import { getMessage, loadMessages, localeDirection, type Locale, type MessageKey } from './messages'

export type { Locale }

const LOCALE_KEY = 'testready-locale'

function storedLocale() {
  const saved = localStorage.getItem(LOCALE_KEY)
  return saved && isLocale(saved) ? saved : null
}

/** Language and script of a BCP 47 tag, so `zh-HK` matches `zh-TW` (both Traditional) and `en-GB` matches `en`. */
function languageScript(tag: string) {
  try {
    const { language, script } = new Intl.Locale(tag).maximize()
    return `${language}-${script}`
  } catch {
    return null
  }
}

/** The first browser language the site offers, matched exactly or by language and script. */
function browserLocale(offered: readonly Locale[]) {
  for (const requested of navigator.languages) {
    const exact = offered.find(code => code.toLowerCase() === requested.toLowerCase())
    if (exact) return exact
    const key = languageScript(requested)
    const similar = key && offered.find(code => languageScript(code) === key)
    if (similar) return similar
  }
  return undefined
}

/**
 * The interface language. The site's language setting (delivered with the session response) decides which locales are
 * offered and the default; the visitor's saved choice applies while it is offered, then the browser's languages, then
 * the site default. Until the setting arrives every supported locale is offered. A locale's bundle loads when the locale is
 * first used; `ready` settles once the start-up locale's bundle has loaded, so the app can mount without an English flash.
 */
export const useI18nStore = defineStore('i18n', () => {
  const site = shallowRef<SiteLanguages>(defaultSiteLanguages)
  const chosen = ref(storedLocale())
  const availableLocales = computed(() => supportedLocales.filter(option => site.value.enabled.includes(option.code)))
  const locale = computed<Locale>(() => {
    const offered = site.value.enabled
    if (chosen.value) return offered.includes(chosen.value) ? chosen.value : site.value.defaultLocale
    return browserLocale(offered) ?? site.value.defaultLocale
  })
  const defaultLocale = computed(() => site.value.defaultLocale)
  /** The language of exams, lectures and study materials: one per site, set on the Languages page. */
  const contentLocale = computed(() => site.value.contentLocale)
  /** `lang` and `dir` for an element that shows site content, so it reads correctly whatever the interface language. */
  const content = computed(() => ({ lang: contentLocale.value, dir: localeDirection(contentLocale.value) }))

  const ready = loadMessages(locale.value)
  watch(locale, (newLocale) => {
    void loadMessages(newLocale)
    document.documentElement.dir = localeDirection(newLocale)
    document.documentElement.lang = newLocale
  }, { immediate: true })
  // Reruns when the locale's bundle arrives as well as when the locale changes.
  watchEffect(() => {
    document.title = `${t('appName')} · ${t('appSubtitle')}`
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('appDescription'))
  })

  /** Saves the visitor's choice on this device. Only offered locales can be chosen. */
  function setLocale(newLocale: Locale) {
    if (!site.value.enabled.includes(newLocale)) return
    chosen.value = newLocale
    localStorage.setItem(LOCALE_KEY, newLocale)
  }

  /** Applies the site's language setting; a saved interface choice that is no longer offered gives way to the site default. */
  function applySiteLanguages(languages: SiteLanguages) {
    site.value = languages
  }

  function t(key: MessageKey, params?: Record<string, string | number>): string {
    return getMessage(locale.value, key).replace(/\{(\w+)\}/g, (token, name: string) => {
      if (params && Object.hasOwn(params, name)) return String(params[name])
      return name === 'appName' ? getMessage(locale.value, 'appName') : token
    })
  }

  function formatNumber(value: number, options?: Intl.NumberFormatOptions) {
    return new Intl.NumberFormat(locale.value, options).format(value)
  }

  function formatFileSize(bytes: number) {
    const kilobyte = 1024
    const megabyte = kilobyte ** 2
    const large = bytes >= megabyte
    return formatNumber(bytes / (large ? megabyte : kilobyte), {
      style: 'unit', unit: large ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1,
    })
  }

  return { ready, locale, defaultLocale, contentLocale, content, availableLocales, setLocale, applySiteLanguages, t, formatNumber, formatFileSize, supportedLocales }
})
