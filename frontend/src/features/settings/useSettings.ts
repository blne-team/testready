import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { useQueryCache } from '@pinia/colada'
import { toast } from 'vue-sonner'
import type { OrganizationSettings, SettingsSection } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useOrganizationQuery, useSave } from '@/app/queries'
import { useDraft } from '@/app/useDraft'
import { useI18nStore } from '@/i18n/store'
import { settingsApi } from './api'

const key = ['settings']
export const useSettings = () => useOrganizationQuery(key, settingsApi.read)
/** The roles there are, and the groups the person sees, which other pages change. */
export const useRoles = () => useOrganizationQuery(['settings', 'roles'], settingsApi.roles)
export const useGroups = () => useOrganizationQuery(['settings', 'groups'], settingsApi.groups)

/**
 * One section as its editor works on it. When someone else changed it meanwhile, what they saved becomes what the draft is
 * compared with and saved over, the draft stays, and `overtaken` says so.
 */
export function useSection<S extends SettingsSection>(section: S, read: () => OrganizationSettings[S], onSaved?: (value: OrganizationSettings[S]) => void) {
  const [cache, organization, i18n] = [useQueryCache(), useOrganization(), useI18nStore()]
  const saved = ref(read()) as Ref<OrganizationSettings[S]>
  const { draft, dirty, reset, commit } = useDraft(saved)
  watch(read, value => { saved.value = value })
  const overtaken = ref(false)
  let here = true
  onScopeDispose(() => { here = false })

  const change = (settings: (now: OrganizationSettings | undefined) => OrganizationSettings) =>
    cache.setQueryData<OrganizationSettings>(organizationKey(organization.current?.organization.id, key), settings)
  const { busy, message, save, clear } = useSave((value: OrganizationSettings[S], signal) => settingsApi.save(section, value, saved.value, signal), {
    onSaved(settings) {
      change(() => settings)
      onSaved?.(settings[section])
      toast.success(i18n.t('managerSaved'))
      if (!here) return
      overtaken.value = false
      commit(settings[section])
    },
    onRefused(error) {
      const now = error.details.current as OrganizationSettings[S] | null | undefined
      if (error.status !== 409 || !now) return
      overtaken.value = true
      change(settings => ({ ...settings!, [section]: now }))
      clear()
    },
  })
  function discard() {
    reset()
    overtaken.value = false
    clear()
  }
  return { draft, dirty, busy, message, overtaken, save: () => save(draft.value), discard }
}
export type SectionDraft<S extends SettingsSection> = ReturnType<typeof useSection<S>>
