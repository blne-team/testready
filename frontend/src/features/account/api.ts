import type { PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/browser'
import type { AccountLinkPreview, AccountSignInMethods, Passkey } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** A new passkey: the label its owner gives it and the browser's registration of it. */
interface NewPasskey { name: string; credential: RegistrationResponseJSON }

/** How the signed-in person signs in, in every organization, and the one-time links that create a passkey. */
export const accountApi = {
  /** Whom an invitation or recovery link is for, and the options for the passkey that claims it. */
  link: (token: string, signal: AbortSignal) =>
    hostedRequest<{ link: AccountLinkPreview; options: PublicKeyCredentialCreationOptionsJSON }>('/auth/link', signal, 'POST', { token }),
  /** Claims the link with the new passkey; the Worker then signs this browser in to the account. */
  claimLink: (token: string, passkey: NewPasskey, signal: AbortSignal) =>
    hostedRequest<void>('/auth/link/claim', signal, 'POST', { token, ...passkey }),
  /** The account's passkeys and linked provider identities, in one request. */
  signInMethods: (signal: AbortSignal) => hostedRequest<AccountSignInMethods>('/account/sign-in-methods', signal),
  passkeyOptions: (signal: AbortSignal) => hostedRequest<PublicKeyCredentialCreationOptionsJSON>('/account/passkeys/options', signal, 'POST'),
  addPasskey: (passkey: NewPasskey, signal: AbortSignal) => hostedRequest<Passkey>('/account/passkeys', signal, 'POST', passkey),
  renamePasskey: (id: string, name: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/passkeys/${encodeURIComponent(id)}`, signal, 'PATCH', { name }),
  removePasskey: (id: string, signal: AbortSignal) => hostedRequest<void>(`/account/passkeys/${encodeURIComponent(id)}`, signal, 'DELETE'),
  unlinkIdentity: (id: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/identities/${encodeURIComponent(id)}`, signal, 'DELETE'),
}
