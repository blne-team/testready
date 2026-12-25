import type { OrganizationSettings, SettingsSection } from '@testready/shared'
import { about } from '@/app/requests/data'

const settings = about('settings')
/** An organization's settings, saved a section at a time over what the page read. */
export const settingsApi = {
  read: () => settings.one<OrganizationSettings>('/settings'),
  /** Answers every section as it is now. A section that changed since is answered as `current` with the refusal. */
  save: <S extends SettingsSection>(section: S, value: OrganizationSettings[S], expected: OrganizationSettings[S], signal: AbortSignal) =>
    settings.send<OrganizationSettings>(`/settings/${section}`, signal, 'PUT', { value, expected }),
}
