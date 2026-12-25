import { newId, pageLimits, type AccountLink, type ItemPage, type Member, type MemberAction, type MemberDetail, type MemberInvitation, type MemberInvitationInput, type MembershipStatus } from '@testready/shared'
import { AgentConnections, agentRoles } from '../access/agents'
import { ScopedRepository } from '../access/repository'
import { personalRoleStatement, removeSpaces } from '../access/resources'
import { actingMember, allowed, lastOwner, mayEnrol, mayManage } from '../access/rule'
import { endSessions } from '../access/sessions'
import { AuditSql, auditSql } from '../platform/audit'
import { pageOf } from '../platform/http'
import { issueInvitationSql, issueRecoverySql } from '../sign-in/link-sql'
import { newLinkToken } from '../sign-in/links'

type MemberRow = Omit<Member, 'groupIds'> & { groupIds: string | null }
const nameAndEmail = (member: string) => new AuditSql<{ name: string; email: string | null }>(`json_object('name', ${member}.name, 'email', ${member}.email)`)
const memberId = 'member.organization_id = ?1 AND member.id = ?3'

/** The people of an organization, as its staff manage them: invitations, status, recovery, and leaving. */
export class MemberRepository extends ScopedRepository {
  /** The members `where` selects (SQL over `args`, from ?4), as staff who may read members see them. */
  private async select(where: string, args: readonly unknown[], limit: number) {
    const { results } = await this.prepare(`SELECT member.id, member.name, member.email, member.status,
        (SELECT expires_at FROM invitation_links WHERE organization_id = ?1 AND member_id = member.id AND expires_at > ?3) AS linkExpiresAt,
        CASE WHEN ${allowed('groups.members.read', '?1')} THEN (SELECT json_group_array(group_id) FROM group_members WHERE organization_id = ?1 AND member_id = member.id) END AS groupIds
      FROM memberships member WHERE member.organization_id = ?1 AND ${allowed('members.read', '?1')} AND ${where} ORDER BY member.id LIMIT ${limit}`, Date.now(), ...args).all<MemberRow>()
    return results.map(({ groupIds, ...member }): Member => ({ ...member, groupIds: groupIds === null ? null : JSON.parse(groupIds) }))
  }

  /** A page of members after id `after`, matching `query` in a name or email, and `status` when given. */
  async page(query: string, after: string, status: MembershipStatus | null): Promise<ItemPage<Member>> {
    const rows = await this.select(`member.id > ?4 AND (instr(lower(member.name), lower(?5)) > 0 OR instr(lower(member.email), lower(?5)) > 0)
      AND (?6 IS NULL OR member.status = ?6)`, [after, query, status], pageLimits.accounts + 1)
    const { page, last } = pageOf(rows, pageLimits.accounts)
    return { items: page, nextCursor: last?.id ?? null }
  }

  async member(id: string) {
    const [member] = await this.select('member.id = ?4', [id], 1)
    return member ?? null
  }

