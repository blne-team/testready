import type { Ref } from 'vue'
import { toast } from 'vue-sonner'
import { boardLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

/**
 * The board's one way to select: the learner's items and a lesson's objects alike, up to `boardLimits.selected` (what a
 * question to the tutor carries), telling the learner when some did not fit. `beforeChange` runs first, such as finishing
 * the words being edited.
 */
export function useBoardSelection(selected: Ref<string[]>, beforeChange: () => void) {
  const i18n = useI18nStore()

  /** Selects the given ids in order, up to the limit. */
  function select(ids: string[]) {
    beforeChange()
    if (ids.length > boardLimits.selected) toast(i18n.t('boardSelectionLimit', boardLimits.selected))
    selected.value = ids.slice(0, boardLimits.selected)
  }

  /**
   * Selects one item or object, or with `multiple` adds it to or takes it out of the selection. Selecting the one selected
   * item again clears the selection, as its toggle does.
   */
  function selectItem(id: string, multiple: boolean) {
    const chosen = selected.value.includes(id)
    if (multiple) select(chosen ? selected.value.filter(entry => entry !== id) : [...selected.value, id])
    else select(chosen && selected.value.length === 1 ? [] : [id])
  }

  const selectBox = (ids: string[], multiple: boolean) => select(multiple ? [...new Set([...selected.value, ...ids])] : ids)
  const clearSelection = () => select([])

  return { select, selectItem, selectBox, clearSelection }
}
