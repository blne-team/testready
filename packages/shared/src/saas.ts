import { speechLimits, type AiCapability, type AiEndpointPolicy, type HostedAiProvider } from './hosted-ai.ts'
import { QuestionType, type Difficulty, type Question } from './types.ts'
import { tutorImageDataLimit } from './tutor-media.ts'
import type { SiteLanguages } from './locales'
import type { PracticeMode } from './practice.ts'

/** Milliseconds in a minute, for limits and terms stated in minutes. */
export const minuteMs = 60_000
export const hourMs = 60 * minuteMs
/** Milliseconds in a day, for day-based limits and retention. */
export const dayMs = 86_400_000
/**
 * Stored files. An upload no saved record names yet is kept for `imageClaimMs` (an image) or `mediaClaimMs` (a document or
 * recording, which takes longer to upload and describe), so its editor can save the record that uses it. A file whose
 * bytes never change under its name may stay in a browser's cache for `cacheSeconds`. A stored image is at most
 * `imageBytes`, as large as an inline tutor image (base64 carries 3 bytes in 4 characters).
 */
export const storedFileLimits = {
  imageBytes: tutorImageDataLimit / 4 * 3, imageClaimMs: 60 * minuteMs, mediaClaimMs: dayMs, cacheSeconds: 7 * dayMs / 1000,
} as const

export interface CatalogVersion {
  slug: string
  version: number
}

export interface CatalogSet extends CatalogVersion {
  requiresAiGrading: boolean
  title: string
  questionCount: number
  collectionTitle: string
  /** Questions of this set whose latest answer by the learner was wrong, which practising mistakes asks. */
  mistakeCount: number
}

export type AccountRole = 'learner' | 'manager' | 'owner'

export const groupManagementPermissions = ['groups.read', 'groups.members.read', 'groups.policy.read', 'groups.write', 'groups.members.write'] as const
export type GroupManagementPermission = typeof groupManagementPermissions[number]
export const collectionManagementPermissions = ['content.read', 'content.write', 'content.publish', 'content.audience.write', 'content.tutor.preview'] as const
export type CollectionManagementPermission = typeof collectionManagementPermissions[number]
export const managerPermissions = [
  'accounts.read', 'accounts.grants.read', 'accounts.status.write', 'accounts.sessions.revoke', 'accounts.invite', 'accounts.recovery.write',
  'groups.create', ...groupManagementPermissions,
  ...collectionManagementPermissions, 'audit.view', 'ai.config.read', 'ai.config.write',
] as const
export type ManagerPermission = typeof managerPermissions[number]
export const managerPermissionPrerequisites: Partial<Record<ManagerPermission, readonly ManagerPermission[]>> = {
  'accounts.grants.read': ['accounts.read'],
  'accounts.status.write': ['accounts.read'],
  'accounts.sessions.revoke': ['accounts.read'],
  'accounts.invite': ['accounts.read'],
  'accounts.recovery.write': ['accounts.read'],
  'groups.create': ['groups.read'],
  'groups.members.read': ['groups.read'],
  'groups.policy.read': ['groups.read'],
  'groups.write': ['groups.read'],
  'groups.members.write': ['groups.read'],
  'content.write': ['content.read'],
  'content.audience.write': ['content.read', 'content.write'],
  'content.publish': ['content.read'],
  'content.tutor.preview': ['content.read', 'content.write'],
  'ai.config.write': ['ai.config.read'],
}

/** Everything an account must hold to use manager permission `permission`: the permission and its prerequisites. */
export function requiredGrants(permission: ManagerPermission): ManagerPermission[] {
  return [permission, ...(managerPermissionPrerequisites[permission] ?? [])]
}

