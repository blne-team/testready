import { constructionElectrician } from '@testready/shared/catalog'

export interface CatalogExam {
  slug: string
  version: number
  name: string
  credential: string
  category: string
  description: string
}

/** Exams shown on the Exams page, written in the site's content language. */
export const exams: CatalogExam[] = [constructionElectrician]
