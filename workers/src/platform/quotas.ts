import { learnerQuotaKeys, type GroupQuotas, type LearnerQuotas, type QuotaUse, type SiteLimits, type SiteLimitValues } from '@testready/shared'
import { groupSetting } from './group-settings'
import { read, readAlone } from './reads'
import { saveSiteSetting, settingRowWrite, type SettingEditor } from './site-settings'

/**
 * The site's protective limits and every account's quotas, all in D1 and changed by the owner alone (schema.sql:
 * `site_limits`, `account_quotas`, `group_quotas`). An account's quota is its own, else its learner groups' by the one
 * group rule (`groupSetting`), else the site default; every write a quota bounds checks it in its own SQL.
 */

/** The column of each quota, in `site_limits`, `account_quotas` and `group_quotas` alike. */
const quotaColumns = {
  fileBytes: 'file_bytes', textBytes: 'text_bytes', learnings: 'learnings', boards: 'boards', answerChars: 'answer_chars',
} as const satisfies Record<keyof LearnerQuotas, string>
const limitColumns = {
  uploadBytes: 'upload_bytes', tutorBoardTokens: 'tutor_board_tokens', tutorObjectChars: 'tutor_object_chars',
} as const satisfies Record<keyof SiteLimitValues, string>
type SiteColumn = typeof limitColumns[keyof SiteLimitValues] | typeof quotaColumns[keyof LearnerQuotas]

/** SQL: the site's limit, or its default quota, in `column`. */
export const siteLimit = (column: SiteColumn) => `(SELECT ${column} FROM site_limits WHERE id = 1)`

const personalQuota = (account: string, column: string) => `(SELECT ${column} FROM account_quotas WHERE user_id = ${account})`

/** SQL: account `account`'s (a SQL expression) quota `quota`: its own, else its learner groups', else the site default. */
export const quotaOf = (account: string, quota: keyof LearnerQuotas) => {
  const column = quotaColumns[quota]
  return `COALESCE(${personalQuota(account, column)}, ${groupSetting('group_quotas', column, account)}, ${siteLimit(column)})`
}

/** SQL: `columns` (quota to SQL) as a `LearnerQuotas` JSON object. */
const quotasObject = (value: (quota: keyof LearnerQuotas) => string) => `json_object(${learnerQuotaKeys.map(key => `'${key}', ${value(key)}`).join(', ')})`

/** SQL: the quotas that apply to account `account`, a `LearnerQuotas` in JSON. */
export const accountQuotasJson = (account: string) => quotasObject(quota => quotaOf(account, quota))

/** SQL: account `account`'s own quotas, a `LearnerQuotas` in JSON, or NULL when it has none. */
export const personalQuotasJson = (account: string) =>
  `(SELECT ${quotasObject(quota => quotaColumns[quota])} FROM account_quotas WHERE user_id = ${account})`

/** SQL: where account `account`'s quotas come from (`QuotaSource`). */
export const quotaSource = (account: string) => `CASE WHEN EXISTS (SELECT 1 FROM account_quotas WHERE user_id = ${account}) THEN 'account'
  WHEN ${groupSetting('group_quotas', 'group_id', account)} IS NOT NULL THEN 'group' ELSE 'site' END`

/** SQL: group `group`'s own quotas with their priority, a `GroupQuotas` in JSON, or NULL when it has none. */
export const groupQuotasJson = (group: string) => `(SELECT json_object('priority', priority, ${learnerQuotaKeys.map(key => `'${key}', ${quotaColumns[key]}`).join(', ')})
  FROM group_quotas WHERE group_id = ${group})`

/** The read of the quotas that apply to account `account` (a SQL expression over `args`, which is read once). */
export const quotasRead = (db: D1Database, account: string, args: readonly unknown[]) =>
  read(db.prepare(`WITH quota_account(id) AS (SELECT ${account}) SELECT ${accountQuotasJson('(SELECT id FROM quota_account)')} AS quotas`)
    .bind(...args), ([row]: { quotas: string }[]) => JSON.parse(row!.quotas) as LearnerQuotas)

/** The site's limits and default quotas at their revision, as the owner edits them. */
export const siteLimitsRead = (db: D1Database) => read(db.prepare(`SELECT
    ${Object.entries(limitColumns).map(([key, column]) => `${column} AS ${key}`).join(', ')},
    ${Object.entries(quotaColumns).map(([key, column]) => `${column} AS ${key}`).join(', ')}, revision
  FROM site_limits WHERE id = 1`), ([row]: (SiteLimitValues & LearnerQuotas & { revision: number })[]): SiteLimits => {
  const { uploadBytes, tutorBoardTokens, tutorObjectChars, revision, ...quotas } = row!
  return { limits: { uploadBytes, tutorBoardTokens, tutorObjectChars }, quotas, revision }
})

export const readSiteLimits = (db: D1Database) => readAlone(siteLimitsRead(db))

