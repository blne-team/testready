/** An allowed email domain: a lowercase DNS name such as `example.edu`, with labels of letters, digits and inner hyphens. */
export const emailDomainPattern = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** An external OpenID Connect provider, such as Google or Microsoft, that the site offers for signing in. */
export interface SignInProvider {
  id: string
  /** The name people see, such as `Google`. */
  name: string
}

/**
 * A sign-in provider as the owner manages it under the platform's sign-in. Its client secret is stored encrypted and never
 * returned. `emailsVerified` declares that the provider verifies every email it releases even when its tokens leave
 * `email_verified` out (personal Microsoft accounts); registration only trusts verified emails.
 */
export interface SignInProviderSettings extends SignInProvider {
  issuer: string
  clientId: string
  emailsVerified: boolean
  revision: number
}

/** `PUT …/sign-in-providers/:id`: a new provider (`revision` null, with its secret) or a change to one. */
export interface SignInProviderInput {
  name: string
  issuer: string
  clientId: string
  /** The client secret; null keeps the stored one when changing a provider. */
  clientSecret: string | null
  emailsVerified: boolean
  revision: number | null
}

export const signInProviderLimits = { providers: 8, nameChars: 40, issuerChars: 512, clientIdChars: 512, clientSecretChars: 2048 } as const