  /** Member `id` as their own page opens: what staff may do to them now, their groups and the agents they connected. */
  async detail(id: string) {
    const member = await this.member(id)
    if (!member) return null
    const flag = (sql: string) => `(${sql}) AS`
    const row = (await this.prepare(`SELECT member.created_at AS joinedAt, ${flag(mayManage('member.id'))} manageable, ${flag(`${this.accountIsOurs}`)} ours, ${flag(`NOT ${lastOwner('?1', 'member.id')}`)} notLast,
        ${flag(allowed('members.invite', '?1'))} invite, ${flag(allowed('members.suspend', '?1'))} suspend, ${flag(allowed('members.recover', '?1'))} recover,
        ${flag(allowed('members.sessions.revoke', '?1'))} sessions, ${flag(allowed('members.delete', '?1'))} remove,
        CASE WHEN ${allowed('groups.members.read', '?1')} THEN (SELECT json_group_array(json_object('id', g.id, 'name', g.name) ORDER BY g.name) FROM group_members joined
          JOIN groups g ON g.organization_id = ?1 AND g.id = joined.group_id WHERE joined.organization_id = ?1 AND joined.member_id = member.id) END AS groups,
        ${flag(allowed('access.read', '?1'))} seesRoles,
        (SELECT json_group_array(json_object('id', agent.id, 'name', agent.client_name, 'connectedAt', agent.created_at, 'roles', json(${agentRoles('agent')})) ORDER BY agent.created_at DESC) FROM agent_connections agent WHERE agent.organization_id = ?1 AND agent.member_id = member.id) AS agents
      FROM memberships member WHERE ${memberId}`, id).first<Record<'joinedAt' | 'manageable' | 'ours' | 'notLast' | 'invite' | 'suspend' | 'recover' | 'sessions' | 'remove' | 'seesRoles', number> & { groups: string | null; agents: string }>())!
    const can: [MemberAction, unknown][] = member.status === 'invited'
      ? [['renew_invitation', row.invite], ['withdraw_invitation', row.invite], ['delete', row.remove]]
      : [[member.status === 'active' ? 'suspend' : 'reactivate', row.suspend && row.notLast], ['recover', row.recover && row.ours], ['end_sessions', row.sessions && row.ours], ['delete', row.remove && row.notLast]]
    return {
      member, joinedAt: row.joinedAt, actions: row.manageable ? can.filter(([, may]) => may).map(([action]) => action) : [],
      groups: row.groups === null ? null : JSON.parse(row.groups) as { id: string; name: string }[], agents: (JSON.parse(row.agents) as MemberDetail['agents']).map(({ roles, ...agent }) => ({ ...agent, ...row.seesRoles && { roles } })),
      endsAgents: !!(row.manageable && row.sessions),
    }
  }

  /**
   * Invites a person: their membership and personal space, the groups they join, and a link to join with, in one batch.
   * Placing someone in a group gives them its roles, so it takes the right to give those. Null when the staff member may
   * not, or a group is gone; `email_taken` when another member has the email.
   */
  async invite({ name, email, groupIds }: MemberInvitationInput, origin: string): Promise<MemberInvitation | 'email_taken' | null> {
    const [id, groups, now] = [newId(), JSON.stringify(groupIds), Date.now()]
    const { url, tokenDigest } = await newLinkToken(origin)
    const invited = 'EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ?3)'
    const results = await this.db.batch<{ expiresAt: number }>([
      this.prepare(`INSERT INTO resources (organization_id, id, kind) SELECT ?1, ?3, 'space' WHERE ${allowed('members.invite', '?1')}
        AND NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND email = ?4 COLLATE NOCASE)
        AND NOT EXISTS (SELECT 1 FROM json_each(?5) chosen WHERE NOT EXISTS (SELECT 1 FROM groups WHERE organization_id = ?1 AND id = chosen.value) OR NOT ${mayEnrol('chosen.value')})`,
      id, email, groups),
      this.prepare(`INSERT INTO memberships (organization_id, id, name, email, created_at) SELECT ?1, id, ?4, ?5, ?6 FROM resources WHERE organization_id = ?1 AND id = ?3`, id, name, email, now),
      personalRoleStatement(this.db, this.scope.organization, id),
      this.prepare(`INSERT INTO group_members (organization_id, member_id, group_id) SELECT ?1, ?3, value FROM json_each(?4) WHERE ${invited}`, id, groups),
      this.audit({ action: 'member.invited', target: id, detail: { name, email } }, { sql: invited, args: [id] }),
      this.audit({ action: 'member.added_to_group', target: id, detail: new AuditSql("json_object('group', joined.id, 'groupName', joined.name)") },
        { from: 'groups joined', sql: `joined.organization_id = ?1 AND joined.id IN (SELECT value FROM json_each(?4)) AND ${invited}`, args: [id, groups] }),
      this.db.prepare(issueInvitationSql('?1', '?2', 'member.organization_id = ?3 AND member.id = ?4')).bind(tokenDigest, now, this.scope.organization, id),
    ])
    const link = results.at(-1)!.results[0]
    if (link) return { member: { id, name, email, status: 'invited', linkExpiresAt: link.expiresAt, groupIds: (await this.member(id))?.groupIds ?? null }, link: { url, expiresAt: link.expiresAt } }
    return await this.prepare('SELECT 1 FROM memberships WHERE organization_id = ?1 AND email = ?3 COLLATE NOCASE', email).first() ? 'email_taken' : null
  }

