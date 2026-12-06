import { optionLetters, QuestionType, type Question } from '@testready/shared'

/**
 * What Read aloud says for a question before it is answered: the stem, the image description and each option with its
 * letter. It never includes the answer or the analysis.
 */
export function questionSpeech(question: Pick<Question, 'type' | 'stem' | 'options' | 'image'>, trueFalse: { A: string; B: string }) {
  const options = question.type === QuestionType.TrueFalse ? [trueFalse.A, trueFalse.B] : question.options
  return [question.stem, question.image?.description ?? '', ...options.map((option, index) => `${optionLetters[index]}. ${option}`)]
    .filter(Boolean).join('\n')
}