/** Saves the site's limits and default quotas if `revision` is current and the session belongs to an owner, audited. */
export const updateSiteLimits = (db: D1Database, editor: SettingEditor, { limits, quotas, revision }: SiteLimits) =>
  saveSiteSetting(db, editor, {
    table: 'site_limits', revision, access: 'owner',
    values: {
      ...Object.fromEntries(Object.entries(limitColumns).map(([key, column]) => [column, limits[key as keyof SiteLimitValues]])),
      ...Object.fromEntries(Object.entries(quotaColumns).map(([key, column]) => [column, quotas[key as keyof LearnerQuotas]])),
    },
  }, { action: 'site.limits_updated', target: 'site_limits', detail: { limits, quotas } })

/**
 * SQL over an account (`account`) and the start of the claim window (`windowStart`): the bytes of files the account
 * keeps in R2, which the layer that gathers every kind of them gives (`fileUse` in learning/stored-file-uses.ts); a
 * stored file under `except` (a retry's own key) is left out.
 */
export type FileUse = (account: string, windowStart: string, except?: string) => string

/**
 * SQL over an account (`account`): the bytes of text the account keeps in D1, which the layer that gathers every kind of
 * it gives (`textUse` in learning/text-use.ts).
 */
export type TextUse = (account: string) => string

/**
 * SQL: a one-row table `storage` of what account `account` keeps of a stored kind bounded by `quota` (`used`, SQL), its
 * quota (`quota`), and whether it has room for `bytes` more (`room`): a change that adds nothing always has, so an account
 * past a quota the owner lowered can still remove and shrink what it keeps. All are SQL expressions.
 */
const storageOf = (used: string, quota: 'fileBytes' | 'textBytes', account: string, bytes: string) =>
  `(SELECT used, quota, added <= 0 OR used + added <= quota AS room
    FROM (SELECT ${used} AS used, ${quotaOf(account, quota)} AS quota, ${bytes} AS added)) storage`

/** SQL: the stored files of account `account` (`use`) as a one-row table `storage` with room for `bytes` more (`storageOf`). */
export const fileStorageOf = (use: FileUse, account: string, windowStart: string, bytes: string, except = 'NULL') =>
  storageOf(use(account, windowStart, except), 'fileBytes', account, bytes)

/** SQL: account `account` has room for `bytes` more of stored files (as `fileStorageOf`). */
export const fileStorageRoom = (use: FileUse, account: string, windowStart: string, bytes: string, except = 'NULL') =>
  `(SELECT room FROM ${fileStorageOf(use, account, windowStart, bytes, except)})`

/** SQL: the stored text of account `account` (`use`) as a one-row table `storage` with room for `bytes` more (`storageOf`). */
export const textStorageOf = (use: TextUse, account: string, bytes: string) => storageOf(use(account), 'textBytes', account, bytes)

/** SQL: account `account` has room for `bytes` more of stored text (as `textStorageOf`). */
export const textStorageRoom = (use: TextUse, account: string, bytes: string) => `(SELECT room FROM ${textStorageOf(use, account, bytes)})`

/** A refusal for a quota: its limit and how much is used, from the row of a check. */
export const quotaUse = (row: { used: number; quota: number }): QuotaUse => ({ limit: row.quota, used: row.used })

/** Quotas as their table's columns. */
const columnsOf = (quotas: LearnerQuotas) => Object.fromEntries(learnerQuotaKeys.map(key => [quotaColumns[key], quotas[key]]))
const groupColumnsOf = ({ priority, ...quotas }: GroupQuotas) => ({ priority, ...columnsOf(quotas) })

/**
 * The statements that set account `id`'s own quotas (null removes them) when they still are `expected`, as an owner;
 * audited. The first statement's changes say whether it saved.
 */
export const accountQuotasWrite = (db: D1Database, editor: SettingEditor, id: string, quotas: LearnerQuotas | null, expected: LearnerQuotas | null) =>
  settingRowWrite(db, editor, { table: 'account_quotas', key: 'user_id', id, parent: 'SELECT 1 FROM users WHERE id = ?1', access: 'owner' },
    quotas && columnsOf(quotas), expected && columnsOf(expected), { action: 'site.account_quotas_updated', target: id, detail: { quotas } })

/**
 * The statements that set group `id`'s quotas and priority (null removes them) when they still are `expected`, as an
 * owner; audited. The first statement's changes say whether it saved.
 */
export const groupQuotasWrite = (db: D1Database, editor: SettingEditor, id: string, quotas: GroupQuotas | null, expected: GroupQuotas | null) =>
  settingRowWrite(db, editor, { table: 'group_quotas', key: 'group_id', id, parent: 'SELECT 1 FROM learner_groups WHERE id = ?1', access: 'owner' },
    quotas && groupColumnsOf(quotas), expected && groupColumnsOf(expected), { action: 'site.group_quotas_updated', target: id, detail: { quotas } })
