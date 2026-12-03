import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { localeDirection, SUPPORTED_LOCALES, type Locale } from '@/i18n/locales'
import { getMessage, isLocale } from '@/i18n/messages'
import { type MessageKey } from '@/config/copy'
import { product } from '@/config/product'

export type { Locale }

const LOCALE_KEY = 'exameow-locale'

function detectLocale(): Locale {
  const saved = localStorage.getItem(LOCALE_KEY)
  if (saved && isLocale(saved)) return saved

  for (const preferred of navigator.languages) {
    const language = preferred.toLowerCase()
    if (/^zh-(tw|hk|mo|hant)(-|$)/.test(language)) return 'zh-TW'
    const base = language.split('-')[0]!
    if (isLocale(base)) return base
  }

  return product.defaultLocale
}

export const useI18nStore = defineStore('i18n', () => {
  const locale = ref<Locale>(detectLocale())

  watch(locale, (newLocale) => {
    document.documentElement.dir = localeDirection(newLocale)
    document.documentElement.lang = newLocale
    document.title = `${t('appName')} · ${t('appSubtitle')}`
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('appDescription'))
  }, { immediate: true })

  function setLocale(newLocale: Locale) {
    if (isLocale(newLocale)) {
      locale.value = newLocale
      localStorage.setItem(LOCALE_KEY, newLocale)
    }
  }

  function toggle() {
    const index = SUPPORTED_LOCALES.findIndex(option => option.code === locale.value)
    setLocale(SUPPORTED_LOCALES[(index + 1) % SUPPORTED_LOCALES.length]!.code)
  }

  function t(key: MessageKey, params?: Record<string, string | number>): string {
    return getMessage(locale.value, key).replace(/\{(\w+)\}/g, (token, name: string) => {
      if (params && Object.hasOwn(params, name)) return String(params[name])
      return name === 'appName' ? getMessage(locale.value, 'appName') : token
    })
  }

  return { locale, setLocale, toggle, t, supportedLocales: SUPPORTED_LOCALES }
})
