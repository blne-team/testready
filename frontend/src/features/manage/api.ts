import type {
  AccountAccessChange, AccountAction, AccountLink, AccountStatus, Invitation, InvitationInput, AccountPermission, AuditEvent, CollectionManagementPermission, GroupManagementPermission, GroupPolicyChange,
  CollectionPreview, CollectionPreviewChoices, PreviewItem,
  LearnerPermission, ExamDraft, ExamInput, ExamSetChoice, ExamSummary, MaterialDocument, ManagedAccount, ManagedCollection, ManagedGroupMember,
  ManagerWorkspace, RecoveryRequest, ResourceDraft, ResourceSummary, SavedExam, StudyMaterialBank, StudyMaterialDraft, StudyMaterialInput, StudyMaterialSummary,
} from '@testready/shared'
import { apiUrl, hostedRequest } from '@/app/http'

export type CollectionForm = Pick<ManagedCollection, 'id' | 'title' | 'audience' | 'groupIds'> & { revision: number | null }
export type ResourceForm = Omit<ResourceDraft, 'revision'> & { revision: number | null }
export type StudyMaterialForm = StudyMaterialInput & Pick<StudyMaterialSummary, 'id' | 'collectionId' | 'publishedRevision'> & { revision: number | null }

export const draftMaterialDocument = (id: string) => apiUrl(`/manager/materials/${encodeURIComponent(id)}/document`)
export const questionImageUrl = (id: string) => apiUrl(`/manager/question-images/${encodeURIComponent(id)}`)

