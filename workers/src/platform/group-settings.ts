/**
 * The one rule for a setting learner groups give their members, such as the AI group assignment (`ai_group_assignments`)
 * or a group's quotas (`group_quotas`): among the member's groups with a row of the setting's table, the one with the
 * lowest priority applies, ties broken by the lowest group id. A table of such a setting keys its rows by `group_id` and
 * orders them by `priority`.
 */

/** SQL: `column` of the row of `table` that applies to member `member` (a SQL expression) of organization ?1 by the rule; NULL when none does. */
export const groupSetting = (table: 'ai_group_assignments' | 'group_quotas', column: string, member: string) =>
  `(SELECT setting.${column} FROM group_members joined JOIN ${table} setting ON setting.organization_id = ?1 AND setting.group_id = joined.group_id
    WHERE joined.organization_id = ?1 AND joined.member_id = ${member} ORDER BY setting.priority, setting.group_id LIMIT 1)`