/** The prerequisites the permissions in `grants` need that `grants` lacks; empty when the list may be granted as it is. */
export function missingPrerequisites(grants: readonly string[]): ManagerPermission[] {
  const prerequisites: Partial<Record<string, readonly ManagerPermission[]>> = managerPermissionPrerequisites
  return [...new Set(grants.flatMap(grant => (prerequisites[grant] ?? []).filter(required => !grants.includes(required))))]
}
export interface GroupDelegation {
  groupId: string
  permissions: GroupManagementPermission[]
}
export interface CollectionDelegation {
  collectionId: string
  permissions: CollectionManagementPermission[]
}
export const learnerPermissions = [
  'practice.view', 'practice.submit', 'practice.explain', 'generate.run', 'search.view', 'search.explain',
  'learning.view', 'learning.explain', 'learning.boards', 'learning.create', 'speech.use', 'images.generate',
] as const
export type LearnerPermission = typeof learnerPermissions[number]
export const learningOperations = {
  'learning.read': ['learning.view'],
  /** Create boards and add materials of one's own inside a learning. */
  'learning.boards': ['learning.view', 'learning.boards'],
  /** Create and edit learnings of one's own from a collection one can read. */
  'learning.create': ['learning.view', 'learning.create'],
  'ai.learning_explain': ['learning.view', 'learning.explain'],
  /** Ask the AI to plan the syllabus of one's own learning. */
  'ai.learning_plan': ['learning.view', 'learning.create', 'learning.explain'],
  'practice.read': ['practice.view'],
  'practice.write': ['practice.view', 'practice.submit'],
  'ai.practice_explain': ['practice.view', 'practice.explain'],
  'catalog.search': ['search.view'],
  'ai.explain': ['search.view', 'search.explain'],
  'ai.generate': ['generate.run'],
  'ai.speech': ['speech.use'],
  'ai.image': ['images.generate'],
} as const satisfies Record<string, readonly LearnerPermission[]>
export type LearningOperation = keyof typeof learningOperations
export const accountPermissions = [...managerPermissions, ...learnerPermissions] as const
export type AccountPermission = typeof accountPermissions[number]

/**
 * How much an agent connected through the MCP server may do for the account, within the account's own grants, from least to
 * most: `learning:author` includes `learning:read`. Agents read and propose drafts; only people publish. The levels are also
 * the OAuth scopes agents request, and the person connecting the agent picks one.
 */
export const agentAccessLevels = ['learning:read', 'learning:author'] as const
export type AgentAccess = typeof agentAccessLevels[number]
/**
 * Agent access: `sessionDays` keeps an agent connected without a new sign-in, `connections` caps an account's connected
 * agents, and `accessTokenMinutes` is how long one OAuth access token lasts before the agent refreshes it.
 */
export const agentLimits = { sessionDays: 30, connections: 20, accessTokenMinutes: 60 } as const

/** Whether an agent connected with `access` may use a route open to agents at `required`. */
export const agentMay = (access: AgentAccess, required: AgentAccess) =>
  agentAccessLevels.indexOf(access) >= agentAccessLevels.indexOf(required)

/** An agent the account connected, as Settings lists it. `id` names the connection, not its session. */
export interface AgentConnection {
  id: string
  clientName: string
  redirectHost: string
  access: AgentAccess
  createdAt: number
}

/**
 * `GET /oauth/consent?<the agent's authorization request>`: what the person is asked to allow. `client.name` is the name
 * the agent registered itself with, unverified; access goes to `client.redirectHost`, and `client.loopback` marks an app on
 * the person's own computer. `handle` answers the request once, from this browser.
 */
export interface AgentConsentRequest {
  handle: string
  client: { name: string; redirectHost: string; loopback: boolean }
  requested: AgentAccess
}

/** `POST /oauth/consent`: the person's answer, and the access they chose when allowing. */
export interface AgentConsentDecision {
  handle: string
  decision: 'allow' | 'deny'
  access: AgentAccess
}

/** The answer to a consent decision: where to send the browser, back to the agent. */
export interface AgentConsentOutcome {
  redirectTo: string
}

export interface AccountPreferences {
  /** Save full tutor conversations, including prompts, tool activity and replies, to help improve the tutor. */
  saveAiConversations: boolean
}

