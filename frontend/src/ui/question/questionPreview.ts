import { itemView, type Question } from '@testready/shared'
import type { QuestionVerdict } from './QuestionCard.vue'

/** A question as its authors review it in a QuestionCard: as learners see it, with its key and no grade. */
export function previewProps({ id, item, image }: Question) {
  return { question: { id, item: itemView(item), ...image && { image } }, response: null, verdict: { correct: null, key: item } satisfies QuestionVerdict }
}
