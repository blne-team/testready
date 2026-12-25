import type { PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/browser'
import type { AccountLinkPreview, AccountSignInMethods, AgentConnection, AgentConsentDecision, AgentConsentOutcome, AgentConsentRequest, Passkey } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** A new passkey: the label its owner gives it and the browser's registration of it. */
interface NewPasskey { name: string; credential: RegistrationResponseJSON }

/** How the signed-in person signs in, in every organization, the one-time links that create a passkey, and the agents they connect. */
export const accountApi = {
  /** Whom an invitation or recovery link is for, and the options for the passkey that claims it. */
  link: (token: string, signal: AbortSignal) =>
    hostedRequest<{ link: AccountLinkPreview; options: PublicKeyCredentialCreationOptionsJSON }>('/auth/link', signal, 'POST', { token }),
  /** Claims the link with the new passkey; the Worker then signs this browser in to the account. */
  claimLink: (token: string, passkey: NewPasskey, signal: AbortSignal) =>
    hostedRequest<void>('/auth/link/claim', signal, 'POST', { token, ...passkey }),
  /** The account's passkeys, linked provider identities and connected agents, in one request. */
  signInMethods: (signal: AbortSignal) => hostedRequest<AccountSignInMethods>('/account/sign-in-methods', signal),
  passkeyOptions: (signal: AbortSignal) => hostedRequest<PublicKeyCredentialCreationOptionsJSON>('/account/passkeys/options', signal, 'POST'),
  addPasskey: (passkey: NewPasskey, signal: AbortSignal) => hostedRequest<Passkey>('/account/passkeys', signal, 'POST', passkey),
  renamePasskey: (id: string, name: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/passkeys/${encodeURIComponent(id)}`, signal, 'PATCH', { name }),
  removePasskey: (id: string, signal: AbortSignal) => hostedRequest<void>(`/account/passkeys/${encodeURIComponent(id)}`, signal, 'DELETE'),
  unlinkIdentity: (id: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/identities/${encodeURIComponent(id)}`, signal, 'DELETE'),
  /** What an agent asks for, by the authorization request the connect page was opened with. */
  consent: (query: string, signal: AbortSignal) => hostedRequest<AgentConsentRequest>(`/oauth/consent?${query}`, signal),
  decideConsent: (decision: AgentConsentDecision, signal: AbortSignal) => hostedRequest<AgentConsentOutcome>('/oauth/consent', signal, 'POST', decision),
  disconnectAgent: ({ organization, id }: AgentConnection, signal: AbortSignal) => hostedRequest<void>(`/account/agents/${organization.id}/${id}`, signal, 'DELETE'),
}
