import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { defaultSiteLanguages, isLocale, supportedLocales, type SiteLanguages } from '@testready/shared'
import { en } from './en'
import { loadMessages, localeDirection, type Locale, type MessageKey, type Messages } from './messages'

export type { Locale }

const LOCALE_KEY = 'testready-locale'

function storedLocale() {
  const saved = localStorage.getItem(LOCALE_KEY)
  return saved && isLocale(saved) ? saved : null
}

/** Language and script of a BCP 47 tag, so `zh-SG` matches `zh` (both Simplified) and `en-GB` matches `en`. */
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
 * the site default. Until the setting arrives every supported locale is offered. The interface switches to a locale once
 * its bundle has loaded, so `locale` is always the language the text is shown in; `ready` settles when the start-up
 * locale's bundle has loaded, and the app mounts then. A bundle that cannot be fetched leaves the interface in its
 * current language (English, which ships with the app, at start-up) and names the locale in `unavailableLocale` until
 * `retry` loads it.
 */
export const useI18nStore = defineStore('i18n', () => {
  const site = shallowRef<SiteLanguages>(defaultSiteLanguages)
  const chosen = ref(storedLocale())
  const availableLocales = computed(() => supportedLocales.filter(option => site.value.enabled.includes(option.code)))
  /** The locale the visitor's choice, browser and the site setting call for; shown once its bundle loads. */
  const wanted = computed<Locale>(() => {
    const offered = site.value.enabled
    if (chosen.value) return offered.includes(chosen.value) ? chosen.value : site.value.defaultLocale
    return browserLocale(offered) ?? site.value.defaultLocale
  })
  /** The language of exams, lectures and study materials: one per site, set on the Languages page. */
  const contentLocale = computed(() => site.value.contentLocale)
  /** `lang` and `dir` for an element that shows site content, so it reads correctly whatever the interface language. */
  const content = computed(() => ({ lang: contentLocale.value, dir: localeDirection(contentLocale.value) }))

  const shown = shallowRef<{ locale: Locale; messages: Messages }>()
  const locale = computed(() => shown.value!.locale)
  /** The wanted locale whose bundle could not be fetched; the interface stays in `locale` until `retry` loads it. */
  const unavailableLocale = ref<Locale | null>(null)

  function apply(next: Locale, messages: Messages) {
    shown.value = { locale: next, messages }
    document.documentElement.dir = localeDirection(next)
    document.documentElement.lang = next
    document.title = `${t('appName')} · ${t('appSubtitle')}`
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('appDescription'))
  }

  /** Shows `next` once its bundle loads, unless another locale was asked for meanwhile. */
  async function show(next: Locale) {
    const messages = await loadMessages(next).catch(() => null)
    if (wanted.value !== next) return
    unavailableLocale.value = messages ? null : next
    if (messages) apply(next, messages)
    else if (!shown.value) apply('en', en)
  }

  const ready = show(wanted.value)
  watch(wanted, show)

  /** Tries the wanted locale's bundle again after it failed to load. */
  function retry() {
    return show(wanted.value)
  }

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
    const { messages } = shown.value!
    return messages[key].replace(/\{(\w+)\}/g, (token, name: string) => {
      if (params && Object.hasOwn(params, name)) return String(params[name])
      return name === 'appName' ? messages.appName : token
    })
  }

  function formatNumber(value: number, options?: Intl.NumberFormatOptions) {
    return new Intl.NumberFormat(locale.value, options).format(value)
  }

  /** A date in the interface language; options with a `timeStyle` add the time. */
  function formatDate(value: number, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
    return new Intl.DateTimeFormat(locale.value, options).format(value)
  }

  /** A moment in the interface language: its date and time of day, as records and reports show it. */
  function formatDateTime(value: number) {
    return formatDate(value, { dateStyle: 'medium', timeStyle: 'short' })
  }

  /** Items joined as a list in the interface language: “a, b and c” for a `conjunction`, “a, b or c” for a `disjunction`. */
  function formatList(values: readonly string[], type: Intl.ListFormatType) {
    return new Intl.ListFormat(locale.value, { type }).format(values)
  }

  /** A language's name in the interface language, such as “Japanisch” for `ja` in German. */
  function languageName(code: Locale) {
    return new Intl.DisplayNames(locale.value, { type: 'language' }).of(code) ?? code
  }

  function formatFileSize(bytes: number) {
    const kilobyte = 1024
    const megabyte = kilobyte ** 2
    const large = bytes >= megabyte
    return formatNumber(bytes / (large ? megabyte : kilobyte), {
      style: 'unit', unit: large ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1,
    })
  }

  return { ready, locale, unavailableLocale, retry, contentLocale, content, availableLocales, setLocale, applySiteLanguages, t, formatNumber, formatDate, formatDateTime, formatFileSize, formatList, languageName }
})
