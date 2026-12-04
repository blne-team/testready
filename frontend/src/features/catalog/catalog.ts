import { constructionElectrician } from '@testready/shared/catalog'
import type { Locale } from '@/i18n/messages'
import { product } from '@/app/product'

interface ExamTranslation {
  name: string
  credential: string
  category: string
  description: string
}

export interface CatalogExam {
  slug: string
  version: number
  translations: Partial<Record<Locale, ExamTranslation>> & { en: ExamTranslation }
}

export const exams: CatalogExam[] = [constructionElectrician]

export function localizeExam(exam: CatalogExam, requestedLocale: Locale) {
  const locale = exam.translations[requestedLocale]
    ? requestedLocale
    : exam.translations[product.defaultLocale] ? product.defaultLocale : 'en'

  return {
    ...(exam.translations[locale] ?? exam.translations.en),
    slug: exam.slug,
    version: exam.version,
    locale,
  }
}
