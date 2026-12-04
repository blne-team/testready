import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { useI18nStore } from '@/i18n/store'

/** Asks before navigation discards an editor's unsaved draft. */
export function useDiscardGuard(dirty: () => boolean) {
  const i18n = useI18nStore()
  const mayDiscard = () => !dirty() || window.confirm(i18n.t('managerDiscardChanges'))
  onBeforeRouteLeave(mayDiscard)
  onBeforeRouteUpdate(mayDiscard)
}
