import type { OrganizationSettings, SettingsSection } from '@testready/shared'
import { useKept, useRead } from '@/app/requests/data'
import { allRoles } from '@/app/access/groups'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { settingsApi } from './api'

export const useSettings = () => useRead(settingsApi.read)
/** The roles there are, which another page changes. */
export const useRoles = () => useRead(allRoles)

/** One section as its editor works on it, saved over what the page read. */
export function useSection<S extends SettingsSection>(section: S, read: () => OrganizationSettings[S], onSaved?: (value: OrganizationSettings[S]) => void) {
  const kept = useKept()
  return useEditedPart(read, {
    save: (value, saved, signal) => settingsApi.save(section, value, saved, signal),
    part: settings => settings[section],
    current(refusal) {
      const now = refusal.details.current as OrganizationSettings[S] | null | undefined
      if (now) kept.amend(settingsApi.read(), settings => ({ ...settings, [section]: now }))
      return now
    },
    onSaved(value, settings) {
      kept.put(settingsApi.read(), settings)
      onSaved?.(value)
    },
  })
}
