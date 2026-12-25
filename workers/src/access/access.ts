import { effectivePermissions, type Permission } from '@testready/shared'
import { examUnderWay } from './sql/conditions'
import { actingMember, allowed, heldAnywhere, heldOn, inPerson, knows, signedIn } from './sql/rule'
import { recordsOf } from './accounts/sessions'

/** Where a request acts: one organization, in one session. Who acts, and through which agent, follows from the session in SQL. */
export interface Scope {
  db: D1Database
  organization: string
  /** The digest of the session's token. */
  session: string
}

/** Whether an action is allowed, or the status that refuses it. */
export type Decision = { allowed: true } | { allowed: false; status: 401 | 403 | 404 }

/**
 * Decides `permission` on `resource` before a route does anything. A resource the member holds nothing on is not found,
 * the same as one that does not exist.
 */
export async function authorize({ db, organization, session }: Scope, permission: Permission, resource: string): Promise<Decision> {
  const read = await db.prepare(`SELECT ${allowed(permission, '?3')} AS allowed, ${knows('?3')} AS known, ${signedIn} AS live`)
    .bind(organization, session, resource).first<{ allowed: number; known: number; live: number }>()
  if (read!.allowed) return { allowed: true }
  return { allowed: false, status: !read!.live ? 401 : read!.known ? 403 : 404 }
}

/** Whose session a route admits without a permission: an active member's in person (`member`) or through an agent too (`guarded`), or whoever's records here they are (`records`). */
const admitted = { member: `${actingMember} IS NOT NULL AND ${inPerson}`, guarded: `${actingMember} IS NOT NULL`, records: `${recordsOf} IS NOT NULL` } as const
export type Admitted = keyof typeof admitted
export const isAdmitted = (needs: string): needs is Admitted => Object.hasOwn(admitted, needs)

export async function admits({ db, organization, session }: Scope, who: Admitted): Promise<Decision> {
  const read = await db.prepare(`SELECT ${admitted[who]} AS member, ${signedIn} AS live`)
    .bind(organization, session).first<{ member: number; live: number }>()
  return read!.member ? { allowed: true } : { allowed: false, status: read!.live ? 404 : 401 }
}

/** Whether the person behind the session has a timed exam running, while which their agents may do nothing here. */
export const takingExam = async ({ db, organization, session }: Scope) =>
  await db.prepare(`SELECT ${examUnderWay} AS running`).bind(organization, session).first<number>('running') === 1

/** The member behind the session, for what is counted by member outside D1; null when it is nobody's here. */
export const memberOf = ({ db, organization, session }: Scope) =>
  db.prepare(`SELECT ${actingMember} AS id`).bind(organization, session).first<string | null>('id')

/** What the member may do somewhere in the organization, for the navigation to offer. */
export async function heldSomewhere({ db, organization, session }: Scope) {
  const { results } = await db.prepare(heldAnywhere).bind(organization, session).all<{ permission: Permission }>()
  return effectivePermissions(new Set(results.map(row => row.permission)))
}

/** What the member may do on each of `resources`, for the browser to show; one they hold nothing on is left out. */
export async function capabilities({ db, organization, session }: Scope, resources: readonly string[]) {
  const { results } = await db.prepare(heldOn('SELECT value FROM json_each(?3)'))
    .bind(organization, session, JSON.stringify(resources)).all<{ resource_id: string; permission: Permission }>()
  const held = new Map<string, Set<Permission>>()
  for (const { resource_id: id, permission } of results) held.set(id, (held.get(id) ?? new Set()).add(permission))
  return new Map([...held].map(([id, granted]) => [id, effectivePermissions(granted)]))
}
