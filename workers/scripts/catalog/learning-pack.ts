import type { ExamInput, ItemInput, MaterialContent } from '@testready/shared'

/**
 * A course pack: one collection's content, which `catalog-sql.mjs --course <dir>` loads into a fresh schema for local
 * development. Packs live outside the repository; a deployment starts empty and gets its content through the app.
 *
 * `<dir>/index.ts` exports `coursePack`, the collection's catalog: its practice sets, each published as version 1, its
 * materials, each published at revision 0 without an original file, and its exams. `<dir>/learning.json` holds
 * the collection's learning as `export-learning.mjs` wrote it from a site's database.
 */
export interface CoursePack {
  collection: { id: string; title: string }
  /** Practice sets, each question an item as a practice set file writes it. */
  practiceSets: { slug: string; title: string; questions: { id: string; item: ItemInput }[] }[]
  materials: ({ id: string } & Omit<MaterialContent, 'file'>)[]
  exams: ({ id: string } & ExamInput)[]
}

/** The version a pack's practice sets and the revision its materials are published at. */
export const packReleases = { setVersion: 1, materialRevision: 0 } as const

/**
 * The pack's learning: under each `key`, the rows of `table` as the site stored them, without write tokens, in the order
 * they load. Only the `json` columns hold JSON; every other column is plain text or a number. A lecture's draft and
 * publication hold its lesson whole, as a lesson file does, which the site stores as its header and its page rows.
 */
export const learningPack = [
  { key: 'learnings', table: 'learnings', json: ['draft', 'publication'] },
  { key: 'guides', table: 'learning_guides', json: [] },
  { key: 'modules', table: 'learning_modules', json: ['draft', 'publication'] },
  { key: 'lectures', table: 'learning_lectures', json: ['draft', 'publication'] },
] as const satisfies readonly { key: string; table: string; json: readonly string[] }[]
