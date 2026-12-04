import type { CatalogVersion } from '@testready/shared'

/** Identifies a published practice edition (set, version and language) for a select option. */
export const practiceEditionKey = (edition: CatalogVersion) => JSON.stringify([edition.slug, edition.version, edition.locale])

/** Whether a lesson's linked edition is no longer among the collection's current practice editions. */
export function practiceEditionStale(practice: CatalogVersion | null | undefined, editions: readonly CatalogVersion[]) {
  return !!practice && !editions.some(edition => practiceEditionKey(edition) === practiceEditionKey(practice))
}
