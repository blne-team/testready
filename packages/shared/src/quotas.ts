import { boardObjectLimits } from './board-object.ts'
import { itemLimits } from './item.ts'
import { d1Limits, gibibyte, mebibyte, workerLimits } from './limits.ts'
import { materialFileLimits } from './material.ts'

/**
 * Protective limits: what keeps one account, or every account together, from costing the site more than its owner
 * decides. The values live in D1 (schema.sql seeds them with the defaults named here) and only the site's owner changes
 * them in the manager workspace: the site's own limits under Site → Limits, and each account's quotas there as the site
 * default, on a learner group, or on the account itself in Users.
 */

/**
 * What one account may keep and send. Its stored content is bounded where it is kept: `fileBytes` of files in R2 (the
 * originals of their own materials, the images on their boards and the files in the lectures of their own learnings), and
 * `textBytes` of text in D1 that grows with what they add (their own materials' sections, their boards' items and the
 * lesson pages of their own learnings, each counted once as the learner wrote it, in UTF-8). Then `learnings` of their
 * own, `boards` of their own in each learning (a lecture's board does not count), and `answerChars`, the longest written
 * answer their model grades. An account's quotas are its own when set in Users, else those of the learner group with the
 * lowest priority among its groups that has quotas (ties broken by the lowest group id, the rule of the AI allowance),
 * else the site default.
 */
export interface LearnerQuotas {
  fileBytes: number
  textBytes: number
  learnings: number
  boards: number
  answerChars: number
}
export const learnerQuotaKeys = ['fileBytes', 'textBytes', 'learnings', 'boards', 'answerChars'] as const satisfies readonly (keyof LearnerQuotas)[]


/**
 * The quotas a new site starts with as its default: the counts the site kept before they were settings; 256 MiB of files,
 * about ten originals of the largest size a new site takes; and 4 MiB of text. A D1 database holds 500 MB on the Free
 * plan, which production runs on, with the site's own content and every learner's in it, and D1 keeps more than the text
 * a learner writes: a material's text again as its searchable passages and their index, a lesson again as what its
 * learning publishes. At 4 MiB, forty learners who each fill their quota keep 160 MiB of text, which leaves the site's
 * content room even with those copies; 4 MiB is still a few textbooks of text, or thousands of pen strokes.
 */
export const learnerQuotaDefaults = {
  fileBytes: 256 * mebibyte, textBytes: 4 * mebibyte, learnings: 20, boards: 50, answerChars: 2000,
} as const satisfies LearnerQuotas

/**
 * The range of each quota the owner may set; 0 keeps an account from adding any. Text is at most a whole D1 database
 * (`d1Limits.databaseBytes`); a written answer at most `itemLimits.responseChars`, the longest answer any request carries.
 */
export const learnerQuotaRanges = {
  fileBytes: { min: 0, max: 1024 * gibibyte },
  textBytes: { min: 0, max: d1Limits.databaseBytes },
  learnings: { min: 0, max: 10_000 },
  boards: { min: 0, max: 10_000 },
  answerChars: { min: 1, max: itemLimits.responseChars },
} as const satisfies Record<keyof LearnerQuotas, { min: number; max: number }>

/** Where an account's quotas come from: its own, its learner group's, or the site default. */
type QuotaSource = 'account' | 'group' | 'site'

/**
 * An account's quotas as Users shows them to the owner: its own (`personal`, null when it follows its group or the site),
 * the ones that apply (`effective`) and where they come from, and the bytes of files and of text it keeps now.
 */
export interface AccountQuotas {
  personal: LearnerQuotas | null
  effective: LearnerQuotas
  source: QuotaSource
  fileUsed: number
  textUsed: number
}

/** `PUT /manager/quotas/accounts/:id`: the account's own quotas (null removes them), guarded by the ones the owner read. */
export interface AccountQuotasInput {
  quotas: LearnerQuotas | null
  expected: LearnerQuotas | null
}

/** A learner group's quotas, with its priority among the groups of an account in several. */
export type GroupQuotas = LearnerQuotas & { priority: number }

/** `PUT /manager/quotas/groups/:id`: the group's quotas (null removes them), guarded by the ones the owner read. */
export interface GroupQuotasInput {
  quotas: GroupQuotas | null
  expected: GroupQuotas | null
}

/**
 * The site's own limits: `uploadBytes`, the largest file anyone uploads (a material's original, an image on a board or a
 * question, or a lecture's image or animation), as R2 storage costs; and how much of a board the tutor reads with each question:
 * `tutorBoardTokens` of the board's items (the selection first, then the items nearest what the learner looks at; the
 * tokens estimated as `aiUsageEstimate` does), each with at most `tutorObjectChars` of its words. The budget is the site's,
 * not the model's context: what a question reads is CPU time on the Worker (the Free plan gives a request 10 ms) as much
 * as tokens.
 */
export interface SiteLimitValues {
  uploadBytes: number
  tutorBoardTokens: number
  tutorObjectChars: number
}

/**
 * The site's limits as Site → Limits edits them: its own and the default quotas of every account, at their revision;
 * `PUT /manager/site/limits` saves them at the revision the owner read.
 */
export interface SiteLimits {
  limits: SiteLimitValues
  quotas: LearnerQuotas
  revision: number
}

/** The site's limits a new site starts with: the largest original it took before this was a setting, and the tutor's reading. */
export const siteLimitDefaults = { uploadBytes: 24 * mebibyte, tutorBoardTokens: 8000, tutorObjectChars: 600 } as const satisfies SiteLimitValues

/**
 * The range of each site limit. An upload in R2 multipart parts takes at most R2's 10,000 parts of
 * `materialFileLimits.partBytes`; an image is one request, so it is also within `workerLimits.requestBytes`. The tutor
 * reads at most an object's words (`boardObjectLimits.textChars`).
 */
export const siteLimitRanges = {
  uploadBytes: { min: mebibyte, max: materialFileLimits.partBytes * materialFileLimits.maxParts },
  tutorBoardTokens: { min: 500, max: 200_000 },
  tutorObjectChars: { min: 50, max: boardObjectLimits.textChars },
} as const satisfies Record<keyof SiteLimitValues, { min: number; max: number }>

/** The largest file anyone uploads in one request (an image, a lecture's animation): the site's upload limit, within one request's body. */
export const wholeUploadBytes = (uploadBytes: number) => Math.min(uploadBytes, workerLimits.requestBytes)

/** What a request that would take an account past a quota answers with its error: the quota, and how much is used. */
export interface QuotaUse {
  limit: number
  used: number
}
