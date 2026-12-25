import { useI18nStore } from '@/i18n/store'

/**
 * `lang` and `dir` for a material's text, its excerpts included: a collection's material is in the site's content
 * language; a learner's own is in whatever language they added it in, which nothing names, so it takes no `lang` and its
 * direction comes from its text.
 */
export function materialLanguage(own: boolean | undefined): { lang?: string; dir: 'auto' | 'ltr' | 'rtl' } {
  return own ? { dir: 'auto' } : useI18nStore().content
}
