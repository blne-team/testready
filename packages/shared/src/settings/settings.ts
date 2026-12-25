import { z } from 'zod'
import { aiTraceRetentionLimits } from './hosted-ai.ts'
import { groupPriority } from '../base/limits.ts'
import { courseLimits } from '../content/course.ts'
import { isLocale, supportedLocales, type Locale } from '../base/locales.ts'
import type { Permission } from '../access/permissions.ts'
import { learnerQuotaRanges, siteLimitRanges, type LearnerQuotas, type SiteLimitValues } from './quotas.ts'
import { emailDomainPattern } from '../access/site.ts'

/**
 * An organization's settings (`organization_settings`): each section is saved on its own by whoever may change it, while it
 * still is what they read (`expected`), so nobody overwrites a change they did not see and sections never conflict.
 */

const locale = z.custom<Locale>(isLocale)

/** The interface languages offered, in the order the product lists them, the one visitors start in, and the language of all study content. */
const languages = z.strictObject({
  enabled: z.array(locale).min(1).refine(enabled => new Set(enabled).size === enabled.length)
    .transform(enabled => supportedLocales.map(({ code }) => code).filter(code => enabled.includes(code))),
  default: locale, content: locale,
}).refine(value => value.enabled.includes(value.default))

/** Whether people may join with a sign-in provider and no invitation, from which email domains (any when empty), and the group they join. */
const registration = z.strictObject({
  open: z.boolean(),
  domains: z.array(z.string().trim().toLowerCase().regex(emailDomainPattern))
    .refine(domains => new Set(domains).size === domains.length).transform(domains => [...domains].sort()),
  groupId: z.uuid().nullable(),
})

const ranged = ({ min, max }: { min: number; max: number }) => z.int().min(min).max(max)
const quotasShape = {
  fileBytes: ranged(learnerQuotaRanges.fileBytes), textBytes: ranged(learnerQuotaRanges.textBytes), learnings: ranged(learnerQuotaRanges.learnings),
  boards: ranged(learnerQuotaRanges.boards), answerChars: ranged(learnerQuotaRanges.answerChars),
} satisfies Record<keyof LearnerQuotas, z.ZodType>

/** The largest upload, how much of a board the tutor reads, and the quotas of a member with none of their own or from a group. */
const limits = z.strictObject({
  limits: z.strictObject({
    uploadBytes: ranged(siteLimitRanges.uploadBytes), tutorBoardTokens: ranged(siteLimitRanges.tutorBoardTokens), tutorObjectChars: ranged(siteLimitRanges.tutorObjectChars),
  } satisfies Record<keyof SiteLimitValues, z.ZodType>),
  quotas: z.strictObject(quotasShape),
})

/** How many days tutor traces, and the copies of conversations members let staff review, are kept. */
const retention = z.strictObject({ days: z.int().min(aiTraceRetentionLimits.minDays).max(aiTraceRetentionLimits.maxDays) })

/**
 * Whether members may connect agents, and what one may do at most of what staff do, as a role (null for no such limit).
 * What an agent does as a learner, or in its person's own space, is not limited by it.
 */
const agents = z.strictObject({ allowed: z.boolean(), roleId: z.string().min(1).max(64).nullable() })

/** What the organization's courses are about: a short list in its own words and order, which a course names one of. */
const subjects = z.array(z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(courseLimits.subjectName) })).max(courseLimits.subjects)
  .refine(list => new Set(list.map(({ id }) => id)).size === list.length && new Set(list.map(({ name }) => name.toLowerCase())).size === list.length)

/** `PUT …/settings/:section`: the section, and what it was when staff read it. */
const section = <T extends z.ZodType>(schema: T) => z.strictObject({ value: schema, expected: schema })
export const settingsInputs = { languages: section(languages), registration: section(registration), limits: section(limits), retention: section(retention), subjects: section(subjects), agents: section(agents) }
export type SettingsSection = keyof typeof settingsInputs
/** What changes each section, held for the whole organization. */
export const settingsPermissions = {
  languages: 'settings.write', registration: 'settings.write', limits: 'limits.write', retention: 'privacy.manage', subjects: 'settings.write', agents: 'settings.write',
} as const satisfies Record<SettingsSection, Permission>
export type OrganizationSettings = { [S in SettingsSection]: z.output<typeof settingsInputs[S]>['value'] }

/** `PUT …/quotas/members/:id` and `…/quotas/groups/:id`: quotas of their own, or null for none, guarded by those staff read. */
export const memberQuotasInput = z.strictObject({ quotas: z.strictObject(quotasShape).nullable(), expected: z.strictObject(quotasShape).nullable() })
const groupQuotas = z.strictObject({ ...quotasShape, priority: ranged(groupPriority) })
export const groupQuotasInput = z.strictObject({ quotas: groupQuotas.nullable(), expected: groupQuotas.nullable() })