export function manager(signal: AbortSignal) {
  const request = <T>(path: string, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager${path}`, signal, method, body)
  return {
    workspace: () => request<ManagerWorkspace>('/workspace'),
    audit: () => request<{ events: AuditEvent[] }>('/audit'),
    accounts: (q: string, status?: AccountStatus, cursor?: string) => request<{ accounts: ManagedAccount[]; nextCursor: string | null }>(
      `/accounts?${new URLSearchParams({ q, ...status && { status }, ...cursor && { cursor } })}`,
    ),
    invite: (input: InvitationInput) => request<Invitation>('/accounts', 'POST', input),
    /** A new invitation link for an invited account, which replaces its previous link. */
    invitationLink: (id: string) => request<AccountLink>(`/accounts/${encodeURIComponent(id)}/invitation`, 'POST'),
    /**
     * A recovery link for an active account, which replaces its previous link; with `removeSignInMethods`, the same write
     * first removes every passkey and linked identity of the account and ends its sessions.
     */
    recoveryLink: (id: string, input: RecoveryRequest) => request<AccountLink>(`/accounts/${encodeURIComponent(id)}/recovery`, 'POST', input),
    revokeInvitation: (id: string) => request<void>(`/accounts/${encodeURIComponent(id)}/invitation`, 'DELETE'),
    createGroup: (id: string, name: string) => request<void>(`/groups/${encodeURIComponent(id)}`, 'PUT', { name }),
    renameGroup: (id: string, expectedName: string, name: string) => request<void>(`/groups/${encodeURIComponent(id)}`, 'PATCH', { expectedName, name }),
    deleteGroup: (id: string) => request<void>(`/groups/${encodeURIComponent(id)}`, 'DELETE'),
    members: (id: string, cursor?: string) => request<{ members: ManagedGroupMember[]; nextCursor: string | null }>(
      `/groups/${encodeURIComponent(id)}/members${cursor ? '?' + new URLSearchParams({ cursor }) : ''}`,
    ),
    enroll: (id: string, account: string) => request<void>(`/groups/${encodeURIComponent(id)}/members`, 'POST', { account }),
    delegateGroup: (id: string, groupId: string, permissions: GroupManagementPermission[], revision: number) =>
      request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/group-delegations/${encodeURIComponent(groupId)}`, 'PUT', { permissions, revision }),
    delegateCollection: (id: string, collectionId: string, permissions: CollectionManagementPermission[], revision: number) =>
      request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/collection-delegations/${encodeURIComponent(collectionId)}`, 'PUT', { permissions, revision }),
    groupPermissions: (id: string, permissions: LearnerPermission[], revision: number) =>
      request<GroupPolicyChange>(`/groups/${encodeURIComponent(id)}/permissions`, 'PUT', { permissions, revision }),
    membership: (groupId: string, userId: string, add: boolean) => request<void>(`/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`, add ? 'PUT' : 'DELETE'),
    accountControl: (id: string, action: Extract<AccountAction, 'suspend' | 'reactivate' | 'revoke_sessions'>) =>
      action === 'revoke_sessions' ? request<void>(`/accounts/${encodeURIComponent(id)}/sessions`, 'DELETE')
        : request<void>(`/accounts/${encodeURIComponent(id)}/status`, 'PUT', { suspended: action === 'suspend' }),
    accountRole: (id: string, action: Extract<AccountAction, 'grant_manager' | 'remove_manager'>, revision: number) =>
      request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/role`, 'PUT', { role: action === 'grant_manager' ? 'manager' : 'learner', revision }),
    deleteAccount: (id: string) => request<void>(`/accounts/${encodeURIComponent(id)}`, 'DELETE'),
    permissions: (id: string, permissions: AccountPermission[], revision: number) =>
      request<AccountAccessChange>(`/accounts/${encodeURIComponent(id)}/permissions`, 'PUT', { permissions, revision }),
    collection: ({ id, title, audience, groupIds, revision }: CollectionForm) =>
      request<{ collection: ManagedCollection }>(`/collections/${encodeURIComponent(id)}`, 'PUT', { title, audience, groupIds, revision }),
    collectionStatus: (id: string, revision: number, action: 'publish' | 'archive') =>
      request<{ collection: ManagedCollection }>(`/collections/${encodeURIComponent(id)}`, 'PATCH', { revision, action }),
    /** The collection's free preview, and the practice sets, exams, materials and staff learning modules it can offer. */
    collectionPreview: (id: string) =>
      request<{ preview: CollectionPreview; choices: CollectionPreviewChoices }>(`/collections/${encodeURIComponent(id)}/preview`),
    /** Replaces the preview's groups and items at the collection's `revision`; the collection's revision moves on. */
    saveCollectionPreview: (id: string, preview: { groupIds: string[]; items: PreviewItem[] }, revision: number) =>
      request<{ collection: ManagedCollection; preview: CollectionPreview }>(`/collections/${encodeURIComponent(id)}/preview`, 'PUT', { ...preview, revision }),
    exams: (collectionId: string) => request<{ exams: ExamSummary[]; sets: ExamSetChoice[] }>(
      `/collections/${encodeURIComponent(collectionId)}/exams`,
    ),
    exam: (id: string) => request<{ exam: ExamDraft }>(`/exams/${encodeURIComponent(id)}`),
    saveExam: (id: string, exam: ExamInput & { collectionId: string; revision: number | null }) =>
      request<{ exam: SavedExam }>(`/exams/${encodeURIComponent(id)}`, 'PUT', exam),
    examStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<{ exam: ExamSummary }>(`/exams/${encodeURIComponent(id)}`, 'PATCH', { revision, action }),
    resources: (collectionId: string) => request<{ resources: ResourceSummary[] }>(`/collections/${encodeURIComponent(collectionId)}/resources`),
    resource: (id: string) => request<{ resource: ResourceDraft }>(`/resources/${encodeURIComponent(id)}`),
    saveResource: ({ id, collectionId, title, questions, revision }: ResourceForm) =>
      request<{ resource: ResourceDraft }>(`/resources/${encodeURIComponent(id)}`, 'PUT', { collectionId, title, questions, revision }),
    uploadQuestionImage: (collectionId: string, id: string, image: Blob) =>
      request<void>(`/collections/${encodeURIComponent(collectionId)}/question-images/${encodeURIComponent(id)}`, 'PUT', image),
    publishResource: (id: string, revision: number) =>
      request<{ resource: ResourceSummary }>(`/resources/${encodeURIComponent(id)}/publish`, 'POST', { revision }),
    materials: (collectionId: string) => request<{ materials: StudyMaterialSummary[]; banks: StudyMaterialBank[] }>(`/collections/${encodeURIComponent(collectionId)}/materials`),
    material: (id: string) => request<{ material: StudyMaterialDraft }>(`/materials/${encodeURIComponent(id)}`),
    saveMaterial: ({ id, collectionId, title, edition, sourceUrl, sections, bankSlugs, document, revision }: StudyMaterialForm) =>
      request<{ material: StudyMaterialDraft }>(`/materials/${encodeURIComponent(id)}`, 'PUT', {
        collectionId, title, edition, sourceUrl, sections, bankSlugs, revision, ...(revision !== null && { keepDocument: document !== null }),
      }),
    uploadMaterialDocument: (id: string, revision: number, pages: number, file: File) =>
      request<{ material: StudyMaterialSummary & { document: MaterialDocument } }>(`/materials/${encodeURIComponent(id)}/document?revision=${revision}&pages=${pages}`,
        'PUT', file.slice(0, file.size, 'application/pdf')),
    materialStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<{ material: StudyMaterialSummary }>(`/materials/${encodeURIComponent(id)}`, 'PATCH', { revision, action }),
  }
}