export interface HostedAccount {
  id: string
  name: string
  email: string | null
  role: AccountRole
  expiresAt: number
  permissions: AccountPermission[]
  preferences: AccountPreferences
  /** AI capabilities this site has configured, independent of the account's grants. */
  aiCapabilities: AiCapability[]
  /** Days this site keeps tutor run records and saved conversations. */
  aiTraceRetentionDays: number
  groupDelegations?: GroupDelegation[]
  collectionDelegations?: CollectionDelegation[]
}

/** Site-wide settings that every visitor needs, signed in or not: the languages and how people sign in and join. */
export interface HostedSite {
  languages: SiteLanguages
  signIn: SiteSignIn & { providers: SignInProvider[] }
}

/**
 * Whether a sign-in with a provider identity linked to no account creates an account (`registration`), for an email the
 * provider verified in one of `allowedDomains` (any domain when empty). A registered account starts active, with no
 * permissions of its own. The owner decides it under Site → Sign-in; registration is off until then.
 */
export interface SiteSignIn {
  registration: boolean
  allowedDomains: string[]
}
/** What the owner saves under Site → Sign-in: how people join, and the learner group a registered account joins, if any. */
export interface SiteRegistration extends SiteSignIn {
  registrationGroupId: string | null
}
export interface SiteSignInSettings extends SiteRegistration {
  revision: number
  /** The learner groups a registered account can join. */
  groups: Pick<LearnerGroup, 'id' | 'name'>[]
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

/**
 * Why a browser starts a provider sign-in: to sign in to the account its identity is linked to, to claim a one-time link
 * by linking the identity to that link's account, or to link the identity to the account signed in to this browser.
 */
export const providerSignInPurposes = ['sign_in', 'claim', 'link'] as const
export type ProviderSignInPurpose = typeof providerSignInPurposes[number]

/** `POST /auth/provider/start`: the provider, the purpose (with the link's token to claim one), and the page to return to. */
export interface ProviderSignInStart {
  provider: string
  purpose: ProviderSignInPurpose
  token?: string
  returnTo: string
}

/**
 * How a provider sign-in ended, as `/#/signed-in?result=…&to=…` reports it to the SPA: signed in, joined through a link,
 * registered a new account with no permissions, linked in Settings, or refused because the identity is linked to no account, is already linked to another, or the
 * one-time link could no longer be claimed. `failed` covers every other failure, such as a cancelled sign-in.
 */
export const providerSignInResults = ['signed_in', 'joined', 'registered', 'linked', 'not_linked', 'already_linked', 'link_invalid', 'failed'] as const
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

/** The model an account's AI help runs on: whether it reads images the learner attaches. */
export interface TutorModel {
  acceptsImages: boolean
}

/**
 * `GET /auth/session`: the signed-in account, if any, and the site settings the browser applies before sign-in. The
 * account's `tutorModel` is null when no model is assigned to it and the site has no default, so AI help cannot run.
 */
export interface HostedSession {
  account: (HostedAccount & { tutorModel: TutorModel | null }) | null
  site: HostedSite
}

export function hasPermission(account: HostedAccount, permission: AccountPermission) {
  return account.permissions.includes(permission)
}

export function canLearn(account: HostedAccount, operation: LearningOperation) {
  return learningOperations[operation].every(permission => hasPermission(account, permission))
}

export function hasGroupPermission(account: HostedAccount, groupId: string, permission: GroupManagementPermission) {
  const access = account.groupDelegations?.find(grant => grant.groupId === groupId)?.permissions ?? []
  return (hasPermission(account, 'groups.read') && hasPermission(account, permission)) ||
    (access.includes('groups.read') && access.includes(permission))
}

export function canBrowseGroups(account: HostedAccount) {
  return hasPermission(account, 'groups.read') || Boolean(account.groupDelegations?.some(grant => grant.permissions.includes('groups.read')))
}

export function canManageContent(account: HostedAccount, permission: CollectionManagementPermission, collectionId?: string) {
  const required = requiredGrants(permission)
  if (required.every(grant => hasPermission(account, grant))) return true
  return account.collectionDelegations?.some(assignment => (collectionId === undefined || assignment.collectionId === collectionId) &&
    required.every(grant => assignment.permissions.some(permission => permission === grant))) ?? false
}

export function canOpenManagement(account: HostedAccount) {
  return hasPermission(account, 'accounts.read') || canManageContent(account, 'content.read') ||
    hasPermission(account, 'audit.view') || canBrowseGroups(account)
}

/** Manager permissions are held only by managers and, by role, owners, so the permission alone decides. */
export function canReadHostedAiConfig(account: HostedAccount) {
  return hasPermission(account, 'ai.config.read')
}

export function canWriteHostedAiConfig(account: HostedAccount) {
  return canReadHostedAiConfig(account) && hasPermission(account, 'ai.config.write')
}

export const hostedAiReasoningEfforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'none'] as const
export type ReasoningEffort = typeof hostedAiReasoningEfforts[number]
export const hostedAiMaxTokens = 65536
/** Bounds of a model profile's request settings, and of the priority that orders overlapping group assignments. */
export const hostedAiProfileLimits = {
  temperature: { min: 0, max: 2 }, topP: { min: 0.001, max: 1 }, timeoutSeconds: { min: 5, max: 60 }, retries: { min: 0, max: 2 },
  priority: { min: 1, max: 1_000_000 },
} as const
/** The request settings a new model profile starts from, within `hostedAiProfileLimits`. */
export const hostedAiProfileDefaults = { timeoutSeconds: 30, retries: 0 } as const

