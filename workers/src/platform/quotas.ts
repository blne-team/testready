import type { LearnerQuotas, QuotaUse, SiteLimitValues } from '@testready/shared'
import { groupSetting } from './group-settings'

/**
 * An organization's protective limits and its members' quotas (`organization_settings`, `member_quotas`, `group_quotas`). A
 * member's quota is their own, else their groups' by the one group rule (`groupSetting`), else the organization's default;
 * every write a quota bounds checks it in its own SQL.
 */

/** The column of each quota, in `organization_settings`, `member_quotas` and `group_quotas` alike. */
export const quotaColumns = {
  fileBytes: 'file_bytes', textBytes: 'text_bytes', learnings: 'learnings', boards: 'boards', answerChars: 'answer_chars',
} as const satisfies Record<keyof LearnerQuotas, string>
export const limitColumns = {
  uploadBytes: 'upload_bytes', tutorBoardTokens: 'tutor_board_tokens', tutorObjectChars: 'tutor_object_chars',
} as const satisfies Record<keyof SiteLimitValues, string>
type SettingColumn = typeof limitColumns[keyof SiteLimitValues] | typeof quotaColumns[keyof LearnerQuotas]

/** SQL: the organization's limit, or its default quota, in `column`; ?1 is the organization in every statement that uses this file's SQL. */
export const siteLimit = (column: SettingColumn) => `(SELECT ${column} FROM organization_settings WHERE organization_id = ?1)`

const personalQuota = (member: string, column: string) => `(SELECT ${column} FROM member_quotas WHERE organization_id = ?1 AND member_id = ${member})`

/** SQL: member `member`'s (a SQL expression) quota `quota`: their own, else their groups', else the organization's default. */
export const quotaOf = (member: string, quota: keyof LearnerQuotas) => {
  const column = quotaColumns[quota]
  return `COALESCE(${personalQuota(member, column)}, ${groupSetting('group_quotas', column, member)}, ${siteLimit(column)})`
}

/** How much of a board the tutor reads with each question in organization `organization`. */
export async function tutorLimitsOf(db: D1Database, organization: string) {
  return (await db.prepare('SELECT tutor_board_tokens AS tutorBoardTokens, tutor_object_chars AS tutorObjectChars FROM organization_settings WHERE organization_id = ?')
    .bind(organization).first<Pick<SiteLimitValues, 'tutorBoardTokens' | 'tutorObjectChars'>>())!
}

/**
 * SQL over a member (`member`) and the start of the claim window (`windowStart`): the bytes of files the member
 * keeps in R2, which the layer that gathers every kind of them gives (`fileUse` in learning/stored-file-uses.ts); a
 * stored file under `except` (a retry's own key) is left out.
 */
export type FileUse = (member: string, windowStart: string, except?: string) => string

/**
 * SQL over a member (`member`): the bytes of text the member keeps in D1, which the layer that gathers every kind of
 * it gives (`textUse` in learning/text-use.ts).
 */
export type TextUse = (member: string) => string

/**
 * SQL: a one-row table `storage` of what member `member` keeps of a stored kind bounded by `quota` (`used`, SQL), its
 * quota (`quota`), and whether it has room for `bytes` more (`room`): a change that adds nothing always has, so a member
 * past a quota the owner lowered can still remove and shrink what it keeps. All are SQL expressions.
 */
const storageOf = (used: string, quota: 'fileBytes' | 'textBytes', member: string, bytes: string) =>
  `(SELECT used, quota, added <= 0 OR used + added <= quota AS room
    FROM (SELECT ${used} AS used, ${quotaOf(member, quota)} AS quota, ${bytes} AS added)) storage`

/** SQL: the stored files of member `member` (`use`) as a one-row table `storage` with room for `bytes` more (`storageOf`). */
export const fileStorageOf = (use: FileUse, member: string, windowStart: string, bytes: string, except = 'NULL') =>
  storageOf(use(member, windowStart, except), 'fileBytes', member, bytes)

/** SQL: member `member` has room for `bytes` more of stored files (as `fileStorageOf`). */
export const fileStorageRoom = (use: FileUse, member: string, windowStart: string, bytes: string, except = 'NULL') =>
  `(SELECT room FROM ${fileStorageOf(use, member, windowStart, bytes, except)})`

/** SQL: the stored text of member `member` (`use`) as a one-row table `storage` with room for `bytes` more (`storageOf`). */
export const textStorageOf = (use: TextUse, member: string, bytes: string) => storageOf(use(member), 'textBytes', member, bytes)

/** SQL: member `member` has room for `bytes` more of stored text (as `textStorageOf`). */
export const textStorageRoom = (use: TextUse, member: string, bytes: string) => `(SELECT room FROM ${textStorageOf(use, member, bytes)})`

/** A refusal for a quota: its limit and how much is used, from the row of a check. */
export const quotaUse = (row: { used: number; quota: number }): QuotaUse => ({ limit: row.quota, used: row.used })
