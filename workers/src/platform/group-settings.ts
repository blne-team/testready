/**
 * The one rule for a setting learner groups give their members, such as the AI group assignment (`hosted_ai_group_routes`)
 * or a group's quotas (`group_quotas`): among the account's groups with a row of the setting's table, the one with the
 * lowest priority applies, ties broken by the lowest group id. A table of such a setting keys its rows by `group_id` and
 * orders them by `priority`.
 */

/** SQL: `column` of the row of `table` that applies to account `account` (a SQL expression) by the rule; NULL when none does. */
export const groupSetting = (table: 'hosted_ai_group_routes' | 'group_quotas', column: string, account: string) =>
  `(SELECT setting.${column} FROM group_members member JOIN ${table} setting ON setting.group_id = member.group_id
    WHERE member.user_id = ${account} ORDER BY setting.priority, setting.group_id LIMIT 1)`