export interface HostedAiSettings {
  provider: HostedAiProvider
  endpoint: string
  credentialId: string | null
  model: string
  maxTokens: number | null
  temperature: number | null
  topP: number | null
  reasoningEffort: ReasoningEffort | null
  timeoutSeconds: number
  retries: number
}

export interface HostedAiSettingsView {
  defaultProfileId: string | null
  revision: number
  available: boolean
  endpointPolicy: AiEndpointPolicy
  credentials: HostedAiCredential[]
  profiles: HostedAiProfile[]
  groups: HostedAiGroupRoute[]
  /** Tutor tokens each account may use per UTC day; see `aiUsageLimits`. */
  dailyTokens: number
}

export interface HostedAiProfile extends HostedAiSettings {
  id: string
  name: string
  assigned: boolean
}

export interface HostedAiGroupRoute {
  id: string
  name: string
  canAssign: boolean
  profileId: string | null
  priority: number | null
}

export interface HostedAiCredential {
  id: string
  endpoint: string
  name: string
  source: 'deployment' | 'stored'
}

export interface NewHostedAiCredential {
  name: string
  apiKey: string
}

export type HostedAiSettingsInput = HostedAiSettings & { revision: number; newCredential?: NewHostedAiCredential }
export type HostedAiProfileInput = HostedAiSettingsInput & { profileId: string; name: string; makeDefault: boolean }
export type HostedAiGroupRouteInput = Pick<HostedAiGroupRoute, 'profileId' | 'priority'> & { revision: number }
export type HostedAiCredentialRotationInput = { revision: number; apiKey: string }
export type HostedAiUsageInput = { revision: number; dailyTokens: number }
export type HostedAiConnectionInput = Pick<HostedAiSettingsInput, 'provider' | 'endpoint' | 'revision' | 'credentialId' | 'newCredential'>

/**
 * Where an account is in its lifecycle: `invited` until its invitation link is claimed, then `active`, or `suspended` by
 * staff. Only an active account can hold a session.
 */
export const accountStatuses = ['invited', 'active', 'suspended'] as const
export type AccountStatus = typeof accountStatuses[number]

export interface ManagedAccount {
  id: string
  name: string
  email: string | null
  role: AccountRole
  status: AccountStatus
  /** When the account's unclaimed invitation or recovery link expires; null when it has none. */
  linkExpiresAt: number | null
  groupIds: string[] | null
  permissions: AccountPermission[] | null
  accessRevision: number | null
  groupDelegations: GroupDelegation[] | null
  collectionDelegations: CollectionDelegation[] | null
}

export interface LearnerGroup {
  id: string
  name: string
  permissions: LearnerPermission[] | null
  permissionRevision: number | null
  hasAiAssignment: boolean
}

export interface ManagedGroupMember { id: string; name: string; email: string | null; role: AccountRole }

