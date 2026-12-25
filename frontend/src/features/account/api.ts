import type { PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/browser'
import type { AccountLinkPreview, AccountSignInMethods, AgentConnection, AgentConsentDecision, AgentConsentOutcome, AgentConsentRequest, AgentPlaces, AgentRole, AgentRolesInput, MemberExportPage, Passkey, Role } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/requests/http'

/** The roles of an agent as they are saved. */
export const rolesInput = (roles: AgentRole[] | null): AgentRolesInput => roles && roles.map(({ scope, roleId, expiresAt }) => ({ scope: scope.id, role: roleId, expiresAt }))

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
  /** Where the person may let an agent work in an organization, and the roles they may give it at one of these places. */
  agentPlaces: (organization: string, cursor: string | null, signal: AbortSignal) => hostedRequest<AgentPlaces>(withQuery(`/account/agent-places/${organization}`, { cursor }), signal),
  agentRoles: (organization: string, place: string, signal: AbortSignal) => hostedRequest<{ roles: Pick<Role, 'id' | 'name' | 'permissions'>[] }>(`/account/agent-places/${organization}/${place}`, signal),
  setAgentRoles: ({ organization, id }: AgentConnection, roles: AgentRole[] | null, signal: AbortSignal) =>
    hostedRequest<void>(`/account/agents/${organization.id}/${id}/roles`, signal, 'PUT', { roles: rolesInput(roles) }),
  /** A page of everything the person has in an organization. */
  ownData: (organization: string, cursor: string | null, signal: AbortSignal) => hostedRequest<MemberExportPage>(withQuery(`/orgs/${organization}/export`, { cursor }), signal),
  disconnectAgent: ({ organization, id }: AgentConnection, signal: AbortSignal) => hostedRequest<void>(`/account/agents/${organization.id}/${id}`, signal, 'DELETE'),
}
