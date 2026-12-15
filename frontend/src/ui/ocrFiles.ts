import type { Locale } from '@testready/shared'

/**
 * The files text recognition (`ocr.ts`) runs on, which the site serves itself from `ocrFolder`: the build copies them there
 * from their packages (`vite.config.ts`), so nothing is fetched from another origin.
 */

/** The folder of the site that serves text recognition's files. */
export const ocrFolder = 'ocr'

/** The Tesseract model of each content language: its `@tesseract.js-data` package, whose trained data the site serves. */
export const ocrLanguages: Record<Locale, string> = {
  zh: 'chi_sim', en: 'eng', ja: 'jpn', ko: 'kor', es: 'spa', fr: 'fra', de: 'deu', ru: 'rus', ar: 'ara',
}

/** Where tesseract.js finds its worker, cores and trained data, given `base`, the absolute URL of `ocrFolder/`. */
export const ocrPaths = (base: string) => ({ workerPath: `${base}worker.min.js`, corePath: base, langPath: base })