  /** Issues invited member `id` a new link, replacing the one they had; null when the staff member may not. */
  async renewInvitation(id: string, origin: string): Promise<AccountLink | null> {
    const { url, tokenDigest } = await newLinkToken(origin)
    const [issued] = await this.db.batch<{ expiresAt: number }>([
      this.prepare(issueInvitationSql('?4', '?5', `${memberId} AND ${allowed('members.invite', '?1')} AND ${mayManage('member.id')}`), id, tokenDigest, Date.now()),
      this.audit({ action: 'member.link_issued', target: id, detail: { purpose: 'invitation' } }),
    ])
    return linkOf(url, issued!.results[0])
  }

  /** Withdraws an invitation nobody has used, by deleting the membership, which has nothing of its own yet. */
  withdrawInvitation(id: string) {
    return this.delete(id, 'member.invitation_revoked', `member.status = 'invited' AND ${allowed('members.invite', '?1')} AND ${mayManage('member.id')}`)
  }

  /** Deletes member `id` and all their records here, unless they are the last owner; their account stays. */
  remove(id: string) {
    return this.delete(id, 'member.deleted', `${allowed('members.delete', '?1')} AND ${mayManage('member.id')} AND NOT ${lastOwner('?1', 'member.id')}`)
  }

  private async delete(id: string, action: 'member.invitation_revoked' | 'member.deleted', condition: string) {
    const [recorded] = await this.db.batch<{ id: number }>([
      this.prepare(`UPDATE memberships AS member SET revision = revision + 1 WHERE ${memberId} AND ${condition} RETURNING id`, id),
      // Recorded over the row, while it is still there to name.
      this.audit({ action, target: auditSql('member.id'), detail: nameAndEmail('member') }, { from: 'memberships member', sql: `${memberId} AND changes() = 1`, args: [id] }),
      ...removeSpaces(this.db, 'SELECT ?1 AS organization_id, ?2 AS id WHERE changes() = 1', [this.scope.organization, id]),
    ])
    return recorded!.results.length > 0
  }

  /**
   * Suspends an active member or lets a suspended one back; whether it did. A suspended member's session finds no
   * membership from their next request on, here only: their account and other organizations are not this one's.
   */
  async setSuspended(id: string, suspended: boolean) {
    const [from, to] = suspended ? ['active', 'suspended'] : ['suspended', 'active']
    const [changed] = await this.db.batch([
      this.prepare(`UPDATE memberships AS member SET status = ?5, revision = revision + 1 WHERE ${memberId} AND member.status = ?4
        AND ${allowed('members.suspend', '?1')} AND ${mayManage('member.id')} AND NOT ${lastOwner('?1', 'member.id')} RETURNING id`, id, from, to),
      this.audit({ action: suspended ? 'member.suspended' : 'member.reactivated', target: id }),
    ])
    return changed!.results.length > 0
  }

  /**
   * SQL that is true while staff of this organization may act on the whole account of member row `member`: it belongs
   * nowhere else, and to no operator. A recovery link or an ended session reaches everywhere the account does. A suspended
   * member still signs in, to download their records.
   */
  private readonly accountIsOurs = `member.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM memberships elsewhere WHERE elsewhere.account_id = member.account_id AND elsewhere.organization_id <> ?1)
    AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = member.account_id AND operator = 1)`

  /**
   * Issues a link that recovers the account of member `id`, after removing every way it signs in and ending its sessions
   * when `removeMethods`; null when the staff member may not.
   */
  async recover(id: string, removeMethods: boolean, origin: string): Promise<AccountLink | null> {
    const { url, tokenDigest } = await newLinkToken(origin)
    const recoverable = `FROM memberships member WHERE ${memberId} AND ${this.accountIsOurs} AND ${allowed('members.recover', '?1')} AND ${mayManage('member.id')}`
    const account = '(SELECT account_id FROM memberships WHERE organization_id = ?1 AND id = ?3)'
    const args = [this.scope.organization, this.scope.session, id]
    const removal = removeMethods ? [
      this.audit({ action: 'member.sign_in_methods_removed', target: id }, { sql: `EXISTS (SELECT 1 ${recoverable})`, args: [id] }),
      ...['passkeys', 'auth_identities'].map(table => this.prepare(`DELETE FROM ${table} WHERE account_id = ${account} AND EXISTS (SELECT 1 ${recoverable})`, id)),
      ...endSessions(this.db, account, args, `EXISTS (SELECT 1 ${recoverable})`),
    ] : []
    const results = await this.db.batch<{ expiresAt: number }>([
      ...removal,
      this.prepare(issueRecoverySql('?4', '?5', `account.id = (SELECT member.account_id ${recoverable})`), id, tokenDigest, Date.now()),
      this.audit({ action: 'member.link_issued', target: id, detail: { purpose: 'recovery' } }),
    ])
    return linkOf(url, results[removal.length]!.results[0])
  }

