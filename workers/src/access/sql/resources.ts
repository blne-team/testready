/**
 * The statement that deletes personal spaces, with everything beneath them and the memberships they belong to. `spaces`
 * selects (organization_id, id) over `args`, from ?1. Records go with their membership, and an agent takes its session.
 */
export const removeSpaces = (db: D1Database, spaces: string, args: readonly unknown[]) => [
  db.prepare(`DELETE FROM resources WHERE (organization_id, id) IN (SELECT held.organization_id, held.resource_id FROM (${spaces}) space
    JOIN resource_scopes held ON held.organization_id = space.organization_id AND held.scope_id = space.id)`).bind(...args),
]

/** The statement that gives a member their role in their own space, once space `space` exists. */
export const personalRoleStatement = (db: D1Database, organization: string, space: string) => db.prepare(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, created_at)
  SELECT organization_id, id, id, 'personal', ?3 FROM resources WHERE organization_id = ?1 AND id = ?2 AND kind = 'space'`).bind(organization, space, Date.now())
