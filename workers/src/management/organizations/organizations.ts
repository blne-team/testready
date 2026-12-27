import { defaultSiteLanguages, learnerQuotaDefaults, newId, organizationDefaults, pageLimits, siteLimitDefaults, type CreatedOrganization, type ItemPage, type ListedOrganization, type OrganizationInput } from '@testready/shared'
import { platformAudit } from '../../access/audit'
import { personalRoleStatement } from '../../access/sql/resources'
import { byOperator } from '../../access/accounts/sessions'
import { pageOf } from '../../platform/web/http'
import { sortCursorOf, type SortCursor } from '../../platform/web/request'
import { newLinkToken } from '../../sign-in/links/links'
import { issueInvitationSql } from '../../sign-in/links/link-sql'

/**
 * Creates an organization with its default settings and an invited first owner, in one batch, while the session is an
 * operator's; null when it is not, or `slug_taken`. An operator who creates one gets no access to it.
 */
export async function createOrganization(db: D1Database, { actor, session, origin }: { actor: string; session: string; origin: string }, input: OrganizationInput): Promise<CreatedOrganization | 'slug_taken' | null> {
  const [id, owner, now] = [newId(), newId(), Date.now()]
  const { url, tokenDigest } = await newLinkToken(origin)
  const created = 'EXISTS (SELECT 1 FROM organizations WHERE id = ?1)'
  const quotas = learnerQuotaDefaults
  const results = await db.batch<{ expiresAt: number }>([
    db.prepare(`INSERT INTO organizations (id, slug, name, created_at) SELECT ?1, ?3, ?4, ?5 WHERE ${byOperator('?2')} AND NOT EXISTS (SELECT 1 FROM organizations WHERE slug = ?3)`)
      .bind(id, session, input.slug, input.name, now),
    db.prepare(`INSERT INTO organization_settings (organization_id, enabled_locales, default_locale, content_locale, trace_days, upload_bytes, tutor_board_tokens, tutor_object_chars,
        file_bytes, text_bytes, learnings, boards, answer_chars) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE ${created}`)
      .bind(id, JSON.stringify(defaultSiteLanguages.enabled), defaultSiteLanguages.defaultLocale, defaultSiteLanguages.contentLocale, organizationDefaults.traceDays,
        siteLimitDefaults.uploadBytes, siteLimitDefaults.tutorBoardTokens, siteLimitDefaults.tutorObjectChars,
        quotas.fileBytes, quotas.textBytes, quotas.learnings, quotas.boards, quotas.answerChars),
    db.prepare(`INSERT INTO ai_settings (organization_id, daily_tokens) SELECT ?1, ?2 WHERE ${created}`).bind(id, organizationDefaults.dailyTokens),
    db.prepare(`INSERT INTO resources (organization_id, id, kind) SELECT ?1, ?2, 'space' WHERE ${created}`).bind(id, owner),
    db.prepare(`INSERT INTO memberships (organization_id, id, name, email, created_at) SELECT organization_id, id, ?3, ?4, ?5 FROM resources WHERE organization_id = ?1 AND id = ?2`)
      .bind(id, owner, input.owner.name, input.owner.email, now),
    personalRoleStatement(db, id, owner),
    db.prepare(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, created_at) SELECT organization_id, id, ?1, 'owner', ?3 FROM resources WHERE organization_id = ?1 AND id = ?2`)
      .bind(id, owner, now),
    // Everyone may know of every course, and asks for what is closed to them. It is a role like any other, which staff can take away.
    db.prepare(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, created_at) SELECT ?1, ?1, ?1, 'preview-visitor', ?2 WHERE ${created}`).bind(id, now),
    platformAudit(db, actor, { action: 'organization.created', target: id, detail: { name: input.name, slug: input.slug } }, { sql: created, args: [id] }),
    db.prepare(issueInvitationSql('?1', '?2', 'member.organization_id = ?3 AND member.id = ?4')).bind(tokenDigest, now, id, owner),
  ])
  const link = results.at(-1)!.results[0]
  if (link) return { organization: { id, slug: input.slug, name: input.name }, ownerLink: { url, expiresAt: link.expiresAt } }
  return await db.prepare('SELECT 1 FROM organizations WHERE slug = ?').bind(input.slug).first() ? 'slug_taken' : null
}

/** A page of the platform's organizations, by name, with who owns each and how many belong to it. */
export async function listOrganizations(db: D1Database, cursor: SortCursor | null): Promise<ItemPage<ListedOrganization>> {
  const { results } = await db.prepare(`SELECT o.id, o.slug, o.name, o.status, o.created_at AS createdAt, (SELECT COUNT(*) FROM memberships WHERE organization_id = o.id) AS members,
      (SELECT json_group_array(json_object('name', owner.name, 'email', owner.email, 'status', owner.status)) FROM role_assignments given
        JOIN memberships owner ON owner.organization_id = o.id AND owner.id = given.principal_id WHERE given.organization_id = o.id AND given.role_id = 'owner') AS owners
    FROM organizations o WHERE ${cursor ? '(o.name COLLATE NOCASE, o.id) > (?1, ?2)' : '1'} ORDER BY o.name COLLATE NOCASE, o.id LIMIT ${pageLimits.organizations + 1}`).bind(...cursor ?? [])
    .all<Omit<ListedOrganization, 'owners'> & { owners: string }>()
  const { page, last } = pageOf(results, pageLimits.organizations)
  return { items: page.map(row => ({ ...row, owners: JSON.parse(row.owners) as ListedOrganization['owners'] })), nextCursor: last ? sortCursorOf(last.name, last.id) : null }
}
