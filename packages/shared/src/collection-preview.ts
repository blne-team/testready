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
 * and live, apart from its audience. `groupIds` is null when the reader cannot see every one of the groups. The rest of
 * the collection's published content is its paid content: preview members see it listed but cannot open it, and read
 * `paidNote` on how to get access (`PaidContent`).
 */
export interface CollectionPreview {
  groupIds: string[] | null
  items: PreviewItem[]
  paidNote: string
}

/** The most groups and items one collection's preview holds, and the longest note on its paid content. */
export const collectionPreviewLimits = { groups: 50, items: 500, paidNoteChars: 1000 } as const

/**
 * Content a learner sees through a collection's free preview but cannot open, since only the collection's audience opens
 * it: lists show it as paid, and opening it shows the note the collection's staff wrote on how to get access.
 */
export interface PaidContent {
  note: string
}

/** Content of a collection staff can offer in its preview, by its staff title and whether learners can read it yet. */
export interface PreviewChoice {
  id: string
  title: string
  published: boolean
}

export interface SelectedPreviewChoice extends PreviewChoice {
  kind: PreviewItemKind
}

export interface PreviewChoicePage {
  choices: PreviewChoice[]
  nextCursor: string | null
}
