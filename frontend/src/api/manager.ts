import type {
  AccountAction, AccountPermission, AuditEvent, CatalogVersion, CollectionManagementPermission, LearningSpaceDraft, LessonDraft, LessonWorkspace, Locale, GroupManagementPermission, HostedAiConnectionInput, HostedAiCredentialRotationInput,
  HostedAiGroupRouteInput, HostedAiProfileInput, HostedAiSettingsInput, HostedAiSettingsView, LearnerPermission, ManagedGroupMember,
  ManagedAccount, ManagedCollection, ManagerWorkspace, ResourceDraft, ResourceSummary, StudyMaterialBank, StudyMaterialDraft,
  LessonMedia, PracticeTutorReport, PracticeTutorReportSummary, StudyMaterialInput, StudyMaterialSummary,
} from '@exameow/shared'
import { hostedRequest } from './hosted'

export type CollectionForm = Pick<ManagedCollection, 'id' | 'title' | 'audience' | 'groupIds'> & { revision: number | null }
export type ResourceForm = Omit<ResourceDraft, 'revision'> & { revision: number | null }
export type StudyMaterialForm = StudyMaterialInput & Pick<StudyMaterialSummary, 'id' | 'collectionId' | 'publishedRevision'> & { revision: number | null }

export type LearningSpaceForm = Omit<LearningSpaceDraft, 'revision'> & { revision: number | null }
export type LessonForm = Omit<LessonDraft, 'revision'> & { revision: number | null }

export const draftLessonMedia = (id: string, media: string) => `/api/v1/manager/lessons/${encodeURIComponent(id)}/media/${encodeURIComponent(media)}`

export function manager(signal: AbortSignal) {
  const request = <T>(path: string, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager${path}`, signal, method, body)
  return {
    uploadLessonMedia: (id: string, revision: number, durationMs: number, file: Blob) =>
      request<{ media: LessonMedia }>(`/lessons/${encodeURIComponent(id)}/media?revision=${revision}&duration=${durationMs}`, 'PUT', file),
    workspace: () => request<ManagerWorkspace>('/workspace'),
    audit: () => request<{ events: AuditEvent[] }>('/audit'),
    practiceTutorReports: (after?: string) => request<{ reports: PracticeTutorReportSummary[]; nextCursor: string | null }>(
      `/ai/practice-tutor-reports${after ? '?' + new URLSearchParams({ after }) : ''}`,
    ),
    practiceTutorReport: (id: string) => request<PracticeTutorReport>(`/ai/practice-tutor-reports/${encodeURIComponent(id)}`),
    aiSettings: () => request<HostedAiSettingsView>('/ai'),
    saveAiSettings: (input: HostedAiProfileInput) => request<HostedAiSettingsView>('/ai', 'PUT', input),
    rotateAiCredential: (id: string, input: HostedAiCredentialRotationInput) =>
      request<HostedAiSettingsView>(`/ai/credentials/${encodeURIComponent(id)}`, 'PUT', input),
    assignAiProfile: (groupId: string, input: HostedAiGroupRouteInput) =>
      request<HostedAiSettingsView>(`/ai/groups/${encodeURIComponent(groupId)}`, 'PUT', input),
    aiModels: (input: HostedAiConnectionInput) => request<{ models: string[] }>('/ai/models', 'POST', input),
    testAiSettings: (input: HostedAiSettingsInput) => request<{ ok: true }>('/ai/test', 'POST', input),
    accounts: (q: string, after?: string) => request<{ accounts: ManagedAccount[]; next: string | null }>(
      `/accounts?${new URLSearchParams(after ? { q, after } : { q })}`,
    ),
    createGroup: (id: string, name: string) => request<void>(`/groups/${id}`, 'PUT', { name }),
    renameGroup: (id: string, expectedName: string, name: string) => request<void>(`/groups/${id}`, 'PATCH', { expectedName, name }),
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
    account: (id: string, action: AccountAction, revision?: number) => request<void>(`/accounts/${id}`, 'PATCH', { action, revision }),
    permissions: (id: string, permissions: AccountPermission[], revision: number) =>
      request<void>(`/accounts/${id}/permissions`, 'PUT', { permissions, revision }),
    collection: (collection: CollectionForm) => request<void>(`/collections/${collection.id}`, 'PUT', collection),
    collectionStatus: (id: string, revision: number, action: 'publish' | 'archive') => request<void>(`/collections/${id}`, 'PATCH', { revision, action }),
    lessons: (collectionId: string) => request<LessonWorkspace>(`/collections/${collectionId}/learning`),
    learningSpace: (id: string) => request<{ space: LearningSpaceDraft }>(`/learning-spaces/${id}`),
    saveLearningSpace: (space: LearningSpaceForm) => request<void>(`/learning-spaces/${space.id}`, 'PUT', space),
    learningSpaceStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<void>(`/learning-spaces/${id}`, 'PATCH', { revision, action }),
    lesson: (id: string) => request<{ lesson: LessonDraft }>(`/lessons/${id}`),
    lessonQuestions: (collectionId: string, { slug, locale, version }: CatalogVersion) =>
      request<{ questions: { id: string; stem: string }[] }>(
        `/collections/${collectionId}/learning/questions?${new URLSearchParams({ slug, locale, version: String(version) })}`),
    saveLesson: (lesson: LessonForm) => request<void>(`/lessons/${lesson.id}`, 'PUT', lesson),
    lessonStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<void>(`/lessons/${id}`, 'PATCH', { revision, action }),
    saveTutorGuide: (id: string, instructions: string, revision: number | null) =>
      request<void>(`/collections/${id}/tutor-guide`, 'PUT', { instructions, revision }),
    previewTutorGuide: (id: string, instructions: string, question: string, locale: Locale) =>
      request<{ explanation: string }>(`/collections/${id}/tutor-guide/preview`, 'POST', { instructions, question, locale }),
    tutorGuideStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<void>(`/collections/${id}/tutor-guide`, 'PATCH', { revision, action }),
    resources: (collectionId: string) => request<{ resources: ResourceSummary[] }>(`/collections/${collectionId}/resources`),
    resource: (id: string) => request<{ resource: ResourceDraft }>(`/resources/${id}`),
    saveResource: (resource: ResourceForm) => request<void>(`/resources/${resource.id}`, 'PUT', resource),
    publishResource: (id: string, revision: number) => request<void>(`/resources/${id}/publish`, 'POST', { revision }),
    materials: (collectionId: string) => request<{ materials: StudyMaterialSummary[]; banks: StudyMaterialBank[] }>(`/collections/${collectionId}/materials`),
    material: (id: string) => request<{ material: StudyMaterialDraft }>(`/materials/${id}`),
    saveMaterial: (material: StudyMaterialForm) => request<void>(`/materials/${material.id}`, 'PUT', material),
    materialStatus: (id: string, revision: number, action: 'publish' | 'withdraw') =>
      request<void>(`/materials/${id}`, 'PATCH', { revision, action }),
  }
}
