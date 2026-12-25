import { useQueryCache } from '@pinia/colada'
import type { OrganizationSettings, SettingsSection } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useOrganizationQuery } from '@/app/queries'
import { useEditedPart } from '@/app/useEditedPart'
import { settingsApi } from './api'

const key = ['settings']
export const useSettings = () => useOrganizationQuery(key, settingsApi.read)
/** The roles there are, which another page changes. */
export const useRoles = () => useOrganizationQuery(['settings', 'roles'], settingsApi.roles)

/** One section as its editor works on it, saved over what the page read. */
export function useSection<S extends SettingsSection>(section: S, read: () => OrganizationSettings[S], onSaved?: (value: OrganizationSettings[S]) => void) {
  const [cache, organization] = [useQueryCache(), useOrganization()]
  const change = (settings: (now: OrganizationSettings | undefined) => OrganizationSettings) =>
    cache.setQueryData<OrganizationSettings>(organizationKey(organization.current?.organization.id, key), settings)
  return useEditedPart(read, {
    save: (value, saved, signal) => settingsApi.save(section, value, saved, signal),
    part: settings => settings[section],
    current(refusal) {
      const now = refusal.details.current as OrganizationSettings[S] | null | undefined
      if (now) change(settings => ({ ...settings!, [section]: now }))
      return now
    },
    onSaved(value, settings) {
      change(() => settings)
      onSaved?.(value)
    },
  })
}
