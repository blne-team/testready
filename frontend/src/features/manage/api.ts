import type {
  AccountAccessChange, AccountAiAllowance, AccountAiAllowanceInput, AccountQuotas, AccountQuotasInput, GroupQuotas, GroupQuotasInput, AccountAction, AccountLink, AccountStatus, Invitation, InvitationInput, AccountPermission, AuditLogPage, CollectionManagementPermission, GroupManagementPermission, GroupPolicyChange,
  CollectionPreview, PreviewChoicePage, PreviewItemKind, SelectedPreviewChoice,
  LearnerGroup, LearnerPermission, ExamDraft, ExamInput, ExamSetChoice, ExamSummary, ManagedAccount, ManagedCollection, ManagedGroupMember,
  ManagerWorkspace, RecoveryRequest, PracticeSetPage, PracticeSetSummary, SavedExam, ManagedMaterial, MaterialBank, MaterialContent, MaterialDraft, MaterialSave,
} from '@testready/shared'
import { hostedRequest, putStoredFile, withQuery } from '@/app/http'
import { saveSessionSettings } from '@/app/session'
import { readMaterial, sectionWriter } from '@/app/materials'

export type CollectionForm = Pick<ManagedCollection, 'id' | 'title' | 'audience' | 'groupIds'> & { revision: number | null }
export type MaterialForm = MaterialContent & Pick<ManagedMaterial, 'id' | 'collectionId' | 'publishedRevision'> & { revision: number | null }


