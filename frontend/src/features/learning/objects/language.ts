import { localeDirection } from '@testready/shared'

/**
 * The `lang` and `dir` of words in a language, such as a lesson's: a right-to-left lesson runs right to left inside the
 * board, whose world is laid out left to right.
 */
export const textLanguage = (lang?: string) => lang ? { lang, dir: localeDirection(lang) } : {}
