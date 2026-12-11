/**
 * The kinds of a collection's content its free preview can offer: practice sets (by slug, so a preview spans their
 * releases), exams, study materials, and the modules of its staff learnings.
 */
export const previewItemKinds = ['practice_set', 'exam', 'material', 'module'] as const
export type PreviewItemKind = typeof previewItemKinds[number]

/** One item of a collection's preview: a practice set's slug, or an exam's, a material's or a staff learning module's id. */
export interface PreviewItem {
  kind: PreviewItemKind
  id: string
}

/**
 * A collection's free preview: the learner groups whose members read its preview items while the collection is published
 * and live, apart from its audience. `groupIds` is null when the reader cannot see every one of the groups.
 */
export interface CollectionPreview {
  groupIds: string[] | null
  items: PreviewItem[]
}

/** The most groups and items one collection's preview holds. */
export const collectionPreviewLimits = { groups: 50, items: 500 } as const

/** Content of a collection staff can offer in its preview, by its staff title and whether learners can read it yet. */
export interface PreviewChoice {
  id: string
  title: string
  published: boolean
}

/** What a collection's preview can offer: its practice sets (by slug), exams, materials, and its staff learnings' modules. */
export interface CollectionPreviewChoices {
  practiceSets: PreviewChoice[]
  exams: PreviewChoice[]
  materials: PreviewChoice[]
  learnings: (PreviewChoice & { modules: PreviewChoice[] })[]
}
