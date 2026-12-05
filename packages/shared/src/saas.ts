import type { AiCapability, AiEndpointPolicy, HostedAiProvider } from './hosted-ai'
import { QuestionType, type Question, type ReasoningEffort } from './types.ts'
import type { SiteLanguages } from './locales'

/** Milliseconds in a day, for day-based limits and retention. */
export const dayMs = 86_400_000

export interface CatalogVersion {
  slug: string
  version: number
}

export interface CatalogSet extends CatalogVersion {
  requiresAiGrading: boolean
  title: string
  questionCount: number
  collectionTitle: string
}

export type AccountRole = 'learner' | 'manager' | 'owner'

export const groupManagementPermissions = ['groups.read', 'groups.members.read', 'groups.policy.read', 'groups.write', 'groups.members.write'] as const
export type GroupManagementPermission = typeof groupManagementPermissions[number]
export const collectionManagementPermissions = ['content.read', 'content.write', 'content.publish', 'content.audience.write', 'content.tutor.preview'] as const
export type CollectionManagementPermission = typeof collectionManagementPermissions[number]
export const managerPermissions = [
  'accounts.read', 'accounts.grants.read', 'accounts.status.write', 'accounts.sessions.revoke',
  'groups.create', ...groupManagementPermissions,
  ...collectionManagementPermissions, 'audit.view', 'ai.config.read', 'ai.config.write',
] as const
export type ManagerPermission = typeof managerPermissions[number]
export const managerPermissionPrerequisites: Partial<Record<ManagerPermission, readonly ManagerPermission[]>> = {
  'accounts.grants.read': ['accounts.read'],
  'accounts.status.write': ['accounts.read'],
  'accounts.sessions.revoke': ['accounts.read'],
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

/** Site-wide presentation settings that every visitor needs, signed in or not. */
export interface HostedSite {
  languages: SiteLanguages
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

export const hostedAiReasoningEfforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'none'] as const satisfies readonly ReasoningEffort[]
export const hostedAiMaxTokens = 65536
/** Bounds of a model profile's request settings, and of the priority that orders overlapping group assignments. */
export const hostedAiProfileLimits = {
  temperature: { min: 0, max: 2 }, topP: { min: 0.001, max: 1 }, timeoutSeconds: { min: 5, max: 60 }, retries: { min: 0, max: 2 },
  priority: { min: 1, max: 1_000_000 },
} as const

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

export interface ManagedAccount {
  id: string
  email: string | null
  role: AccountRole
  disabled: boolean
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

export interface ManagedGroupMember { id: string; email: string | null; role: AccountRole }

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
export const practiceSetLimits = { title: 150, questions: 50 } as const
export const collectionLimits = { title: 150, audienceGroups: 50 } as const
/** Learner group names, the account directory search, and the exact email or account ID used to enroll a member. */
export const peopleLimits = { groupName: 100, accountSearch: 150, accountLookup: 254 } as const
export const practiceAnswerLimit = 2000

/** `sourceNameChars` caps the document name a generation request cites, such as an uploaded file name. */
export const learningToolLimits = { sourceChars: 16000, sourceNameChars: 150, questions: 8, queryChars: 500, sourceFileBytes: 8 * 1024 * 1024 } as const

/** Rows per page of the staff account directory, a group roster, the audit log, tutor reports and practice history. */
export const pageLimits = { accounts: 25, groupMembers: 25, auditEvents: 50, tutorReports: 20, practiceAttempts: 20 } as const

const defaultBodyBytes = 16 * 1024
const canvasBodyBytes = 256 * 1024
/**
 * Largest JSON request body, in bytes, by kind of request. Routes without their own limit use `default`; uploads and
 * recordings have their own limits next to their media contracts. `mcp` is one MCP request: the largest body a tool sends,
 * a lecture's steps, with room for the JSON-RPC envelope.
 */
export const requestBodyLimits = {
  default: defaultBodyBytes,
  management: 128 * 1024,
  studyMaterial: 1024 * 1024,
  learnerMaterial: 1024 * 1024,
  learning: 64 * 1024,
  canvas: canvasBodyBytes,
  practice: 16 * 1024,
  tools: 96 * 1024,
  mcp: canvasBodyBytes + defaultBodyBytes,
} as const
/**
 * Tutor bounds. `replyTokens` budgets one reply and `drawingReplyTokens` a board reply that also proposes a drawing; a
 * profile's token cap lowers either. `sessionTurns` earlier study-chat turns go with a question, oldest dropped first so
 * that they depend on at most `sessionEvidence` source versions. A continued or reopened conversation may depend on at
 * most `contextCatalog` catalog searches and `contextMaterials` material versions. A search conversation stays open for
 * `contextTtlMs`. The practice-record tool reads `practiceMistakes` recent mistakes with `mistakeAnalysisChars` of
 * analysis each. A model may return `modelImages` images with an answer; the image tool adds up to `imagesPerReply`.
 */
export const tutorLimits = {
  messageChars: 1000, explanationChars: 3000, recentTurns: 2, sessionTurns: 6, sessionEvidence: 48, replyTokens: 1500,
  drawingReplyTokens: 3600, steps: 8, steers: 8, steerChars: 1000, activeMs: 10 * 60_000, stopCheckMs: 1500, storedReplyChars: 30_000, contextCatalog: 15, contextMaterials: 68, contextTtlMs: 30 * 60_000,
  practiceMistakes: 8, mistakeAnalysisChars: 600, imagesPerReply: 2, imagePromptChars: 1000,
} as const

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
  difficulty: 'easy' | 'medium' | 'hard'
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
export type ResourceSummary = Omit<ResourceDraft, 'questions'>
export type AccountAction = 'suspend' | 'reactivate' | 'revoke_sessions' | 'grant_manager' | 'remove_manager'

export interface AuditEvent {
  id: number
  actorId: string
  actorEmail: string | null
  /** The connected agent that acted for the account, by the name it had then; null when the person acted. */
  agentName: string | null
  action: string
  targetId: string
  /** The target account's email when the target is an account. */
  targetEmail: string | null
  detail: string | null
  createdAt: number
}

export interface AttemptSummary {
  id: string
  set: Omit<CatalogSet, 'collectionTitle' | 'requiresAiGrading'>
  status: 'in_progress' | 'completed'
  position: number
  answered: number
  correct: number
  updatedAt: number
  canOpen: boolean
  /** The lecture whose checkpoint started the attempt, while the learner can still open it. */
  lecture: { id: string; learningId: string; title: string } | null
}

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
  question: Pick<Question, 'id' | 'type' | 'stem' | 'options'>
  feedback: QuizResult | null
}

export interface SavedAttempt extends AttemptSummary {
  revision: number
  currentQuestion: SavedQuestion | null
  missedPositions: number[]
  reviewQuestions?: SavedQuestion[]
}

export interface AttemptPage {
  accountId: string
  attempts: AttemptSummary[]
  nextCursor: string | null
}

export interface PracticeExportPage {
  accountId: string
  attempts: (AttemptSummary['set'] & Pick<AttemptSummary, 'id' | 'status' | 'position' | 'updatedAt'> & {
    revision: number
    answers: { questionId: string; selected: string; correct: 0 | 1 }[]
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
