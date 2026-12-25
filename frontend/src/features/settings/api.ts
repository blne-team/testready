import type { ItemPage, MemberGroup, OrganizationSettings, Role, SettingsSection } from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest } from '@/app/organization'
import { readWhole } from '@/app/paging'

/** An organization's settings, saved a section at a time over what the page read, and what they choose from. */
export const settingsApi = {
  read: (signal: AbortSignal) => orgRequest<OrganizationSettings>('/settings', signal),
  /** Answers every section as it is now. A section that changed since is answered as `current` with the refusal. */
  save: <S extends SettingsSection>(section: S, value: OrganizationSettings[S], expected: OrganizationSettings[S], signal: AbortSignal) =>
    orgRequest<OrganizationSettings>(`/settings/${section}`, signal, 'PUT', { value, expected }),
  groups: async (signal: AbortSignal) => (await readWhole((cursor, abort) => orgRequest<ItemPage<MemberGroup>>(withQuery('/groups', { cursor }), abort), page => ({ rows: page.items }), signal)).rows,
  roles: async (signal: AbortSignal) => (await orgRequest<ItemPage<Role>>('/roles', signal)).items,
}
