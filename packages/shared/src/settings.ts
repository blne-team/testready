import { z } from 'zod'
import { aiTraceRetentionLimits } from './hosted-ai.ts'
import { isLocale, supportedLocales, type Locale } from './locales.ts'
import { learnerQuotaRanges, siteLimitRanges, type LearnerQuotas, type SiteLimitValues } from './quotas.ts'
import { emailDomainPattern, siteSignInLimits } from './site.ts'

/**
 * An organization's settings, kept in one row with one revision (`organization_settings`): each section is saved on its
 * own, at the revision staff read, by whoever may change that section.
 */

const revision = z.number().int().min(0)
const locale = z.custom<Locale>(isLocale)

/** The interface languages offered, in the order the product lists them, the one visitors start in, and the language of all study content. */
export const languagesInput = z.strictObject({
  enabled: z.array(locale).min(1).refine(enabled => new Set(enabled).size === enabled.length)
    .transform(enabled => supportedLocales.map(({ code }) => code).filter(code => enabled.includes(code))),
  default: locale, content: locale, revision,
}).refine(value => value.enabled.includes(value.default))

/** Whether people may join with a sign-in provider and no invitation, from which email domains (any when empty), and the group they join. */
export const registrationInput = z.strictObject({
  open: z.boolean(),
  domains: z.array(z.string().trim().toLowerCase().regex(emailDomainPattern)).max(siteSignInLimits.domains)
    .refine(domains => new Set(domains).size === domains.length).transform(domains => [...domains].sort()),
  groupId: z.uuid().nullable(), revision,
})

const ranged = ({ min, max }: { min: number; max: number }) => z.int().min(min).max(max)
const quotasShape = {
  fileBytes: ranged(learnerQuotaRanges.fileBytes), textBytes: ranged(learnerQuotaRanges.textBytes), learnings: ranged(learnerQuotaRanges.learnings),
  boards: ranged(learnerQuotaRanges.boards), answerChars: ranged(learnerQuotaRanges.answerChars),
} satisfies Record<keyof LearnerQuotas, z.ZodType>

/** The largest upload, how much of a board the tutor reads, and the quotas of a member with none of their own or from a group. */
export const limitsInput = z.strictObject({
  limits: z.strictObject({
    uploadBytes: ranged(siteLimitRanges.uploadBytes), tutorBoardTokens: ranged(siteLimitRanges.tutorBoardTokens), tutorObjectChars: ranged(siteLimitRanges.tutorObjectChars),
  } satisfies Record<keyof SiteLimitValues, z.ZodType>),
  quotas: z.strictObject(quotasShape), revision,
})

/** How many days tutor traces, and the copies of conversations members let staff review, are kept. */
export const retentionInput = z.strictObject({ days: z.int().min(aiTraceRetentionLimits.minDays).max(aiTraceRetentionLimits.maxDays), revision })

type Saved<T extends z.ZodType> = Omit<z.output<T>, 'revision'>
export interface OrganizationSettings {
  languages: Saved<typeof languagesInput>
  registration: Saved<typeof registrationInput>
  limits: Saved<typeof limitsInput>
  retention: Saved<typeof retentionInput>
  revision: number
}

/** The lowest number among a member's groups wins. */
const priority = z.int().min(0).max(1_000_000)
/** `PUT …/quotas/members/:id` and `…/quotas/groups/:id`: quotas of their own, or null for none, guarded by those staff read. */
export const memberQuotasInput = z.strictObject({ quotas: z.strictObject(quotasShape).nullable(), expected: z.strictObject(quotasShape).nullable() })
const groupQuotas = z.strictObject({ ...quotasShape, priority })
export const groupQuotasInput = z.strictObject({ quotas: groupQuotas.nullable(), expected: groupQuotas.nullable() })
