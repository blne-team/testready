import type { PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/browser'
import type {
  AccountDataExportPage, AccountLinkPreview, AccountPreferences, AccountSignInMethods, AgentConsentDecision, AgentConsentOutcome,
  AgentConsentRequest, Passkey,
} from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'
import { saveSessionSettings } from '@/app/session'

/** A new passkey: the label its owner gives it and the browser's registration of it. */
interface NewPasskey { name: string; credential: RegistrationResponseJSON }

/**
 * The signed-in account's own preferences, data, passkeys, linked provider identities and agent connections, and the
 * one-time links that create a passkey.
 */
export const accountApi = {
  /** Whom an invitation or recovery link is for, and the options for the passkey that claims it. */
  link: (token: string, signal: AbortSignal) =>
    hostedRequest<{ link: AccountLinkPreview; options: PublicKeyCredentialCreationOptionsJSON }>('/auth/link', signal, 'POST', { token }),
  /** Claims the link with the new passkey; the Worker then signs this browser in to the account. */
  claimLink: (token: string, passkey: NewPasskey, signal: AbortSignal) =>
    hostedRequest<void>('/auth/link/claim', signal, 'POST', { token, ...passkey }),
  /** The account's passkeys, linked provider identities and connected agents, which Settings shows, in one request. */
  signInMethods: (signal: AbortSignal) => hostedRequest<AccountSignInMethods>('/account/sign-in-methods', signal),
  passkeyOptions: (signal: AbortSignal) => hostedRequest<PublicKeyCredentialCreationOptionsJSON>('/account/passkeys/options', signal, 'POST'),
  addPasskey: (passkey: NewPasskey, signal: AbortSignal) => hostedRequest<Passkey>('/account/passkeys', signal, 'POST', passkey),
  renamePasskey: (id: string, name: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/passkeys/${encodeURIComponent(id)}`, signal, 'PATCH', { name }),
  removePasskey: (id: string, signal: AbortSignal) => hostedRequest<void>(`/account/passkeys/${encodeURIComponent(id)}`, signal, 'DELETE'),
  unlinkIdentity: (id: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/identities/${encodeURIComponent(id)}`, signal, 'DELETE'),
  updatePreferences: (preferences: AccountPreferences, signal: AbortSignal) =>
    saveSessionSettings<void>('/account/preferences', signal, 'PUT', preferences),
  /** A page of the account's data export: every record it keeps, of every kind. */
  dataExport: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<AccountDataExportPage>(withQuery('/account/export', { cursor }), signal),
  consent: (query: string, signal: AbortSignal) => hostedRequest<AgentConsentRequest>(`/oauth/consent?${query}`, signal),
  decideConsent: (input: AgentConsentDecision, signal: AbortSignal) =>
    hostedRequest<AgentConsentOutcome>('/oauth/consent', signal, 'POST', input),
  disconnectAgent: (id: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/agents/${encodeURIComponent(id)}`, signal, 'DELETE'),
}
