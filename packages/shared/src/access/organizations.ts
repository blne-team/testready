import { z } from 'zod'
import type { Locale } from '../base/locales.ts'
import type { AccountLink, TutorModel } from './accounts.ts'
import type { AiCapability } from '../settings/hosted-ai.ts'
import type { Permission } from './permissions.ts'
import type { SignInProvider } from './site.ts'
import { invitedAccountFields } from '../content/management.ts'

/**
 * Organizations and the people in them (design/platform/organizations.md). An account is one person's sign-in; a
 * membership is their place in one organization, which holds their name there, their status, roles, groups and records.
 */

const organizationLimits = { name: 120, slug: { min: 2, max: 40 } } as const

/** An organization's part of its address, as in `/#/o/acme`: lowercase letters, digits and inner hyphens. */
const slug = z.string().min(organizationLimits.slug.min).max(organizationLimits.slug.max).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)

/** `POST /platform/organizations`: an operator creates an organization and invites its first owner. */
export const organizationInput = z.strictObject({
  name: z.string().trim().min(1).max(organizationLimits.name),
  slug,
  owner: z.strictObject(invitedAccountFields),
})
export type OrganizationInput = z.infer<typeof organizationInput>

interface OrganizationName { id: string; slug: string; name: string }
/** The organization an operator created, and the link its first owner joins with. */
export interface CreatedOrganization { organization: OrganizationName; ownerLink: AccountLink }

/** `invited` until the person joins with their link; a `suspended` member can only download their own records. */
export const membershipStatuses = ['invited', 'active', 'suspended'] as const
export type MembershipStatus = typeof membershipStatuses[number]

/**
 * `GET /auth/session`: the person signed in to this browser, if any, and the organizations they belong to, with the
 * providers the platform offers for signing in.
 */
export interface AccountSession {
  account: { id: string; name: string; operator: boolean; expiresAt: number } | null
  memberships: { organization: OrganizationName; status: Exclude<MembershipStatus, 'invited'> }[]
  providers: SignInProvider[]
}

export interface OrganizationLanguages { enabled: Locale[]; default: Locale; content: Locale }

/** `GET /auth/organizations/:slug`: what anyone may know of an organization. */
export interface PublicOrganization {
  organization: OrganizationName
  languages: OrganizationLanguages
  /** Whether a sign-in with a provider can join it without an invitation, and from which email domains (any when empty). */
  registration: { open: boolean; domains: string[] }
}

/** `GET /orgs/:organization/session`: what the app reads when it opens an organization. */
export interface OrganizationSession {
  organization: OrganizationName
  member: { id: string; name: string; email: string | null; saveConversations: boolean }
  /** What the member may do across the organization, and what they may do somewhere in it: enough to build the navigation. */
  held: Permission[]
  heldSomewhere: Permission[]
  /** How many people wait for this person to answer their request for access, up to `accessRequestLimits.counted`. */
  accessRequests: number
  languages: OrganizationLanguages
  /** The media the organization's AI provides: spoken narration, transcripts of recordings, drawn images. */
  media: AiCapability[]
  /** What the member's AI help runs on; null when they have no model or no allowance, so nothing that needs one is offered. */
  tutorModel: TutorModel | null
  /** The largest file anyone uploads here. */
  uploadBytes: number
}

/** A member as staff see them. `linkExpiresAt` is when an open invitation ends; `groupIds` is null for staff who may not see members of groups. */
export interface Member {
  id: string
  name: string
  email: string | null
  status: MembershipStatus
  linkExpiresAt: number | null
  groupIds: string[] | null
}

/** An organization as operators list it, with its owners. */
export interface ListedOrganization extends OrganizationName {
  status: 'active' | 'suspended' | 'closing'
  createdAt: number
  members: number
  owners: { name: string; email: string | null; status: MembershipStatus }[]
}

/** `POST /orgs/:organization/members`: a person staff invite, and the groups they join. */
export const memberInvitationInput = z.strictObject({
  ...invitedAccountFields,
  groupIds: z.array(z.uuid()).refine(ids => new Set(ids).size === ids.length),
})
export type MemberInvitationInput = z.infer<typeof memberInvitationInput>
export interface MemberInvitation { member: Member; link: AccountLink }

/** What a new organization starts with, beside the default limits and quotas: how long it keeps tutor traces, and a member's daily tokens. */
export const organizationDefaults = { traceDays: 30, dailyTokens: 200_000 } as const
