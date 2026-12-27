import { z } from 'zod'
import { openings, peopleLimits, roleLimits, settingsInputs, settingsPermissions, type SettingsSection } from '@testready/shared'
import { idField as id, revisionField, trimmedField } from '../../platform/web/request'
import { tool, wrong, type AgentTool } from './tool'

/** The sections an agent may save: what agents may do is for people alone. */
const sections = (Object.keys(settingsInputs) as SettingsSection[]).filter(section => section !== 'agents') as [SettingsSection, ...SettingsSection[]]

/** Who may do what, and how the organization is set up. All of it is what others see or can reach. */
export const manageTools: AgentTool[] = [
  tool({
    name: 'set_access', needs: ['access.assign', 'content.audience.write'], changes: 'shared',
    description: 'Changes who can reach a place that is published (publish opens a course itself): a course, learning, module, lecture, practice set, exam, material, group, or the whole organization, by its id. One of: `give` a role there to a person, a group, or everyone (the organization\'s id, learner roles only), until `until` or for good; `take` one back; `open` an item to everyone who may know of it (`free`: whoever has content.discover there, as everyone does in a new organization), keep it for those who hold a role (`given`), or let it follow its course (null); `refuse` a request for it, with a reason. Giving a role answers a request. The place\'s access, from open, says who holds what, its `opening` now, and the roles that may be given.',
    input: z.strictObject({
      place: id, give: z.object({ to: id, role: z.string().min(1).max(64), until: z.int().positive().nullable().describe('In milliseconds since 1970, or null for good') }).optional(), take: z.object({ from: id, role: z.string().min(1).max(64) }).optional(),
      open: z.object({ opening: z.enum(openings).nullable(), expected: z.enum(openings).nullable().describe('Its own opening as you read it') }).optional(), refuse: z.object({ member: id, reason: z.string() }).optional(),
    }),
    request({ place, give, take, open, refuse }) {
      if ([give, take, open, refuse].filter(Boolean).length !== 1) return wrong('Send one of give, take, open and refuse')
      if (give) return { method: 'PUT', path: `/access/${place}/${give.to}/${encodeURIComponent(give.role)}`, body: { expiresAt: give.until } }
      if (take) return { method: 'DELETE', path: `/access/${place}/${take.from}/${encodeURIComponent(take.role)}` }
      return open ? { method: 'PUT', path: `/access/${place}/opening`, body: open } : { method: 'PUT', path: `/requests/${place}/${refuse!.member}/refusal`, body: { reason: refuse!.reason } }
    },
  }),
  tool({
    name: 'save_group', needs: ['groups.create', 'groups.write', 'groups.members.write'], changes: 'shared',
    description: 'One of: creates a group (`name` alone), renames one (`groupId`, `name` and its `revision`), adds a member to it (`add`, their id or email) or takes one out (`remove`, their id). Members have the roles the group holds.',
    input: z.strictObject({ groupId: id.optional(), name: trimmedField(roleLimits.groupName).optional(), revision: revisionField.optional(), add: trimmedField(peopleLimits.accountLookup).optional(), remove: id.optional() }),
    request({ groupId, name, revision, add, remove }) {
      if ([name, add, remove].filter(given => given !== undefined).length !== 1) return wrong('Send one of name, add and remove')
      if (!groupId) return name === undefined ? wrong('Name the groupId') : { method: 'POST', path: '/groups', body: { name } }
      if (add !== undefined) return { method: 'POST', path: `/groups/${groupId}/members`, body: { member: add } }
      if (remove) return { method: 'DELETE', path: `/groups/${groupId}/members/${remove}` }
      return revision === undefined ? wrong('Name the revision') : { method: 'PATCH', path: `/groups/${groupId}`, body: { name, revision } }
    },
  }),
  tool({
    name: 'save_settings', needs: [...new Set(Object.values(settingsPermissions))], changes: 'shared',
    description: 'Saves one section of the organization\'s settings, in the form list gives it (to manage, settings): `value` is the section as it is to be, and `expected` as you read it.',
    input: z.strictObject({ section: z.enum(sections), value: z.unknown(), expected: z.unknown() }),
    request: ({ section, value, expected }) => ({ method: 'PUT', path: `/settings/${section}`, body: { value, expected } }),
  }),
]
