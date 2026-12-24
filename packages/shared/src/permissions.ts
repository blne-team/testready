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

interface PermissionEntry {
  class: PermissionClass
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
  'content.discover': { class: 'learner', scopes: [...lectures, 'set', 'exam', 'material'] },
  'learning.view': { class: 'learner', scopes: [...lectures, 'material'] },
  'learning.boards': { class: 'learner', scopes: learnings, needs: ['learning.view'] },
  'learning.create': { class: 'learner', scopes: collections, needs: ['learning.view'] },
  'learning.explain': { class: 'learner', scopes: learnings, needs: ['learning.view'] },
  'practice.view': { class: 'learner', scopes: questions },
  'practice.submit': { class: 'learner', scopes: questions, needs: ['practice.view'] },
  'practice.answers': { class: 'learner', scopes: questions, needs: ['practice.view'] },
  // The practice tutor reads the answer key.
  'practice.explain': { class: 'learner', scopes: questions, needs: ['practice.answers'] },
  'search.view': { class: 'learner', scopes: questions },
  'search.explain': { class: 'learner', scopes: collections, needs: ['search.view'] },
  'generate.run': { class: 'learner', scopes: organization },
  'speech.use': { class: 'learner', scopes: organization },
  'images.generate': { class: 'learner', scopes: organization },

  'content.read': { class: 'staff', scopes: learnings },
  'content.write': { class: 'staff', scopes: learnings, needs: ['content.read'] },
  'content.publish': { class: 'staff', scopes: learnings, needs: ['content.read'] },
  // Deciding who learns somewhere takes no right to read its drafts or change it.
  'content.audience.write': { class: 'staff', scopes: collections },
  'content.tutor.preview': { class: 'staff', scopes: learnings, needs: ['content.read'] },
  'members.read': { class: 'staff', scopes: organization },
  'members.invite': { class: 'staff', scopes: organization, needs: ['members.read'] },
  'members.suspend': { class: 'staff', scopes: organization, needs: ['members.read'] },
  'members.recover': { class: 'staff', scopes: organization, needs: ['members.read'] },
  'members.sessions.revoke': { class: 'staff', scopes: organization, needs: ['members.read'] },
  'members.delete': { class: 'staff', scopes: organization, needs: ['members.read'] },
  'groups.create': { class: 'staff', scopes: organization, needs: ['groups.read'] },
  'groups.read': { class: 'staff', scopes: groups },
  'groups.members.read': { class: 'staff', scopes: groups, needs: ['groups.read'] },
  'groups.write': { class: 'staff', scopes: groups, needs: ['groups.read'] },
  'groups.members.write': { class: 'staff', scopes: groups, needs: ['groups.read'] },
  'access.read': { class: 'staff', scopes: ['organization', 'group', 'collection'] },
  'access.assign': { class: 'staff', scopes: ['organization', 'group', 'collection'], needs: ['access.read'] },
  'roles.manage': { class: 'staff', scopes: organization, needs: ['access.read'] },
  'ai.config.read': { class: 'staff', scopes: organization },
  'ai.config.write': { class: 'staff', scopes: organization, needs: ['ai.config.read'] },
  'settings.write': { class: 'staff', scopes: organization },
  'limits.write': { class: 'staff', scopes: organization },
  'audit.view': { class: 'staff', scopes: organization },
  'privacy.manage': { class: 'staff', scopes: organization },
  'reports.read': { class: 'staff', scopes: organization },
  'organization.close': { class: 'staff', scopes: organization },

  'personal.view': { class: 'personal', scopes: space },
  'personal.manage': { class: 'personal', scopes: space, needs: ['personal.view'] },
  'board.view': { class: 'personal', scopes: boards },
  'board.edit': { class: 'personal', scopes: boards, needs: ['board.view'] },
  'board.agents': { class: 'personal', scopes: boards, needs: ['board.view'] },
  'board.share': { class: 'personal', scopes: boards, needs: ['board.view'] },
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