export interface ManagedCollection {
  id: string
  title: string
  audience: 'signed_in' | 'groups'
  groupIds: string[] | null
  revision: number
  status: 'draft' | 'published' | 'archived'
  /** Whether the collection has a published practice set, study material or learning, which publishing it requires. */
  hasPublishedContent: boolean
}

export const draftQuestionTypes = Object.values(QuestionType)
export const draftQuestionLimits = { stem: 1200, option: 300, answer: 1600, analysis: 1600 } as const
/** Choice questions offer between `min` and `max` options, labelled A–H. */
export const draftQuestionChoices = { min: 2, max: 8 } as const
/** The letters that label a choice question's options: `A` for the first, one for each option up to `draftQuestionChoices.max`. */
export const optionLetters: readonly string[] = Array.from({ length: draftQuestionChoices.max }, (_, index) => String.fromCharCode(65 + index))
/** A practice set holds at most `questions` questions, whose stored form is at most `bytes` long. */
export const practiceSetLimits = { title: 150, questions: 1000, bytes: 1_500_000 } as const
export const collectionLimits = { title: 150, audienceGroups: 50 } as const
/** Learner group names, the account directory search, and the exact email or account ID used to enroll a member. */
export const peopleLimits = { groupName: 100, accountSearch: 150, accountLookup: 254, accountName: 120, email: 254, invitationGroups: 50 } as const

/**
 * How long a one-time link stays claimable: an invitation, which activates an invited account, and a recovery link, which
 * adds a passkey to an active account. Issuing a new link for an account replaces its previous one.
 */
export const accountLinkLimits = { invitationMs: 14 * dayMs, recoveryMs: dayMs } as const

/** Passkeys an account can hold, and the length of the label its owner gives each one. */
export const passkeyLimits = { perAccount: 10, name: 64 } as const

/**
 * The address of one-time link `token` on the site at `origin`: the SPA's join page, with the token in the URL fragment so
 * it never reaches a server log.
 */
export const accountLinkUrl = (origin: string, token: string) => `${origin}/#/join/${token}`

/**
 * `POST /manager/accounts/:id/recovery`: a recovery link for an active account, which can first remove every passkey and
 * linked identity of the account (ending its sessions) in the same write, as when a device was lost or taken.
 */
export interface RecoveryRequest {
  removeSignInMethods: boolean
}

/** A one-time link staff hand to a person: the address to open, which carries its token, and when it expires. */
export interface AccountLink {
  url: string
  expiresAt: number
}

/** A person staff invite: their name, an optional contact email, and the groups they join. */
export interface InvitationInput {
  name: string
  email: string | null
  groupIds: string[]
}

/** An invited account and its invitation link, which the response carries only once. */
export interface Invitation {
  account: ManagedAccount
  link: AccountLink
}

/** Whom a one-time link is for, shown before the person claims it: an invitation, or recovery of an active account. */
export interface AccountLinkPreview {
  name: string
  purpose: 'invitation' | 'recovery'
}

/** A passkey of the signed-in account, as Settings lists it. */
export interface Passkey {
  id: string
  name: string
  createdAt: number
  lastUsedAt: number | null
  /** Whether the authenticator syncs the passkey to the person's other devices, such as a password manager. */
  backedUp: boolean
}
export const practiceAnswerLimit = 2000

/**
 * `sourceNameChars` caps the document name a generation request cites, such as an uploaded file name. A question about a
 * lecture slide carries up to `slideContextChars` of the slide's text within its `queryChars`.
 */
export const learningToolLimits = {
  sourceChars: 16000, sourceNameChars: 150, questions: 8, queryChars: 500, slideContextChars: 300,
} as const

/**
 * Page sizes for hosted lists. Export includes up to 1,000 full answers per attempt and needs a smaller page.
 * `practiceSetQuestions` pages the questions of a practice set open in the editor, which loads them all at once.
 */
export const pageLimits = {
  accounts: 25, groupMembers: 25, auditEvents: 50, tutorReports: 20, practiceAttempts: 20, practiceExport: 2, practiceSetQuestions: 50,
} as const

