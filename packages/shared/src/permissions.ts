/**
 * What a member of an organization may do, and where (design/platform/access.md): the one catalogue of permissions and
 * the roles the platform builds in. A role holds permissions and is assigned at a scope, where it covers the scope itself
 * and everything beneath it. The Worker's `access` module decides; the browser shows what it is told.
 */

/** Everything that can be given a role, or be where one applies. */
export type ResourceKind = 'organization' | 'group' | 'space' | 'agent'
  | 'collection' | 'set' | 'exam' | 'material' | 'learning' | 'module' | 'lecture' | 'board'

/** Whom a permission is for: learners, staff, or a member in their own space. */
type PermissionClass = 'learner' | 'staff' | 'personal'

/** What a permission is about: how a page that lists them all keeps them together, in this order. */
export const permissionAreas = ['study', 'practice', 'tools', 'content', 'people', 'organization', 'space'] as const
export type PermissionArea = typeof permissionAreas[number]

interface PermissionEntry {
  class: PermissionClass
  area: PermissionArea
  /** The kinds of scope it can be given at. */
  scopes: readonly ResourceKind[]
  /** The permissions that must hold on the same resource for this one to count, whichever assignments give them. */
  needs?: readonly string[]
}

const organization = ['organization'] as const
const collections = ['organization', 'collection'] as const
const learnings = ['organization', 'collection', 'learning'] as const
const groups = ['organization', 'group'] as const
const lectures = ['organization', 'collection', 'learning', 'module', 'lecture'] as const
const questions = ['organization', 'collection', 'set', 'exam'] as const
const space = ['space'] as const
const boards = ['space', 'board'] as const

export const permissions = {
  'content.discover': { class: 'learner', area: 'study', scopes: [...lectures, 'set', 'exam', 'material'] },
  'learning.view': { class: 'learner', area: 'study', scopes: [...lectures, 'material'] },
  'learning.boards': { class: 'learner', area: 'study', scopes: learnings, needs: ['learning.view'] },
  'learning.create': { class: 'learner', area: 'study', scopes: collections, needs: ['learning.view'] },
  'learning.explain': { class: 'learner', area: 'study', scopes: learnings, needs: ['learning.view'] },
  'practice.view': { class: 'learner', area: 'practice', scopes: questions },
  'practice.submit': { class: 'learner', area: 'practice', scopes: questions, needs: ['practice.view'] },
  'practice.answers': { class: 'learner', area: 'practice', scopes: questions, needs: ['practice.view'] },
  // The practice tutor reads the answer key.
  'practice.explain': { class: 'learner', area: 'practice', scopes: questions, needs: ['practice.answers'] },
  'search.view': { class: 'learner', area: 'practice', scopes: questions },
  'search.explain': { class: 'learner', area: 'practice', scopes: collections, needs: ['search.view'] },
  'generate.run': { class: 'learner', area: 'tools', scopes: organization },
  'speech.use': { class: 'learner', area: 'tools', scopes: organization },
  'images.generate': { class: 'learner', area: 'tools', scopes: organization },

  'content.read': { class: 'staff', area: 'content', scopes: learnings },
  'content.write': { class: 'staff', area: 'content', scopes: learnings, needs: ['content.read'] },
  'content.publish': { class: 'staff', area: 'content', scopes: learnings, needs: ['content.read'] },
  // Deciding who learns somewhere takes no right to read its drafts or change it.
  'content.audience.write': { class: 'staff', area: 'content', scopes: collections },
  'content.tutor.preview': { class: 'staff', area: 'content', scopes: learnings, needs: ['content.read'] },
  'members.read': { class: 'staff', area: 'people', scopes: organization },
  'members.invite': { class: 'staff', area: 'people', scopes: organization, needs: ['members.read'] },
  'members.suspend': { class: 'staff', area: 'people', scopes: organization, needs: ['members.read'] },
  'members.recover': { class: 'staff', area: 'people', scopes: organization, needs: ['members.read'] },
  'members.sessions.revoke': { class: 'staff', area: 'people', scopes: organization, needs: ['members.read'] },
  'members.delete': { class: 'staff', area: 'people', scopes: organization, needs: ['members.read'] },
  'groups.create': { class: 'staff', area: 'people', scopes: organization, needs: ['groups.read'] },
  'groups.read': { class: 'staff', area: 'people', scopes: groups },
  'groups.members.read': { class: 'staff', area: 'people', scopes: groups, needs: ['groups.read'] },
  'groups.write': { class: 'staff', area: 'people', scopes: groups, needs: ['groups.read'] },
  'groups.members.write': { class: 'staff', area: 'people', scopes: groups, needs: ['groups.read'] },
  'access.read': { class: 'staff', area: 'people', scopes: ['organization', 'group', 'collection'] },
  'access.assign': { class: 'staff', area: 'people', scopes: ['organization', 'group', 'collection'], needs: ['access.read'] },
  'roles.manage': { class: 'staff', area: 'people', scopes: organization, needs: ['access.read'] },
  'ai.config.read': { class: 'staff', area: 'organization', scopes: organization },
  'ai.config.write': { class: 'staff', area: 'organization', scopes: organization, needs: ['ai.config.read'] },
  'settings.write': { class: 'staff', area: 'organization', scopes: organization },
  'limits.write': { class: 'staff', area: 'organization', scopes: organization },
  'audit.view': { class: 'staff', area: 'organization', scopes: organization },
  'privacy.manage': { class: 'staff', area: 'organization', scopes: organization },
  'reports.read': { class: 'staff', area: 'organization', scopes: organization },
  'organization.close': { class: 'staff', area: 'organization', scopes: organization },

  'personal.view': { class: 'personal', area: 'space', scopes: space },
  'personal.manage': { class: 'personal', area: 'space', scopes: space, needs: ['personal.view'] },
  'board.view': { class: 'personal', area: 'space', scopes: boards },
  'board.edit': { class: 'personal', area: 'space', scopes: boards, needs: ['board.view'] },
  'board.agents': { class: 'personal', area: 'space', scopes: boards, needs: ['board.view'] },
  'board.share': { class: 'personal', area: 'space', scopes: boards, needs: ['board.view'] },
} as const satisfies Record<string, PermissionEntry>

export type Permission = keyof typeof permissions

const entries: Readonly<Record<Permission, PermissionEntry>> = permissions
const names = Object.keys(permissions) as Permission[]

/** `permission` with everything it needs, and what that needs in turn. */
export function permissionsNeeded(permission: Permission): Permission[] {
  const needed = new Set<Permission>([permission])
  // A set visits what is added to it while it is walked.
  for (const name of needed) for (const next of entries[name].needs ?? []) needed.add(next as Permission)
  return [...needed]
}

/** The permissions among `held` that count: those whose needs are held with them. */
export const effectivePermissions = (held: ReadonlySet<Permission>): Permission[] =>
  names.filter(name => permissionsNeeded(name).every(needed => held.has(needed)))

/**
 * The permissions of a role once `name` is given or taken: giving it gives what it needs with it, and taking it takes what
 * needs it, so that every permission a role holds counts wherever the role is given.
 */
export function withPermission(held: Iterable<Permission>, name: Permission, given: boolean): Permission[] {
  const changed = new Set(held)
  if (given) for (const needed of permissionsNeeded(name)) changed.add(needed)
  else for (const other of [...changed]) if (permissionsNeeded(other).includes(name)) changed.delete(other)
  return names.filter(entry => changed.has(entry))
}
