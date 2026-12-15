import type { Item, ItemView } from './item.ts'

/** A question's image, stored privately, with the text description that screen readers and the tutor read instead. */
export interface QuestionImage {
  id: string
  description: string
}

/** A question of a practice set: an item, under an id that stays the same across the set's releases, with an optional image. */
export interface Question {
  id: string
  item: Item
  image?: QuestionImage
}

/** A question as a learner gets it: the item's view, without its key. */
export interface LearnerQuestion {
  id: string
  item: ItemView
  image?: QuestionImage
}