const defaultBodyBytes = 16 * 1024
const canvasBodyBytes = 256 * 1024
/**
 * Largest JSON request body, in bytes, by kind of request. Routes without their own limit use `default`; uploads and
 * recordings have their own limits next to their media contracts. `mcp` is one MCP request: the largest body a tool sends,
 * a lecture's deck, with room for the JSON-RPC envelope. `speech` is the longest text to read aloud in UTF-8, with framing.
 */
export const requestBodyLimits = {
  default: defaultBodyBytes,
  management: 128 * 1024,
  studyMaterial: 1024 * 1024,
  learnerMaterial: 1024 * 1024,
  learning: 64 * 1024,
  canvas: canvasBodyBytes,
  practiceSet: practiceSetLimits.bytes + 64 * 1024,
  tools: 96 * 1024,
  mcp: canvasBodyBytes + defaultBodyBytes,
  speech: speechLimits.textChars * 4 + 1024,
} as const
/**
 * Tutor bounds. `replyTokens` budgets one reply and `drawingReplyTokens` a board reply that also proposes a drawing; a
 * profile's token cap lowers either. `sessionTurns` earlier study-chat turns go with a question, oldest dropped first so
 * that they depend on at most `sessionEvidence` source versions. A continued or reopened conversation may depend on at
 * most `contextCatalog` catalog searches and `contextMaterials` material versions. A search conversation stays open for
 * `contextTtlMs`. A run makes at most `steps` model requests, the last without tools, and a catalog search gives it
 * `searchQuestions` questions. The practice-record tool reads `practiceMistakes` recent mistakes with
 * `mistakeAnalysisChars` of analysis each. The image tool adds up to `imagesPerReply` images, each described in
 * `imageAltChars`. A run's saved content keeps within `storedContentChars`, below D1's row size.
 */
export const tutorLimits = {
  messageChars: 1000, explanationChars: 3000, recentTurns: 2, sessionTurns: 6, sessionEvidence: 48, replyTokens: 1500,
  drawingReplyTokens: 3600, steps: 8, steers: 8, steerChars: 1000, activeMs: 10 * 60_000, stopCheckMs: 1500, storedReplyChars: 30_000, contextCatalog: 15, contextMaterials: 68, contextTtlMs: 30 * 60_000,
  practiceMistakes: 8, mistakeAnalysisChars: 600, imagesPerReply: 2, imagePromptChars: 1000, imageAltChars: 240, searchQuestions: 4,
  storedContentChars: 1_000_000,
} as const
/**
 * Study-material passages in one tutor turn. A reply cites at most `total`: `initial` retrieved before the model runs and
 * `search` for each material search, which ranks `searchCandidates` times as many so each material's best passage can
 * come first. A question can start from up to `assigned` passages of a whole learning's cited sections
 * (`assignedFocused` for a lecture or practice question) and as many of the learner's own materials, and from at most
 * `slide` passages of a slide page in view.
 */
export const tutorPassageLimits = { total: 8, initial: 4, search: 3, searchCandidates: 3, assigned: 4, assignedFocused: 2, slide: 3 } as const

export interface TutorTurn {
  message: string
  steers?: string[]
  explanation: string
}

export interface TutorFollowUp {
  message: string
  turnId: string
}

export interface DraftGenerationInput {
  source: string
  sourceName: string
  typeCounts: Partial<Record<QuestionType, number>>
  difficulty: Difficulty
}

export interface QuestionMatch extends Pick<Question, 'id' | 'type' | 'stem' | 'options'> {
  setTitle: string
  collectionTitle: string
  version: number
}

export interface ResourceDraft {
  id: string
  collectionId: string
  title: string
  questions: Question[]
  revision: number
  publishedRevision: number | null
}

export interface ManagerWorkspace { groups: LearnerGroup[]; collections: ManagedCollection[] }
/** What a change to an account's role, permissions or delegations answers: the access revision the account is now at. */
export interface AccountAccessChange { accessRevision: number }
/** What a change to a group's learner permissions answers: the permission revision the group is now at. */
export interface GroupPolicyChange { permissionRevision: number }
export type ResourceSummary = Omit<ResourceDraft, 'questions'>
export type AccountAction = 'suspend' | 'reactivate' | 'revoke_sessions' | 'grant_manager' | 'remove_manager'

