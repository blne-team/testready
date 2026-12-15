import { itemText, type LearnerQuestion } from '@testready/shared'

/**
 * What Read aloud says for a question before it is answered: its prompt, the image description and each option with its
 * letter. It never includes the answer or the explanation, which the learner's view of the question does not hold.
 */
export function questionSpeech(question: LearnerQuestion) {
  return [itemText(question.item), question.image?.description ?? ''].filter(Boolean).join('\n\n')
}
