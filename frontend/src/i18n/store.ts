import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { createI18n, type NamedValue } from 'vue-i18n'
import { useStorage } from '@vueuse/core'
import { gibibyte, isLocale, kibibyte, mebibyte, sourceLocale, supportedLocales, type OrganizationLanguages } from '@testready/shared'
import { en } from './en'
import { loadMessages, localeDirection, pluralRules, type CountKey, type Locale, type Messages, type TextKey } from './messages'

export type { Locale }

/** The interface language the visitor chose on this device, saved in local storage like the theme (`ui/theme.ts`). */
const chosenLocale = () => useStorage<Locale | null>('testready-locale', null, localStorage, {
  serializer: { read: saved => isLocale(saved) ? saved : null, write: locale => locale ?? '' },
})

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

/** Named date formats: `date` for a day, `dateTime` for a moment as records and reports show it. */
const dateFormats = { date: { dateStyle: 'medium' }, dateTime: { dateStyle: 'medium', timeStyle: 'short' } } as const

/**
 * vue-i18n translates and formats in the interface language. Messages use its syntax: `{name}` for a named value,
 * `@:{'appName'}` for another message, ` | ` between the plural branches of a count message, and `{'@'}` for a literal
 * special character. English ships with the app and is the message schema every other bundle matches.
 */
const { global } = createI18n<[Messages], { messages: 'en'; datetimeFormats: Locale; numberFormats: Locale }, false>({
  legacy: false,
  locale: sourceLocale,
  // Messages are text: templates interpolate them, never render them as HTML, so markup-like text such as `<tenant-id>` is fine.
  warnHtmlMessage: false,
  fallbackLocale: false,
  messages: { en },
  pluralRules,
  datetimeFormats: Object.fromEntries(supportedLocales.map(({ code }) => [code, dateFormats])) as Record<Locale, typeof dateFormats>,
})

/**
 * A message with its named values, kept to be shown later, such as a request's outcome that names a limit and its use; a
 * count message with its count.
 */
export type NamedMessage = { key: TextKey; named: NamedValue } | { key: CountKey; named?: NamedValue; count: number }

/**
 * A message in the interface language, with its named values. A count message takes its count, which selects the plural
 * form and fills `{n}` unless the named values give `n` (a formatted number, say). A `NamedMessage` carries its own.
 */
export interface Translate {
  (key: TextKey, named?: NamedValue): string
  (key: CountKey, count: number): string
  (key: CountKey, named: NamedValue, count: number): string
  (message: TextKey | NamedMessage, named?: NamedValue): string
}

/** The languages outside any organization: every one the app has. */
const everyLanguage: OrganizationLanguages = { enabled: supportedLocales.map(({ code }) => code), default: sourceLocale, content: sourceLocale }

/**
 * The interface language. The open organization's setting decides which locales are offered and the default; the
 * visitor's saved choice applies while it is offered, then the browser's languages, then the default. Outside an
 * organization every supported locale is offered. The interface switches to a locale once its bundle has loaded, so
 * `locale` is always the language the text is shown in; `ready` settles when the start-up locale's bundle has loaded, and
 * the app mounts then. A bundle that cannot be fetched leaves the interface in its current language and names the locale
 * in `unavailableLocale` until `retry` loads it.
 */
export const useI18nStore = defineStore('i18n', () => {
  const t = ((key: TextKey | CountKey | NamedMessage, ...rest: [NamedValue | number] | [NamedValue, number] | []) =>
    typeof key !== 'object' ? (global.t as (...args: unknown[]) => string)(key, ...rest)
      : 'count' in key ? global.t(key.key, { ...key.named, ...rest[0] as NamedValue | undefined }, key.count)
        : global.t(key.key, { ...key.named, ...rest[0] as NamedValue | undefined })) as Translate
  /** `n(value, options)` formats a number; `d(value, 'date' | 'dateTime')` formats a time in `dateFormats`. */
  const { n, d } = global
  const site = shallowRef(everyLanguage)
  const chosen = chosenLocale()
  const availableLocales = computed(() => supportedLocales.filter(option => site.value.enabled.includes(option.code)))
  /** The locale the visitor's choice, browser and the site setting call for; shown once its bundle loads. */
  const wanted = computed<Locale>(() => {
    const offered = site.value.enabled
    if (chosen.value) return offered.includes(chosen.value) ? chosen.value : site.value.default
    return browserLocale(offered) ?? site.value.default
  })
  /** The language of exams, lectures and study materials: one per site, set on the Languages page. */
  const contentLocale = computed(() => site.value.content)
  /** `lang` and `dir` for an element that shows site content, so it reads correctly whatever the interface language. */
  const content = computed(() => ({ lang: contentLocale.value, dir: localeDirection(contentLocale.value) }))

  const locale = computed(() => global.locale.value)
  /** The wanted locale whose bundle could not be fetched; the interface stays in `locale` until `retry` loads it. */
  const unavailableLocale = ref<Locale | null>(null)

  function apply(next: Locale, messages: Messages) {
    global.setLocaleMessage(next, messages)
    global.locale.value = next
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
  }

  /** Applies an organization's languages, or every one outside any. A saved choice it does not offer gives way to its default. */
  function applyLanguages(languages: OrganizationLanguages = everyLanguage) {
    site.value = languages
  }

  /** A file size in kilobytes, megabytes or gigabytes, each 1,024 of the one before. */
  function formatFileSize(bytes: number) {
    const [size, unit] = bytes >= gibibyte ? [gibibyte, 'gigabyte'] : bytes >= mebibyte ? [mebibyte, 'megabyte'] : [kibibyte, 'kilobyte']
    return n(bytes / size, { style: 'unit', unit, maximumFractionDigits: 1 })
  }

  /** A duration in whole minutes, abbreviated as the interface language writes it: “90 min”. */
  function formatMinutes(minutes: number) {
    return n(minutes, { style: 'unit', unit: 'minute', unitDisplay: 'short' })
  }

  /** Items joined as a list in the interface language: “a, b and c” for a `conjunction`, “a, b or c” for a `disjunction`. */
  function formatList(values: readonly string[], type: Intl.ListFormatType) {
    return new Intl.ListFormat(locale.value, { type }).format(values)
  }

  /** A language's name in the interface language, such as “Japanisch” for `ja` in German. */
  function languageName(code: Locale) {
    return new Intl.DisplayNames(locale.value, { type: 'language' }).of(code) ?? code
  }

  return { ready, locale, unavailableLocale, retry, contentLocale, content, availableLocales, setLocale, applyLanguages, t, n, d, formatFileSize, formatMinutes, formatList, languageName }
})
