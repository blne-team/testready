import { learnerQuotaKeys, type GroupQuotas, type LearnerQuotas, type Locale, type OrganizationAuditDetails, type OrganizationSettings, type Permission, type SettingsSection } from '@testready/shared'
import { ScopedRepository } from '../access/repository'
import { allowed, learnerRole } from '../access/rule'
import { AuditSql } from '../platform/audit'
import { limitColumns, quotaColumns } from '../platform/quotas'

type SettingsRow = Record<keyof LearnerQuotas | keyof OrganizationSettings['limits']['limits'], number> &
  { enabled: string; defaultLocale: Locale; contentLocale: Locale; registration: number; domains: string; groupId: string | null; days: number }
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
        allowed_domains AS domains, registration_group_id AS groupId, trace_days AS days, ${Object.entries(columns).map(([key, column]) => `${column} AS ${key}`).join(', ')}
      FROM organization_settings WHERE organization_id = ?1 AND (${settingsPermissions.map(permission => allowed(permission, '?1')).join(' OR ')})`).first<SettingsRow>()
    if (!row) return null
    const { fileBytes, textBytes, learnings, boards, answerChars, uploadBytes, tutorBoardTokens, tutorObjectChars } = row
    return {
      languages: { enabled: JSON.parse(row.enabled), default: row.defaultLocale, content: row.contentLocale },
      registration: { open: row.registration === 1, domains: JSON.parse(row.domains), groupId: row.groupId },
      limits: { limits: { uploadBytes, tutorBoardTokens, tutorObjectChars }, quotas: { fileBytes, textBytes, learnings, boards, answerChars } },
      retention: { days: row.days },
    }
  }

  /**
   * Saves section `section` while it still is `expected`; whether it did. People who register join a group of the
   * organization that holds nothing but learner roles.
   */
  async save<S extends SettingsSection>(section: S, value: OrganizationSettings[S], expected: OrganizationSettings[S]) {
    const { permission, action, values } = sections[section]
    const [set, was] = [Object.entries(values(value)), Object.entries(values(expected))]
    const group = section === 'registration' ? (value as OrganizationSettings['registration']).groupId : null
    const [saved] = await this.db.batch([
      this.prepare(`UPDATE organization_settings SET ${set.map(([column], index) => `${column} = ?${index + 4}`).join(', ')}
        WHERE organization_id = ?1 AND ${allowed(permission, '?1')} AND ${was.map(([column], index) => `${column} IS ?${index + 4 + set.length}`).join(' AND ')}
          AND (?3 IS NULL OR (EXISTS (SELECT 1 FROM groups WHERE organization_id = ?1 AND id = ?3)
            AND NOT EXISTS (SELECT 1 FROM role_assignments given WHERE given.organization_id = ?1 AND given.principal_id = ?3 AND NOT ${learnerRole('given.role_id')})))
        RETURNING organization_id`, group, ...set.map(([, entry]) => entry), ...was.map(([, entry]) => entry)),
      this.audit({ action, target: this.scope.organization, detail: new AuditSql<OrganizationAuditDetails[typeof action]>('json(?3)') } as never, { sql: 'changes() > 0', args: [JSON.stringify(value)] }),
    ])
    return saved!.results.length > 0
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
