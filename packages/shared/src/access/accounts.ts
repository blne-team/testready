import { dayMs, hourMs, minuteMs } from '../base/limits.ts'

/** The model an account's AI help runs on: whether it reads images the learner attaches. */
export interface TutorModel {
  acceptsImages: boolean
}

/**
 * How long a one-time link stays claimable: an invitation, which activates an invited account, and a recovery link, which
 * adds a passkey to an active account. Issuing a new link for an account replaces its previous one.
 */
export const accountLinkLimits = { invitationMs: 14 * dayMs, recoveryMs: dayMs } as const

/**
 * How long a browser's session lasts from its sign-in (`browserMs`), and how long a sign-in ceremony may take from its
 * start to its answer (`ceremonyMs`): a passkey challenge, or a sign-in with an external provider.
 */
export const sessionLimits = { browserMs: 8 * hourMs, ceremonyMs: 10 * minuteMs } as const

/** Passkeys per account, label length and sizes of the credential fields submitted during a ceremony. */
export const passkeyLimits = { perAccount: 10, name: 64, encodedChars: 8192, transports: 8, transportChars: 32 } as const

/**
 * The SPA's pages the Worker sends people to: the join page of a one-time link, where a provider sign-in returns, and the
 * consent page of an agent's request to connect. The site's own browser opens the lesson view.
 */
export const accountPages = { join: '/join', signedIn: '/signed-in', connect: '/connect', lessonView: '/lesson-view' } as const

/**
 * The address of one-time link `token` on the site at `origin`: the SPA's join page, with the token in the URL fragment so
 * it never reaches a server log.
 */
export const accountLinkUrl = (origin: string, token: string) => `${origin}/#${accountPages.join}/${token}`

/** The SPA page on the site at `origin` that reports how a provider sign-in ended (`result`) and goes on to route path `to`. */
export const providerReturnUrl = (origin: string, result: ProviderSignInResult, to: string) =>
  `${origin}/#${accountPages.signedIn}?result=${result}&to=${encodeURIComponent(to)}`

/** A one-time link staff hand to a person: the address to open, which carries its token, and when it expires. */
export interface AccountLink {
  url: string
  expiresAt: number
}

/** Whom a one-time link is for, shown before the person claims it: an invitation to an organization, or recovery of an account. */
export type AccountLinkPreview = { name: string } & ({ purpose: 'invitation'; organization: string } | { purpose: 'recovery' })

/** A passkey of the signed-in account, as Settings lists it. */
export interface Passkey {
  id: string
  name: string
  createdAt: number
  lastUsedAt: number | null
  /** Whether the authenticator syncs the passkey to the person's other devices, such as a password manager. */
  backedUp: boolean
}

/**
 * Why a browser starts a provider sign-in: to sign in to the account its identity is linked to, to claim a one-time link
 * with the identity, to link the identity to the account signed in to this browser, or to join an organization that lets
 * people register.
 */
export const providerSignInPurposes = ['sign_in', 'claim', 'link', 'register'] as const
export type ProviderSignInPurpose = typeof providerSignInPurposes[number]

/** `POST /auth/provider/start`: the provider, the purpose (with the link's token to claim one, or the organization to register in), and the page to return to. */
export interface ProviderSignInStart {
  provider: string
  purpose: ProviderSignInPurpose
  token?: string
  organization?: string
  returnTo: string
}

/**
 * How a provider sign-in ended, as `/#/signed-in?result=…&to=…` reports it to the SPA: signed in, joined through a link,
 * registered in an organization, linked in Settings, stopped because the person already belongs to the organization, or refused because the identity is linked to no account, is already linked to another, or the
 * one-time link could no longer be claimed. `failed` covers every other failure, such as a cancelled sign-in.
 */
export const providerSignInResults = ['signed_in', 'joined', 'registered', 'linked', 'already_member', 'not_linked', 'already_linked', 'link_invalid', 'failed'] as const
export type ProviderSignInResult = typeof providerSignInResults[number]

/** The longest page path a provider sign-in returns to. */
export const providerSignInLimits = { returnPathChars: 512 } as const

/** An identity at a sign-in provider linked to the signed-in account, as Settings lists it. */
export interface LinkedIdentity {
  id: string
  /** The id of the provider the site offers for the identity's issuer; null when the site no longer offers one. */
  providerId: string | null
  /** The name of the provider the site offers for the identity's issuer, or the issuer when the site no longer offers it. */
  provider: string
  /** The email the provider gave when the identity was linked, shown to tell identities apart; never used to sign in. */
  email: string | null
  createdAt: number
  lastUsedAt: number | null
}
