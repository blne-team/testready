import { learnerQuotaKeys, type GroupQuotas, type LearnerQuotas, type MemberStorage, type Locale, type OrganizationAuditDetails, type OrganizationSettings, type Permission, type SettingsSection } from '@testready/shared'
import { ScopedRepository } from '../access/repository'
import { allowed, inPerson, learnerRole } from '../access/rule'
import { AuditSql } from '../platform/audit'
import { fileUse } from '../learning/stored-file-uses'
import { textUse } from '../learning/text-use'
import { groupSetting } from '../platform/group-settings'
import { limitColumns, quotaColumns, quotaOf } from '../platform/quotas'
import { claimWindowStart } from '../platform/stored-objects'

type SettingsRow = Record<keyof LearnerQuotas | keyof OrganizationSettings['limits']['limits'], number> &
  { subjects: string; agents: number; agentRoleId: string | null; enabled: string; defaultLocale: Locale; contentLocale: Locale; registration: number; domains: string; groupId: string | null; days: number }
const columns = { ...limitColumns, ...quotaColumns }
/** Quotas as the columns of their tables. */
const quotaValues = (quotas: LearnerQuotas) => Object.fromEntries(learnerQuotaKeys.map(key => [quotaColumns[key], quotas[key]]))

/** Who may change each section, and how it lies in the row. */
const sections: { [S in SettingsSection]: { permission: Permission; action: `settings.${S}_changed`; values: (section: OrganizationSettings[S]) => Record<string, string | number | null> } } = {
  languages: { permission: 'settings.write', action: 'settings.languages_changed',
    values: value => ({ enabled_locales: JSON.stringify(value.enabled), default_locale: value.default, content_locale: value.content }) },
  registration: { permission: 'settings.write', action: 'settings.registration_changed',
    values: value => ({ registration: Number(value.open), allowed_domains: JSON.stringify(value.domains), registration_group_id: value.groupId }) },
  limits: { permission: 'limits.write', action: 'settings.limits_changed',
    values: ({ limits, quotas }) => ({ ...Object.fromEntries(Object.entries(limitColumns).map(([key, column]) => [column, limits[key as keyof typeof limits]])), ...quotaValues(quotas) }) },
  retention: { permission: 'privacy.manage', action: 'settings.retention_changed', values: value => ({ trace_days: value.days }) },
  agents: { permission: 'settings.write', action: 'settings.agents_changed', values: value => ({ agents: Number(value.allowed), agent_role_id: value.roleId }) },
  subjects: { permission: 'settings.write', action: 'settings.subjects_changed', values: value => ({ subjects: JSON.stringify(value) }) },
}
export const settingsPermissions = [...new Set(Object.values(sections).map(section => section.permission))]
export const sectionPermission = (section: SettingsSection) => sections[section].permission

/** The table of members or groups, and who may see row ?3 of it. */
const holders = {
  member: { table: 'memberships', seen: allowed('members.read', '?1') },
  group: { table: 'groups', seen: allowed('groups.read', '?3') },
}

/** An organization's settings, and the quotas of its members and groups. */
export class SettingsRepository extends ScopedRepository {
  /** Every section, for staff who may change any of them. */
  async read(): Promise<OrganizationSettings | null> {
    const row = await this.prepare(`SELECT enabled_locales AS enabled, default_locale AS defaultLocale, content_locale AS contentLocale, registration,
        allowed_domains AS domains, registration_group_id AS groupId, trace_days AS days, subjects, agents, agent_role_id AS agentRoleId, ${Object.entries(columns).map(([key, column]) => `${column} AS ${key}`).join(', ')}
      FROM organization_settings WHERE organization_id = ?1 AND (${settingsPermissions.map(permission => allowed(permission, '?1')).join(' OR ')})`).first<SettingsRow>()
    if (!row) return null
    const { fileBytes, textBytes, learnings, boards, answerChars, uploadBytes, tutorBoardTokens, tutorObjectChars } = row
    return {
      languages: { enabled: JSON.parse(row.enabled), default: row.defaultLocale, content: row.contentLocale },
      registration: { open: row.registration === 1, domains: JSON.parse(row.domains), groupId: row.groupId },
      limits: { limits: { uploadBytes, tutorBoardTokens, tutorObjectChars }, quotas: { fileBytes, textBytes, learnings, boards, answerChars } },
      retention: { days: row.days },
      subjects: JSON.parse(row.subjects),
      agents: { allowed: row.agents === 1, roleId: row.agentRoleId },
    }
  }

  /**
   * Saves section `section` while it still is `expected`; whether it did. People who register join a group of the
   * organization that holds nothing but learner roles. What agents may do at most is a role staff can give, and
   * a person says it.
   */
  async save<S extends SettingsSection>(section: S, value: OrganizationSettings[S], expected: OrganizationSettings[S]) {
    const { permission, action, values } = sections[section]
    const [set, was] = [Object.entries(values(value)), Object.entries(values(expected))]
    const group = section === 'registration' ? (value as OrganizationSettings['registration']).groupId : null
    const role = section === 'agents' ? (value as OrganizationSettings['agents']).roleId : null
    const roleAt = 4 + set.length + was.length
    const [saved] = await this.db.batch([
      this.prepare(`UPDATE organization_settings SET ${set.map(([column], index) => `${column} = ?${index + 4}`).join(', ')}
        WHERE organization_id = ?1 AND ${allowed(permission, '?1')} ${section === 'agents' ? `AND ${inPerson}` : ''} AND ${was.map(([column], index) => `${column} IS ?${index + 4 + set.length}`).join(' AND ')}
          AND (?3 IS NULL OR (EXISTS (SELECT 1 FROM groups WHERE organization_id = ?1 AND id = ?3)
            AND NOT EXISTS (SELECT 1 FROM role_assignments given WHERE given.organization_id = ?1 AND given.principal_id = ?3 AND NOT ${learnerRole('given.role_id')})))
          AND (?${roleAt} IS NULL OR EXISTS (SELECT 1 FROM roles WHERE id = ?${roleAt} AND kind = 'general' AND (organization_id IS NULL OR organization_id = ?1)))
        RETURNING organization_id`, group, ...set.map(([, entry]) => entry), ...was.map(([, entry]) => entry), role),
      this.audit({ action, target: this.scope.organization, detail: new AuditSql<OrganizationAuditDetails[typeof action]>('json(?3)') } as never, { sql: 'changes() > 0', args: [JSON.stringify(value)] }),
    ])
    return saved!.results.length > 0
  }

