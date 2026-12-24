import { z } from 'zod'
import type { ItemPage } from './authored.ts'
import type { MembershipStatus } from './organizations.ts'
import type { GroupQuotas } from './quotas.ts'
import { permissions, type Permission, type ResourceKind } from './permissions.ts'

/** Groups, roles and who holds them where (design/platform/access.md). */

export const roleLimits = { name: 60, groupName: 100 } as const

/** A group of members, who hold every role the group is given. */
export interface MemberGroup { id: string; name: string; revision: number; can: Permission[] }

/** `GET …/groups/:id`: a group as its own page opens. `enrol` is whether this person may add people, and so give them the group's roles. */
export interface GroupDetail {
  group: MemberGroup
  enrol: boolean
  members: ItemPage<GroupMember> | null
  /** The roles the group gives its members, and where; null for staff who may not see roles. */
  access: ItemPage<Assignment> | null
  /** The group's quotas (null for none), for staff who may set them; undefined for others. */
  quotas?: GroupQuotas | null
}
export interface GroupMember { id: string; name: string; email: string | null; status: MembershipStatus }

export const groupInput = z.strictObject({ name: z.string().trim().min(1).max(roleLimits.groupName) })

/** The roles the platform builds in for staff to give, by their ids, in the order they are listed. The schema creates them. */
export const builtInRoles = [
  'owner', 'administrator', 'people-manager', 'account-recovery', 'ai-manager', 'auditor', 'group-manager', 'content-manager', 'author', 'publisher',
  'learner', 'learner-with-tutor', 'practice-learner', 'preview-visitor', 'preview-reader',
] as const
export type BuiltInRole = typeof builtInRoles[number]

/** A role staff can give: one the platform builds in, or the organization's own. `given` is how many times someone or some group holds it here. */
export interface Role { id: string; name: string; builtIn: boolean; permissions: Permission[]; revision: number; given: number }

/** The permissions a role of an organization's own may hold: those of learners and staff, never of a personal space. */
export type RoleablePermission = { [P in Permission]: typeof permissions[P]['class'] extends 'personal' ? never : P }[Permission]
export const roleable = (Object.keys(permissions) as Permission[]).filter((name): name is RoleablePermission => permissions[name].class !== 'personal')
export const roleInput = z.strictObject({
  name: z.string().trim().min(1).max(roleLimits.name),
  permissions: z.array(z.enum(roleable)).min(1).refine(held => new Set(held).size === held.length).transform((held): Permission[] => roleable.filter(name => held.includes(name))),
})
export type RoleInput = z.infer<typeof roleInput>

/** Who may be given a role: a member, a group, or everyone in the organization (the organization itself). */
type PrincipalKind = Extract<ResourceKind, 'organization' | 'group' | 'space'>
interface NamedResource<K extends ResourceKind = ResourceKind> { id: string; kind: K; name: string }

/** A role someone holds, and the scope it was given at, which may lie above the place asked about. */
export interface Assignment {
  principal: NamedResource<PrincipalKind>
  scope: NamedResource
  roleId: string
  roleName: string
  /** When it ends; null for no end. */
  expiresAt: number | null
  /** Whether this person may take it away. */
  removable: boolean
}
/** `GET …/access/:resource`: who holds a role there, and the roles this person may give there. */
export interface PlaceAccess extends ItemPage<Assignment> { place: NamedResource; roles: Role[] }

/** `PUT …/access/:resource/:principal/:role`: gives the role, or changes when it ends. */
export const assignmentInput = z.strictObject({ expiresAt: z.number().int().positive().nullable() })

/** Everywhere staff can give a role, from the widest: at the organization, a group, or content, where it covers what is inside. */
export const rolePlaces = ['organization', 'group', 'collection', 'learning', 'module', 'lecture', 'set', 'exam', 'material'] as const satisfies readonly ResourceKind[]

/** Whether a role with `held` can do anything at a scope of kind `kind`. */
export const roleFits = (held: readonly Permission[], kind: ResourceKind) => held.some(name => (permissions[name].scopes as readonly ResourceKind[]).includes(kind))

/** The staff pages that several permissions open, any of them somewhere in the organization: `roles` lists what each role holds. */
export const permissionsOfStaffPages = { roles: ['access.read', 'content.audience.write', 'roles.manage'] } as const satisfies Record<string, readonly Permission[]>
