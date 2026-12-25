import { accessRequestLimits, dayMs, pageLimits, type AccessRequest, type AccessRequestPage, type NamedResource, type OwnAccessRequest, type ResourceKind } from '@testready/shared'
import { me, ScopedRepository, withMe } from '../../access/repository'
import { allowed, memberMay } from '../../access/sql/rule'
import { publishedItem } from '../../catalog/courses'
import { AuditSql } from '../../platform/audit'
import { pageOf } from '../../platform/web/http'
import { sortCursorOf, type SortCursor } from '../../platform/web/request'
import { kindOf, resourceName } from '../../access/sql/names'

/** What studying an item of kind `kind` (a SQL expression) takes, as `may` says it of a permission. */
const studies = (kind: string, may: (permission: 'learning.view' | 'practice.view') => string) =>
  `CASE WHEN ${kind} IN ('set', 'exam') THEN ${may('practice.view')} WHEN ${kind} = 'collection' THEN ${may('learning.view')} OR ${may('practice.view')} ELSE ${may('learning.view')} END`

/** The titles learners know: those of what is published, which its draft may have changed since. */
const publishedTitle = (id: string, kind: string) => {
  const titled = (table: string) => `(SELECT json_extract(publication, '$.title') FROM ${table} WHERE organization_id = ?1 AND id = ${id})`
  return `CASE ${kind} WHEN 'collection' THEN (SELECT title FROM collections WHERE organization_id = ?1 AND id = ${id}) WHEN 'learning' THEN ${titled('learnings')} WHEN 'module' THEN ${titled('learning_modules')}
    WHEN 'lecture' THEN ${titled('learning_lectures')} WHEN 'exam' THEN ${titled('collection_exams')} WHEN 'material' THEN ${titled('materials')}
    WHEN 'set' THEN (SELECT title FROM catalog_releases WHERE organization_id = ?1 AND practice_set_id = ${id} ORDER BY version DESC LIMIT 1) END`
}

/** The course an item is in, or is. */
const courseOf = (id: string) => `(SELECT course.id FROM resource_scopes above JOIN resources course ON course.organization_id = ?1 AND course.id = above.scope_id AND course.kind = 'collection'
  WHERE above.organization_id = ?1 AND above.resource_id = ${id})`
/** `item` is item ?3, published in an open course, which the session may know of. */
const known = `item.organization_id = ?1 AND item.id = ?3 AND ${publishedItem('item')} AND EXISTS (SELECT 1 FROM resources course WHERE course.organization_id = ?1 AND course.id = ${courseOf('item.id')} AND ${publishedItem('course')})
  AND ${allowed('content.discover', 'item.id')}`
/** What the member would be given to open item ?3, while it does not: the nearest place that opens only for people given it, or else its course. */
const place = `SELECT place.id, place.kind FROM resource_scopes reached JOIN resources place ON place.organization_id = ?1 AND place.id = reached.scope_id AND (place.opening = 'given' OR place.kind = 'collection')
  WHERE reached.organization_id = ?1 AND reached.resource_id = ?3 AND EXISTS (SELECT 1 FROM resources item WHERE ${known} AND NOT ${studies('item.kind', permission => allowed(permission, 'item.id'))})
  ORDER BY place.opening IS 'given' DESC, reached.settled LIMIT 1`

/** The session may give a learner's role at `item`, and so answers requests for it. */
const answers = (item: string) => `(${allowed('content.audience.write', item)} OR ${allowed('access.assign', item)})`
/** The requests that wait for the session: of active members, for what is still there and still closed to them. */
const waiting = {
  from: `access_requests asked INDEXED BY access_requests_waiting JOIN memberships member ON member.organization_id = ?1 AND member.id = asked.member_id AND member.status = 'active'
    JOIN resources item ON item.organization_id = ?1 AND item.id = asked.resource_id`,
  where: `asked.organization_id = ?1 AND asked.declined_at IS NULL AND ${answers('item.id')} AND ${publishedItem('item')} AND NOT ${studies('item.kind', permission => memberMay('asked.member_id', permission, 'item.id'))}`,
}

const againMs = accessRequestLimits.againAfterDays * dayMs

/** The statement's condition that ends a member's requests: those of member ?3, at place ?4 or in it, for what opens for them now. */
export const answeredRequests = `organization_id = ?1 AND member_id = ?3 AND resource_id IN (SELECT resource_id FROM resource_scopes WHERE organization_id = ?1 AND scope_id = ?4)
  AND ${studies(kindOf('access_requests.resource_id'), permission => memberMay('?3', permission, 'access_requests.resource_id'))}`