  /** The quotas of its own that group `id` has, for staff who may set them; null for others. */
  async groupQuotas(id: string): Promise<{ quotas: GroupQuotas | null } | null> {
    const { table, seen } = holders.group
    const row = await this.prepare(`SELECT own.group_id IS NOT NULL AS has, own.priority, ${learnerQuotaKeys.map(key => `own.${quotaColumns[key]} AS ${key}`).join(', ')}
      FROM ${table} holder LEFT JOIN group_quotas own ON own.organization_id = ?1 AND own.group_id = holder.id
      WHERE holder.organization_id = ?1 AND holder.id = ?3 AND ${seen} AND ${allowed('limits.write', '?1')}`, id).first<GroupQuotas & { has: number }>()
    if (!row) return null
    const { has, ...quotas } = row
    return { quotas: has ? quotas : null }
  }

  /** What member `id` may keep and keeps, for staff who may set quotas; null for others. */
  async storage(id: string): Promise<MemberStorage | null> {
    const { seen } = holders.member
    const count = (from: string) => `(SELECT COUNT(*) FROM ${from} WHERE organization_id = ?1 AND ${from === 'boards' ? 'member_id' : 'owner_id'} = ?3)`
    const row = await this.prepare(`SELECT json_object(${learnerQuotaKeys.map(key => `'${key}', ${quotaOf('?3', key)}`).join(', ')}) AS quotas,
        (SELECT json_object(${learnerQuotaKeys.map(key => `'${key}', own.${quotaColumns[key]}`).join(', ')}) FROM member_quotas own WHERE own.organization_id = ?1 AND own.member_id = ?3) AS own,
        ${groupSetting('group_quotas', quotaColumns.boards, '?3')} IS NOT NULL AS grouped,
        json_object('fileBytes', ${fileUse('?3', '?4')}, 'textBytes', ${textUse('?3')}, 'learnings', ${count('learnings')}, 'boards', ${count('boards')}) AS used
      FROM memberships member WHERE member.organization_id = ?1 AND member.id = ?3 AND ${seen} AND ${allowed('limits.write', '?1')}`, id, claimWindowStart())
      .first<{ quotas: string; own: string | null; grouped: number; used: string }>()
    return row && { own: row.own ? JSON.parse(row.own) : null, quotas: JSON.parse(row.quotas), source: row.own ? 'member' : row.grouped ? 'group' : 'organization', used: JSON.parse(row.used) }
  }

  /** Whether there is a member or group `id` that the staff member may see. */
  async hasHolder(of: 'member' | 'group', id: string) {
    const { table, seen } = holders[of]
    return !!await this.prepare(`SELECT 1 FROM ${table} WHERE organization_id = ?1 AND id = ?3 AND ${seen}`, id).first()
  }

  /** Sets the quotas of member or group `id`, or takes them away (null), when they still are `expected`; whether it did. */
  async setQuotas(of: 'member' | 'group', id: string, quotas: LearnerQuotas | GroupQuotas | null, expected: LearnerQuotas | GroupQuotas | null) {
    const [table, key, holder] = [`${of}_quotas`, `${of}_id`, holders[of]]
    const row = (value: LearnerQuotas | GroupQuotas) => ({ ...quotaValues(value), ...'priority' in value && { priority: value.priority } })
    const before = Object.entries(expected ? row(expected) : {})
    const guard = `EXISTS (SELECT 1 FROM ${holder.table} WHERE organization_id = ?1 AND id = ?3) AND ${allowed('limits.write', '?1')} AND ${holder.seen} AND ${expected
      ? `EXISTS (SELECT 1 FROM ${table} WHERE organization_id = ?1 AND ${key} = ?3 AND ${before.map(([column], index) => `${column} = ?${index + 4}`).join(' AND ')})`
      : `NOT EXISTS (SELECT 1 FROM ${table} WHERE organization_id = ?1 AND ${key} = ?3)`}`
    const args = [id, ...before.map(([, value]) => value)]
    const after = Object.entries(quotas ? row(quotas) : {})
    const write = quotas
      ? this.prepare(`INSERT INTO ${table} (organization_id, ${key}, ${after.map(([column]) => column).join(', ')}) SELECT ?1, ?3, ${after.map((_, index) => `?${args.length + 3 + index}`).join(', ')} WHERE ${guard}
          ON CONFLICT (organization_id, ${key}) DO UPDATE SET ${after.map(([column]) => `${column} = excluded.${column}`).join(', ')} RETURNING ${key}`, ...args, ...after.map(([, value]) => value))
      : this.prepare(`DELETE FROM ${table} WHERE organization_id = ?1 AND ${key} = ?3 AND ${guard} RETURNING ${key}`, ...args)
    const [saved] = await this.db.batch([write, this.audit({ action: 'quotas.changed', target: id, detail: { quotas } })])
    return saved!.results.length > 0
  }
}