const request = <T>(path: string, signal: AbortSignal, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager${path}`, signal, method, body)

/** The manager workspace's requests; each takes the signal that cancels it last. */
export const managerApi = {
  workspace: (signal: AbortSignal) => request<ManagerWorkspace>('/workspace', signal),
  groups: (cursor: string | null, id: string | null, signal: AbortSignal) =>
    request<{ groups: LearnerGroup[]; nextCursor: string | null }>(withQuery('/groups', { cursor, id }), signal),
  collections: (cursor: string | null, id: string | null, signal: AbortSignal) =>
    request<{ collections: ManagedCollection[]; nextCursor: string | null }>(withQuery('/collections', { cursor, id }), signal),
  /** A page of the audit log, newest first, after the page whose `nextCursor` is `cursor` (null for the latest). */
  audit: (cursor: string | null, signal: AbortSignal) => request<AuditLogPage>(withQuery('/audit', { cursor }), signal),
  accounts: (q: string, status: AccountStatus | undefined, cursor: string | null, signal: AbortSignal) =>
    request<{ accounts: ManagedAccount[]; nextCursor: string | null }>(withQuery('/accounts', { q, status, cursor }), signal),
  invite: (input: InvitationInput, signal: AbortSignal) => request<Invitation>('/accounts', signal, 'POST', input),
  /** A new invitation link for an invited account, which replaces its previous link. */
  invitationLink: (id: string, signal: AbortSignal) => request<AccountLink>(`/accounts/${encodeURIComponent(id)}/invitation`, signal, 'POST'),
  /**
   * A recovery link for an active account, which replaces its previous link; with `removeSignInMethods`, the same write
   * first removes every passkey and linked identity of the account and ends its sessions.
   */
  recoveryLink: (id: string, input: RecoveryRequest, signal: AbortSignal) => request<AccountLink>(`/accounts/${encodeURIComponent(id)}/recovery`, signal, 'POST', input),
  revokeInvitation: (id: string, signal: AbortSignal) => request<void>(`/accounts/${encodeURIComponent(id)}/invitation`, signal, 'DELETE'),
  createGroup: (id: string, name: string, signal: AbortSignal) => request<void>(`/groups/${encodeURIComponent(id)}`, signal, 'PUT', { name }),
  renameGroup: (id: string, expectedName: string, name: string, signal: AbortSignal) => request<void>(`/groups/${encodeURIComponent(id)}`, signal, 'PATCH', { expectedName, name }),
  deleteGroup: (id: string, signal: AbortSignal) => request<void>(`/groups/${encodeURIComponent(id)}`, signal, 'DELETE'),
  members: (id: string, cursor: string | null, signal: AbortSignal) =>
    request<{ members: ManagedGroupMember[]; nextCursor: string | null }>(withQuery(`/groups/${encodeURIComponent(id)}/members`, { cursor }), signal),
  enroll: (id: string, account: string, signal: AbortSignal) => request<void>(`/groups/${encodeURIComponent(id)}/members`, signal, 'POST', { account }),
  delegateGroup: (id: string, groupId: string, permissions: GroupManagementPermission[], revision: number, signal: AbortSignal) =>
    request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/group-delegations/${encodeURIComponent(groupId)}`, signal, 'PUT', { permissions, revision }),
  delegateCollection: (id: string, collectionId: string, permissions: CollectionManagementPermission[], revision: number, signal: AbortSignal) =>
    request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/collection-delegations/${encodeURIComponent(collectionId)}`, signal, 'PUT', { permissions, revision }),
  groupPermissions: (id: string, permissions: LearnerPermission[], revision: number, signal: AbortSignal) =>
    saveSessionSettings<GroupPolicyChange>(`/manager/groups/${encodeURIComponent(id)}/permissions`, signal, 'PUT', { permissions, revision }),
  removeMember: (groupId: string, userId: string, signal: AbortSignal) => request<void>(`/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`, signal, 'DELETE'),
  accountControl: (id: string, action: Extract<AccountAction, 'suspend' | 'reactivate' | 'revoke_sessions'>, signal: AbortSignal) =>
    action === 'revoke_sessions' ? request<void>(`/accounts/${encodeURIComponent(id)}/sessions`, signal, 'DELETE')
      : request<void>(`/accounts/${encodeURIComponent(id)}/status`, signal, 'PUT', { suspended: action === 'suspend' }),
  accountRole: (id: string, action: Extract<AccountAction, 'grant_manager' | 'remove_manager'>, revision: number, signal: AbortSignal) =>
    request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/role`, signal, 'PUT', { role: action === 'grant_manager' ? 'manager' : 'learner', revision }),
  deleteAccount: (id: string, signal: AbortSignal) => request<void>(`/accounts/${encodeURIComponent(id)}`, signal, 'DELETE'),
  /** Sets the account's own daily tutor allowance, or removes it with null, if it still is `expected`. */
  aiAllowance: (id: string, input: AccountAiAllowanceInput, signal: AbortSignal) =>
    saveSessionSettings<AccountAiAllowance>(`/manager/ai/accounts/${encodeURIComponent(id)}`, signal, 'PUT', input),
  accountQuotas: (id: string, input: AccountQuotasInput, signal: AbortSignal) =>
    saveSessionSettings<AccountQuotas>(`/manager/quotas/accounts/${encodeURIComponent(id)}`, signal, 'PUT', input),
  groupQuotas: (id: string, input: GroupQuotasInput, signal: AbortSignal) =>
    saveSessionSettings<{ quotas: GroupQuotas | null }>(`/manager/quotas/groups/${encodeURIComponent(id)}`, signal, 'PUT', input),
  permissions: (id: string, permissions: AccountPermission[], revision: number, signal: AbortSignal) =>
    request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/permissions`, signal, 'PUT', { permissions, revision }),
  collection: ({ id, title, audience, groupIds, revision }: CollectionForm, signal: AbortSignal) =>
    request<{ collection: ManagedCollection }>(`/collections/${encodeURIComponent(id)}`, signal, 'PUT', { title, audience, groupIds, revision }),
  collectionStatus: (id: string, revision: number, action: 'publish' | 'archive', signal: AbortSignal) =>
    request<{ collection: ManagedCollection }>(`/collections/${encodeURIComponent(id)}`, signal, 'PATCH', { revision, action }),
  /** The collection's free preview and labels for the saved items. */
  collectionPreview: (id: string, signal: AbortSignal) =>
    request<{ preview: CollectionPreview; selected: SelectedPreviewChoice[] }>(`/collections/${encodeURIComponent(id)}/preview`, signal),
  previewChoices: (id: string, kind: PreviewItemKind, learningId: string | null, cursor: string | null, signal: AbortSignal) =>
    request<PreviewChoicePage>(withQuery(`/collections/${encodeURIComponent(id)}/preview/choices`, { kind, learningId, cursor }), signal),
  /** Replaces the preview's groups and items, and its note on paid content, at the collection's `revision`; the collection's revision moves on. */
  saveCollectionPreview: (id: string, preview: Omit<CollectionPreview, 'groupIds'> & { groupIds: string[] }, revision: number, signal: AbortSignal) =>
    request<{ collection: ManagedCollection; preview: CollectionPreview }>(`/collections/${encodeURIComponent(id)}/preview`, signal, 'PUT', { ...preview, revision }),
  exams: (collectionId: string, signal: AbortSignal) => request<{ exams: ExamSummary[]; sets: ExamSetChoice[] }>(`/collections/${encodeURIComponent(collectionId)}/exams`, signal),
  exam: (id: string, signal: AbortSignal) => request<{ exam: ExamDraft }>(`/exams/${encodeURIComponent(id)}`, signal),
  saveExam: (id: string, exam: ExamInput & { collectionId: string; revision: number | null }, signal: AbortSignal) =>
    request<{ exam: SavedExam }>(`/exams/${encodeURIComponent(id)}`, signal, 'PUT', exam),
  examStatus: (id: string, revision: number, action: 'publish' | 'withdraw', signal: AbortSignal) =>
    request<{ exam: ExamSummary }>(`/exams/${encodeURIComponent(id)}`, signal, 'PATCH', { revision, action }),
  practiceSets: (collectionId: string, signal: AbortSignal) => request<{ practiceSets: PracticeSetSummary[] }>(`/collections/${encodeURIComponent(collectionId)}/practice-sets`, signal),
  /** A practice set's draft and the page of its questions after the page whose `nextCursor` is `cursor` (null for the first). */
  practiceSet: (id: string, cursor: string | null, signal: AbortSignal) =>
    request<PracticeSetPage>(withQuery(`/practice-sets/${encodeURIComponent(id)}`, { cursor }), signal),
  uploadQuestionImage: (collectionId: string, id: string, image: Blob, signal: AbortSignal) =>
    putStoredFile<void>(`/manager/collections/${encodeURIComponent(collectionId)}/question-images/${encodeURIComponent(id)}`, image, signal),
  publishPracticeSet: (id: string, revision: number, signal: AbortSignal) =>
    request<{ practiceSet: PracticeSetSummary }>(`/practice-sets/${encodeURIComponent(id)}/publish`, signal, 'POST', { revision }),
  materials: (collectionId: string, signal: AbortSignal) => request<{ materials: ManagedMaterial[]; banks: MaterialBank[] }>(`/collections/${encodeURIComponent(collectionId)}/materials`, signal),
  /** A material's draft details and all its sections, read a page at a time at its revision. */
  material: async (id: string, signal: AbortSignal): Promise<MaterialForm> => {
    const { material } = await request<{ material: MaterialDraft }>(`/materials/${encodeURIComponent(id)}`, signal)
    const { sections } = await readMaterial({ materialId: id, revision: material.revision }, signal)
    return { ...material, sections }
  },
  /** Where a collection's material originals are uploaded (`importOriginal`). */
  materialFiles: (collectionId: string) => `/manager/collections/${encodeURIComponent(collectionId)}/material-files`,
  /**
   * Saves a material's draft as its editor holds it: its details, then its sections in batches, or its details alone when
   * `keepSections` (an existing draft whose sections, title and edition are as saved); the material's summary.
   */
  saveMaterial: async ({ id, collectionId, title, edition, sourceUrl, sections, practiceSetIds, file, revision }: MaterialForm, keepSections: boolean,
    signal: AbortSignal) => {
    const path = `/materials/${encodeURIComponent(id)}`
    const details = { collectionId, title, edition, sourceUrl, practiceSetIds, file: file?.id ?? null, revision }
    if (keepSections) return request<{ material: ManagedMaterial }>(path, signal, 'PUT', { ...details, keepSections })
    const save = await request<MaterialSave>(path, signal, 'PUT', details)
    const writer = sectionWriter<{ material: ManagedMaterial }>(`/manager${path}`, save, signal)
    await writer.add(sections)
    return writer.finish()
  },
  materialStatus: (id: string, revision: number, action: 'publish' | 'withdraw', signal: AbortSignal) =>
    request<{ material: ManagedMaterial }>(`/materials/${encodeURIComponent(id)}`, signal, 'PATCH', { revision, action }),
}