/** What members ask to be given, and what became of it. */
export class AccessRequests extends ScopedRepository {
  /** What opening `item` takes for the member, and their request for it; null when they may not know of it. */
  async own(item: string): Promise<OwnAccessRequest | null> {
    const row = await this.prepare(`${withMe}, place AS (${place}) SELECT place.id, place.kind, ${publishedTitle('place.id', 'place.kind')} AS name, asked.words, asked.asked_at AS askedAt, asked.declined_at AS declinedAt, asked.reason
      FROM resources item LEFT JOIN place LEFT JOIN access_requests asked ON asked.organization_id = ?1 AND asked.member_id = ${me} AND asked.resource_id = place.id WHERE ${known}`, item)
      .first<{ id: string | null; kind: ResourceKind; name: string; words: string; askedAt: number | null; declinedAt: number | null; reason: string }>()
    if (!row) return null
    const { id, kind, name, words, askedAt, declinedAt, reason } = row
    return {
      place: id === null ? null : { id, kind, name },
      request: askedAt === null ? null : { words, askedAt, declined: declinedAt === null ? null : { reason, againAt: declinedAt + againMs } },
    }
  }

  /** Asks for what opening `item` takes; again only some days after a refusal. Asked while it waits, only the words change. */
  async ask(item: string, words: string) {
    await this.prepare(`${withMe} INSERT INTO access_requests (organization_id, member_id, resource_id, words, asked_at) SELECT ?1, ${me}, place.id, ?4, ?5 FROM (${place}) place
      WHERE EXISTS (SELECT 1 FROM access_requests WHERE organization_id = ?1 AND member_id = ${me} AND resource_id = place.id)
        OR (SELECT COUNT(*) FROM access_requests WHERE organization_id = ?1 AND member_id = ${me} AND declined_at IS NULL) < ${accessRequestLimits.waiting}
      ON CONFLICT (organization_id, member_id, resource_id) DO UPDATE SET words = excluded.words, asked_at = iif(declined_at IS NULL, asked_at, excluded.asked_at), declined_at = NULL, reason = NULL
        WHERE declined_at IS NULL OR declined_at <= ?5 - ${againMs}`, item, words, Date.now()).run()
  }

  /** Takes back the member's request at `place` while it waits. */
  async withdraw(resource: string) {
    await this.prepare(`${withMe} DELETE FROM access_requests WHERE organization_id = ?1 AND member_id = ${me} AND resource_id = ?3 AND declined_at IS NULL`, resource).run()
  }

  /** A page of the requests that wait for the session, the oldest first. */
  async page(cursor: SortCursor | null): Promise<AccessRequestPage> {
    type Row = { memberId: string; memberName: string; id: string; kind: ResourceKind; name: string; courseId: string; courseTitle: string; words: string; askedAt: number }
    const { results } = await this.prepare(`SELECT member.id AS memberId, member.name AS memberName, item.id, item.kind, ${resourceName('item.id', 'item.kind')} AS name, course.id AS courseId, course.title AS courseTitle, asked.words, asked.asked_at AS askedAt
      FROM ${waiting.from} JOIN collections course ON course.organization_id = ?1 AND course.id = ${courseOf('item.id')} WHERE ${waiting.where}
        AND ${cursor ? '(asked.asked_at, asked.member_id, asked.resource_id) > (?3, ?4, ?5)' : '1'} ORDER BY asked.asked_at, asked.member_id, asked.resource_id LIMIT ${pageLimits.accessRequests + 1}`, ...cursor ?? []).all<Row>()
    const { page, last } = pageOf(results, pageLimits.accessRequests)
    return {
      items: page.map(({ memberId, memberName, id, kind, name, courseId, courseTitle, words, askedAt }): AccessRequest => ({ member: { id: memberId, name: memberName }, item: { id, kind, name } satisfies NamedResource, course: { id: courseId, title: courseTitle }, words, askedAt })),
      nextCursor: last ? sortCursorOf(last.askedAt, last.memberId, last.id) : null,
    }
  }

  /** How many requests wait for the session, up to what staff are told. */
  async count() {
    return (await this.prepare(`SELECT COUNT(*) AS count FROM (SELECT 1 FROM ${waiting.from} WHERE ${waiting.where} LIMIT ${accessRequestLimits.counted})`).first<number>('count'))!
  }

  /** Declines the request of member `member` for `item`, which waits; whether it did. */
  async decline(item: string, member: string, reason: string) {
    const [declined] = await this.db.batch([
      this.prepare(`UPDATE access_requests SET declined_at = ?5, reason = ?6 WHERE organization_id = ?1 AND resource_id = ?3 AND member_id = ?4 AND declined_at IS NULL AND ${answers('?3')} RETURNING member_id`, item, member, Date.now(), reason),
      this.audit({ action: 'access.request_declined', target: member, detail: new AuditSql(`json_object('scope', item.id, 'scopeName', ${resourceName('item.id', 'item.kind')})`) },
        { from: 'resources item', sql: 'item.organization_id = ?1 AND item.id = ?3 AND changes() > 0', args: [item] }),
    ])
    return declined!.results.length > 0
  }
}
