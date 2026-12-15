import type { Item, ItemFormat, ItemView } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** How each form of question is named where Generate and the practice-set editor offer it. */
export const formatLabels = {
  single_choice: 'typeSingle',
  multi_choice: 'typeMulti',
  true_false: 'typeTrueFalse',
  fill_blank: 'typeFillBlank',
  short_answer: 'typeShortAnswer',
} as const satisfies Record<ItemFormat, TextKey>

/** What an item asks of the learner, as its badge names it. */
export function interactionLabel({ interaction }: Pick<Item | ItemView, 'interaction'>): TextKey {
  switch (interaction.kind) {
    case 'choice': return interaction.multiple ? 'typeMulti' : 'typeSingle'
    case 'textEntry': return 'typeFillBlank'
    case 'extendedText': return 'typeShortAnswer'
  }
}
