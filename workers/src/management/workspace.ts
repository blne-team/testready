import { Hono } from 'hono'
import { pageLimits, uuidPattern, type GroupQuotas, type LearnerGroup, type ManagerWorkspace } from '@testready/shared'
import { badRequest, pageOf, type App } from '../platform/http'
import { hostedRoute } from '../platform/authorization'
import { groupStaffAccess, ownerRole } from '../platform/access-sql'
import { groupQuotasJson } from '../platform/quotas'
import { AccountRepository, afterCursor, sortCursor, sortCursorOf, type SortCursor } from '../platform/request'
import { read, readAlone, readBatch } from '../platform/reads'
import { collectionOrder, managedCollection, managedCollections, type CollectionRow } from './content-repository'
import { viewer } from './staff-repository'

type GroupRow = Omit<LearnerGroup, 'permissions' | 'hasAiAssignment' | 'quotas'> & { permissions: string | null; hasAiAssignment: number; quotas: string | null }
const groupOrder = ['g.name COLLATE NOCASE', 'g.id']
const policyVisible = groupStaffAccess('groups.policy.read', 'g.id')
const managedGroups = (where: string) => `${viewer} SELECT g.id, g.name,
  EXISTS (SELECT 1 FROM hosted_ai_group_routes route WHERE route.group_id = g.id) AS hasAiAssignment,
  CASE WHEN ${policyVisible} THEN g.permissions END AS permissions,
  CASE WHEN ${policyVisible} THEN g.permission_revision END AS permissionRevision,
  CASE WHEN ${ownerRole} THEN ${groupQuotasJson('g.id')} END AS quotas
  FROM learner_groups g CROSS JOIN viewer actor
  WHERE ${groupStaffAccess('groups.read', 'g.id')} AND ${where} ORDER BY ${groupOrder.join(', ')}`
const managedGroup = (row: GroupRow): LearnerGroup => ({
  ...row, hasAiAssignment: row.hasAiAssignment === 1, permissions: row.permissions === null ? null : JSON.parse(row.permissions),
  quotas: row.quotas === null ? null : JSON.parse(row.quotas) as GroupQuotas,
})

/** Directories of the learner groups and collections visible to the signed-in staff member. */
class WorkspaceRepository extends AccountRepository {
  async groups(cursor: SortCursor | null, id: string | null) {
    const after = id ? { sql: 'g.id = ?', args: [id] } : afterCursor(groupOrder, cursor)
    const size = id ? 1 : pageLimits.managerGroups
    return read(this.db.prepare(`${managedGroups(after.sql)} LIMIT ${size + 1}`).bind(...await this.args(), ...after.args), (rows: GroupRow[]) => {
      const { page, last } = pageOf(rows, size)
      return { groups: page.map(managedGroup), nextCursor: last ? sortCursorOf(last.name, last.id) : null }
    })
  }

  async collections(cursor: SortCursor | null, id: string | null) {
    const after = id ? { sql: 'c.id = ?', args: [id] } : afterCursor(collectionOrder, cursor)
    const size = id ? 1 : pageLimits.managerCollections
    return read(this.db.prepare(`${managedCollections(after.sql)} LIMIT ${size + 1}`).bind(...await this.args(), ...after.args), (rows: CollectionRow[]) => {
      const { page, last } = pageOf(rows, size)
      return { collections: page.map(managedCollection), nextCursor: last ? sortCursorOf(last.title, last.id) : null }
    })
  }

  async workspace(): Promise<ManagerWorkspace> {
    const [groups, collections] = await readBatch(this.db, [await this.groups(null, null), await this.collections(null, null)])
    return {
      groups: groups.groups, groupsCursor: groups.nextCursor,
      collections: collections.collections, collectionsCursor: collections.nextCursor,
    }
  }
}

const requestedId = (value: string | undefined) => value === undefined ? null : uuidPattern.test(value) ? value : badRequest()
export const workspaceRoutes = new Hono<App>()
const route = hostedRoute(workspaceRoutes)
route('GET', '/workspace', 'workspace', async c => c.json(await new WorkspaceRepository(c).workspace()))
route('GET', '/groups', 'workspace', async c => c.json(await readAlone(await new WorkspaceRepository(c)
  .groups(sortCursor(c.req.query('cursor'), groupOrder.length), requestedId(c.req.query('id'))))))
route('GET', '/collections', 'workspace', async c => c.json(await readAlone(await new WorkspaceRepository(c)
  .collections(sortCursor(c.req.query('cursor'), collectionOrder.length), requestedId(c.req.query('id'))))))
