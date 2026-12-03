import { QuestionType } from '@exameow/shared'
import type { MessageKey } from './copy'

export const questionTypeLabels = {
  [QuestionType.SingleChoice]: 'typeSingle',
  [QuestionType.MultiChoice]: 'typeMulti',
  [QuestionType.TrueFalse]: 'typeTrueFalse',
  [QuestionType.FillBlank]: 'typeFillBlank',
  [QuestionType.ShortAnswer]: 'typeShortAnswer',
} as const satisfies Record<QuestionType, MessageKey>