  /** Ends every session of the account of member `id`, their agents' too; whether the staff member may. */
  async endSessions(id: string) {
    const endable = `EXISTS (SELECT 1 FROM memberships member WHERE ${memberId} AND ${this.accountIsOurs} AND ${allowed('members.sessions.revoke', '?1')} AND ${mayManage('member.id')})`
    const [recorded] = await this.db.batch([
      this.prepare(`UPDATE memberships SET revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND ${endable} RETURNING id`, id),
      this.audit({ action: 'member.sessions_ended', target: id }),
      ...endSessions(this.db, '(SELECT account_id FROM memberships WHERE organization_id = ?1 AND id = ?3)', [this.scope.organization, this.scope.session, id], endable),
    ])
    return recorded!.results.length > 0
  }

  /** Why an action on member `id` did nothing: the last owner stays, or only an operator may reach the account; else the member is not theirs to change. */
  async refusal(id: string, action: 'status' | 'account'): Promise<'last_owner' | 'operator_required' | 'not_found' | 'changed'> {
    const row = await this.prepare(`SELECT ${mayManage('member.id')} AS manageable, ${lastOwner('?1', 'member.id')} AS lastOwner, ${this.accountIsOurs} AS ours, member.status
      FROM memberships member WHERE ${memberId} AND ${allowed('members.read', '?1')}`, id).first<{ manageable: number; lastOwner: number; ours: number; status: MembershipStatus }>()
    if (!row) return 'not_found'
    if (action === 'status' && row.lastOwner) return 'last_owner'
    if (!row.manageable) return 'not_found'
    if (action === 'account' && row.status !== 'invited' && !row.ours) return 'operator_required'
    return 'changed'
  }

  /** Disconnects agent `agent` of member `id`; whether the staff member may. */
  endAgent(id: string, agent: string) {
    return new AgentConnections(this.db).end(this.scope, agent, { sql: `agent.member_id = ?4 AND ${allowed('members.sessions.revoke', '?1')} AND ${mayManage('agent.member_id')}`, args: [id] })
  }

  /** The account of member `id`, which the OAuth grants of its agents are kept by, and the agents they connected here. */
  async agentsOf(id: string) {
    const row = await this.prepare(`SELECT member.account_id AS account, (SELECT json_group_array(agent.id) FROM agent_connections agent WHERE agent.organization_id = ?1 AND agent.member_id = member.id) AS agents
      FROM memberships member WHERE member.organization_id = ?1 AND member.id = ?3`, id).first<{ account: string | null; agents: string }>()
    return row?.account ? { account: row.account, agents: JSON.parse(row.agents) as string[] } : null
  }

  /** Whether the member keeps copies of their tutor conversations for review; turning it off clears the copies already kept. */
  async setSaveConversations(save: boolean) {
    const mine = `member_id = ${actingMember}`
    const optedOut = `EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ${actingMember} AND save_conversations = 0)`
    await this.db.batch([
      this.prepare(`UPDATE memberships SET save_conversations = ?3 WHERE organization_id = ?1 AND id = ${actingMember}`, save ? 1 : 0),
      this.prepare(`UPDATE tutor_runs SET content = NULL WHERE organization_id = ?1 AND ${mine} AND content IS NOT NULL AND ${optedOut}`),
      this.prepare(`UPDATE tutor_turns SET steers = NULL WHERE organization_id = ?1 AND steers IS NOT NULL AND ${optedOut}
        AND conversation_id IN (SELECT id FROM tutor_conversations WHERE organization_id = ?1 AND ${mine})`),
    ])
  }
}

const linkOf = (url: string, issued: { expiresAt: number } | undefined): AccountLink | null => issued ? { url, expiresAt: issued.expiresAt } : null
