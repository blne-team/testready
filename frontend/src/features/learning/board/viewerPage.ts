import type { DocumentItem } from './board-map'

/** The page a document viewer on the board shows: the page the learner turned to, or the page it was placed at. */
export const pageAt = (pages: ReadonlyMap<string, number>, item: DocumentItem) => pages.get(item.id) ?? item.page
