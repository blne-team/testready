import type { Item, ItemView } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** What an item asks of the learner, as its badge names it. */
export function interactionLabel({ interaction }: Pick<Item | ItemView, 'interaction'>): TextKey {
  switch (interaction.kind) {
    case 'choice': return interaction.multiple ? 'typeMulti' : 'typeSingle'
    case 'textEntry': return 'typeFillBlank'
    case 'extendedText': return 'typeShortAnswer'
  }
}
