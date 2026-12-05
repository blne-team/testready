import type {
  AccountAction, AccountPermission, AuditEvent, CollectionManagementPermission, GroupManagementPermission, LearnerPermission,
  MaterialDocument, ManagedAccount, ManagedCollection, ManagedGroupMember, ManagerWorkspace, ResourceDraft, ResourceSummary,
  StudyMaterialBank, StudyMaterialDraft, StudyMaterialInput, StudyMaterialSummary,
} from '@testready/shared'
import { apiUrl, hostedRequest } from '@/app/http'

export type CollectionForm = Pick<ManagedCollection, 'id' | 'title' | 'audience' | 'groupIds'> & { revision: number | null }
export type ResourceForm = Omit<ResourceDraft, 'revision'> & { revision: number | null }
export type StudyMaterialForm = StudyMaterialInput & Pick<StudyMaterialSummary, 'id' | 'collectionId' | 'publishedRevision'> & { revision: number | null }

export const draftMaterialDocument = (id: string) => apiUrl(`/manager/materials/${encodeURIComponent(id)}/document`)

export function manager(signal: AbortSignal) {
  const request = <T>(path: string, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager${path}`, signal, method, body)
  return {
    workspace: () => request<ManagerWorkspace>('/workspace'),
    audit: () => request<{ events: AuditEvent[] }>('/audit'),
    accounts: (q: string, after?: string) => request<{ accounts: ManagedAccount[]; next: string | null }>(
      `/accounts?${new URLSearchParams(after ? { q, after } : { q })}`,
    ),
    createGroup: (id: string, name: string) => request<void>(`/groups/${id}`, 'PUT', { name }),
    renameGroup: (id: string, expectedName: string, name: string) => request<void>(`/groups/${id}`, 'PATCH', { expectedName, name }),
    deleteGroup: (id: string) => request<void>(`/groups/${id}`, 'DELETE'),
    members: (id: string, after?: string) => request<{ members: ManagedGroupMember[]; next: string | null }>(
      `/groups/${id}/members${after ? '?' + new URLSearchParams({ after }) : ''}`,
    ),
    enroll: (id: string, account: string) => request<void>(`/groups/${id}/members`, 'POST', { account }),
    delegateGroup: (id: string, groupId: string, permissions: GroupManagementPermission[], revision: number) =>
      request<void>(`/accounts/${id}/group-delegations/${groupId}`, 'PUT', { permissions, revision }),
    delegateCollection: (id: string, collectionId: string, permissions: CollectionManagementPermission[], revision: number) =>
      request<void>(`/accounts/${id}/collection-delegations/${encodeURIComponent(collectionId)}`, 'PUT', { permissions, revision }),
    groupPermissions: (id: string, permissions: LearnerPermission[], revision: number) =>
      request<void>(`/groups/${id}/permissions`, 'PUT', { permissions, revision }),
    membership: (groupId: string, userId: string, add: boolean) => request<void>(`/groups/${groupId}/members/${userId}`, add ? 'PUT' : 'DELETE'),
    account: (id: string, action: AccountAction, revision?: number) =>
      action === 'revoke_sessions' ? request<void>(`/accounts/${id}/sessions`, 'DELETE')
        : action === 'suspend' || action === 'reactivate' ? request<void>(`/accounts/${id}/status`, 'PUT', { suspended: action === 'suspend' })
          : request<void>(`/accounts/${id}/role`, 'PUT', { role: action === 'grant_manager' ? 'manager' : 'learner', revision }),
    deleteAccount: (id: string) => request<void>(`/accounts/${id}`, 'DELETE'),
    permissions: (id: string, permissions: AccountPermission[], revision: number) =>
      request<void>(`/accounts/${id}/permissions`, 'PUT', { permissions, revision }),
    collection: ({ id, title, audience, groupIds, revision }: CollectionForm) =>
      request<void>(`/collections/${id}`, 'PUT', { title, audience, groupIds, revision }),
    collectionStatus: (id: string, revision: number, action: 'publish' | 'archive') => request<void>(`/collections/${id}`, 'PATCH', { revision, action }),
    resources: (collectionId: string) => request<{ resources: ResourceSummary[] }>(`/collections/${collectionId}/resources`),
    resource: (id: string) => request<{ resource: ResourceDraft }>(`/resources/${id}`),
    saveResource: ({ id, collectionId, title, questions, revision }: ResourceForm) =>
      request<void>(`/resources/${id}`, 'PUT', { collectionId, title, questions, revision }),
    publishResource: (id: string, revision: number) => request<void>(`/resources/${id}/publish`, 'POST', { revision }),
    materials: (collectionId: string) => request<{ materials: StudyMaterialSummary[]; banks: StudyMaterialBank[] }>(`/collections/${collectionId}/materials`),
    material: (id: string) => request<{ material: StudyMaterialDraft }>(`/materials/${id}`),
    saveMaterial: ({ id, collectionId, title, edition, sourceUrl, sections, bankSlugs, document, revision }: StudyMaterialForm) =>
      request<void>(`/materials/${id}`, 'PUT', {
        collectionId, title, edition, sourceUrl, sections, bankSlugs, revision, ...(revision !== null && { keepDocument: document !== null }),
      }),
    uploadMaterialDocument: (id: string, revision: number, pages: number, file: File) =>
      request<{ material: StudyMaterialSummary & { document: MaterialDocument } }>(`/materials/${encodeURIComponent(id)}/document?revision=${revision}&pages=${pages}`,
        'PUT', file.slice(0, file.size, 'application/pdf')),
    materialStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<void>(`/materials/${id}`, 'PATCH', { revision, action }),
  }
}