/** How an attempt picked its questions: a practice mode, or an exam's draw. */
export type AttemptMode = PracticeMode | 'exam'

/** The exam an attempt takes, under the terms it started with. */
export interface AttemptExam {
  id: string
  passPercent: number
  /** When the attempt started, in epoch milliseconds. */
  startedAt: number
  /** When the attempt ends by itself, in epoch milliseconds; the Worker refuses answers from then on. */
  deadlineAt: number
  /** When the attempt ended: when it was submitted, or its deadline; null while in progress. */
  finishedAt: number | null
  /** Milliseconds left when the Worker answered, 0 once the attempt is over; count down from it, not the device clock. */
  remainingMs: number
  /** Whether the score reached the pass mark, once the attempt is over; unanswered questions count as wrong. */
  passed: boolean | null
}

/**
 * What an attempt asks from: a practice attempt pins one practice set release; an exam attempt draws from the sets of its
 * exam's sections, with a deadline, and shows no verdicts until it is over.
 */
export type AttemptSource =
  | { mode: PracticeMode; set: CatalogVersion; exam: null }
  | { mode: 'exam'; set: null; exam: AttemptExam }

interface AttemptFields {
  id: string
  /** The practice set's title, or the exam's. */
  title: string
  questionCount: number
  /** Whether a lecture checkpoint started the attempt; a checkpoint finishes only once every question is answered. */
  checkpoint: boolean
  /** An exam attempt is completed once submitted or once its deadline passes. */
  status: 'in_progress' | 'completed'
  position: number
  answered: number
  /** Correct answers; 0 while an exam is in progress, which shows no verdicts. */
  correct: number
  updatedAt: number
  canOpen: boolean
  /** The lecture whose checkpoint started the attempt, while the learner can still open it. */
  lecture: { id: string; learningId: string; title: string } | null
}

export type AttemptSummary = AttemptFields & AttemptSource

/**
 * A graded answer to a practice question or a lecture quiz, with the reference answer and analysis, which are shown only
 * once the learner answers.
 */
export interface QuizResult {
  selected: string
  correct: boolean
  answer: string
  analysis: string
  aiFeedback?: string
}

export interface SavedQuestion {
  position: number
  question: Pick<Question, 'id' | 'type' | 'stem' | 'options' | 'image'>
  /** The learner's answer, null until they give one. */
  selected: string | null
  /**
   * The verdict with the reference answer and analysis: in practice once the question is answered; in an exam once the
   * attempt is over, for unanswered questions too (as wrong).
   */
  feedback: Omit<QuizResult, 'selected'> | null
}

export type SavedAttempt = AttemptSummary & {
  revision: number
  currentQuestion: SavedQuestion | null
  /** Positions the learner has answered, for an exam's question navigator. */
  answeredPositions: number[]
  /** Positions answered wrongly or, in an exam, not at all; known once the attempt is over. */
  missedPositions: number[]
  /** Every answered question of a finished practice attempt; every question of a finished exam. */
  reviewQuestions?: SavedQuestion[]
}

export interface AttemptPage {
  accountId: string
  attempts: AttemptSummary[]
  nextCursor: string | null
}

export interface PracticeExportPage {
  accountId: string
  attempts: (Pick<AttemptFields, 'id' | 'title' | 'questionCount' | 'status' | 'position' | 'updatedAt'> & {
    mode: AttemptMode
    set: CatalogVersion | null
    examId: string | null
    revision: number
    /** `correct` is null while an exam is in progress. */
    answers: { questionId: string; selected: string; correct: 0 | 1 | null }[]
  })[]
  nextCursor: string | null
}

export type AttemptAction =
  | { type: 'answer'; questionId: string; option: string }
  | { type: 'move'; position: number }
  | { type: 'finish' }

export interface AttemptCommand {
  expectedRevision: number
  mutationId: string
  action: AttemptAction
}
