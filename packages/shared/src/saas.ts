import type { AiCapability, AiEndpointPolicy, HostedAiProvider } from './hosted-ai'
import { QuestionType, type Question, type ReasoningEffort } from './types'
import type { SiteLanguages } from './locales'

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
  'learning.view', 'learning.explain', 'personal.use', 'personal.explain', 'speech.use', 'images.generate',
] as const
export type LearnerPermission = typeof learnerPermissions[number]
export const learningOperations = {
  'learning.read': ['learning.view'],
  'personal.use': ['personal.use'],
  'ai.lesson_explain': ['learning.view', 'learning.explain'],
  'ai.personal_explain': ['personal.use', 'personal.explain'],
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

/** `GET /auth/session`: the signed-in account, if any, and the site settings the browser applies before sign-in. */
export interface HostedSession {
  account: HostedAccount | null
  site: HostedSite
}

export function hasPermission(account: HostedAccount, permission: AccountPermission) {
  return account.permissions.includes(permission)
}

export function canLearn(account: HostedAccount, operation: LearningOperation) {
  return learningOperations[operation].every(permission => hasPermission(account, permission))
}

export function canOpenLearning(account: HostedAccount) {
  return canLearn(account, 'learning.read') || canLearn(account, 'personal.use')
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
  const required = [permission, ...(managerPermissionPrerequisites[permission] ?? [])]
  if (required.every(grant => hasPermission(account, grant))) return true
  return account.collectionDelegations?.some(assignment => (collectionId === undefined || assignment.collectionId === collectionId) &&
    required.every(grant => assignment.permissions.some(permission => permission === grant))) ?? false
}

export function canOpenManagement(account: HostedAccount) {
  return hasPermission(account, 'accounts.read') || canManageContent(account, 'content.read') ||
    hasPermission(account, 'audit.view') || canBrowseGroups(account)
}

export function canUseHostedTutor(account: HostedAccount) {
  return canLearn(account, 'ai.explain')
}

export function canReadHostedAiConfig(account: HostedAccount) {
  return (account.role === 'manager' || account.role === 'owner') && hasPermission(account, 'ai.config.read')
}

export function canWriteHostedAiConfig(account: HostedAccount) {
  return canReadHostedAiConfig(account) && hasPermission(account, 'ai.config.write')
}

export const hostedAiReasoningEfforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'none'] as const satisfies readonly ReasoningEffort[]
export const workersAiReasoningEfforts = ['low', 'medium', 'high'] as const
export const hostedAiMaxTokens = 65536

export interface HostedAiSettings {
  provider: HostedAiProvider
  endpoint: string | null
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
  settings: HostedAiSettings
  defaultProfileId: string | null
  revision: number
  available: boolean
  workersAiAvailable: boolean
  workersAiModel: string | null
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
  /** Whether the collection has a published practice set, study material or top-level learning space, which publishing it requires. */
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

/**
 * Largest JSON request body, in bytes, by kind of request. Routes without their own limit use `default`; uploads and
 * recordings have their own limits next to their media contracts.
 */
export const requestBodyLimits = {
  default: 16 * 1024,
  management: 128 * 1024,
  studyMaterial: 1024 * 1024,
  personalSource: 1024 * 1024,
  learning: 64 * 1024,
  personal: 32 * 1024,
  canvas: 256 * 1024,
  practice: 16 * 1024,
  tools: 96 * 1024,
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
  drawingReplyTokens: 3600, storedReplyChars: 30_000, contextCatalog: 15, contextMaterials: 68, contextTtlMs: 30 * 60_000,
  practiceMistakes: 8, mistakeAnalysisChars: 600, modelImages: 4, imagesPerReply: 2, imagePromptChars: 1000,
} as const

export interface TutorTurn {
  message: string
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
}

export interface SavedQuestion {
  position: number
  question: Pick<Question, 'id' | 'type' | 'stem' | 'options'>
  feedback: { selected: string; correct: boolean; answer: string; analysis: string; aiFeedback?: string } | null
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
