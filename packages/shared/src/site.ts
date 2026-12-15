import type { AiCapability } from './hosted-ai.ts'
import type { SiteLanguages } from './locales.ts'
import type { SiteLimitValues } from './quotas.ts'

/**
 * Site-wide settings that every visitor needs, signed in or not: the languages, how people sign in and join, the site's
 * AI: the media capabilities the site offers (whatever an account's grants) and how many days it keeps tutor run
 * records (traces and saved run content; conversations are not affected), and the largest file anyone uploads.
 */
export interface HostedSite {
  languages: SiteLanguages
  signIn: SiteSignIn & { providers: SignInProvider[] }
  ai: { capabilities: AiCapability[]; traceRetentionDays: number }
  limits: Pick<SiteLimitValues, 'uploadBytes'>
}

/**
 * Whether a sign-in with a provider identity linked to no account creates an account (`registration`), for an email the
 * provider verified in one of `allowedDomains` (any domain when empty). A registered account starts active, with no
 * permissions of its own. The owner decides it under Site → Sign-in; registration is off until then.
 */
interface SiteSignIn {
  registration: boolean
  allowedDomains: string[]
}
/** What the owner saves under Site → Sign-in: how people join, and the learner group a registered account joins, if any. */
export interface SiteRegistration extends SiteSignIn {
  registrationGroupId: string | null
}
export interface SiteSignInSettings extends SiteRegistration {
  revision: number
  providers: SignInProviderSettings[]
  /** The address each provider's client registers as its redirect URI. */
  redirectUri: string
}
export const siteSignInLimits = { domains: 20 } as const
/** An allowed email domain: a lowercase DNS name such as `example.edu`, with labels of letters, digits and inner hyphens. */
export const emailDomainPattern = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** An external OpenID Connect provider, such as Google or Microsoft, that the site offers for signing in. */
export interface SignInProvider {
  id: string
  /** The name people see, such as `Google`. */
  name: string
}

/**
 * A sign-in provider as the owner manages it under Site → Sign-in. Its client secret is stored encrypted and never
 * returned. `emailsVerified` declares that the provider verifies every email it releases even when its tokens leave
 * `email_verified` out (personal Microsoft accounts); registration only trusts verified emails.
 */
export interface SignInProviderSettings extends SignInProvider {
  issuer: string
  clientId: string
  emailsVerified: boolean
  revision: number
}

/** `PUT /manager/site/sign-in/providers/:id`: a new provider (`revision` null, with its secret) or a change to one. */
export interface SignInProviderInput {
  name: string
  issuer: string
  clientId: string
  /** The client secret; null keeps the stored one when changing a provider. */
  clientSecret: string | null
  emailsVerified: boolean
  revision: number | null
}

/**
 * Providers the owner adds by choosing them, with what the site knows about each; any other OpenID Connect provider,
 * such as one Microsoft organization (`https://login.microsoftonline.com/<tenant-id>/v2.0`), is added by its issuer.
 */
export const signInProviderCatalogue = {
  google: { name: 'Google', issuer: 'https://accounts.google.com', emailsVerified: false },
  microsoft: { name: 'Microsoft', issuer: 'https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0', emailsVerified: true },
} as const satisfies Record<string, Pick<SignInProviderSettings, 'name' | 'issuer' | 'emailsVerified'>>

export const signInProviderLimits = { providers: 8, nameChars: 40, issuerChars: 512, clientIdChars: 512, clientSecretChars: 2048 } as const
