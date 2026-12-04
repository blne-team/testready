import { QuestionType } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'

export const questionTypeLabels = {
  [QuestionType.SingleChoice]: 'typeSingle',
  [QuestionType.MultiChoice]: 'typeMulti',
  [QuestionType.TrueFalse]: 'typeTrueFalse',
  [QuestionType.FillBlank]: 'typeFillBlank',
  [QuestionType.ShortAnswer]: 'typeShortAnswer',
} as const satisfies Record<QuestionType, MessageKey>
