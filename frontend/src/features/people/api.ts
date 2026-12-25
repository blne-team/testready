import type {
  AccessRequest, AccessRequestPage, AccountLink, Assignment, CollectionDetail, GroupDetail, GroupMember, ItemPage, Member, MemberAiAllowance, MemberAiAllowanceInput, MemberDetail, MemberGroup, MemberInvitation, MemberInvitationInput, MembershipStatus, PlaceAccess, Role, RoleInput,
} from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest } from '@/app/organization'

const at = (list: string, id: string) => `/${list}/${encodeURIComponent(id)}`
const assignment = ({ principal, scope, roleId }: Pick<Assignment, 'principal' | 'scope' | 'roleId'>) => `${at('access', scope.id)}/${encodeURIComponent(principal.id)}/${encodeURIComponent(roleId)}`

/** People, the groups they are in, the roles there are, and who holds which where. */
export const peopleApi = {
  members: (query: string, status: MembershipStatus | null, cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<Member>>(withQuery('/members', { q: query, status, cursor }), signal),
  member: (id: string, signal: AbortSignal) => orgRequest<MemberDetail>(at('members', id), signal),
  memberAccess: (id: string, cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<Assignment>>(withQuery(`${at('members', id)}/access`, { cursor }), signal),
  invite: (person: MemberInvitationInput, signal: AbortSignal) => orgRequest<MemberInvitation>('/members', signal, 'POST', person),
  renewInvitation: (id: string, signal: AbortSignal) => orgRequest<AccountLink>(`${at('members', id)}/invitation`, signal, 'POST'),
  withdrawInvitation: (id: string, signal: AbortSignal) => orgRequest<void>(`${at('members', id)}/invitation`, signal, 'DELETE'),
  suspend: (id: string, suspended: boolean, signal: AbortSignal) => orgRequest<void>(`${at('members', id)}/status`, signal, 'PUT', { suspended }),
  recover: (id: string, removeSignInMethods: boolean, signal: AbortSignal) => orgRequest<AccountLink>(`${at('members', id)}/recovery`, signal, 'POST', { removeSignInMethods }),
  endSessions: (id: string, signal: AbortSignal) => orgRequest<void>(`${at('members', id)}/sessions`, signal, 'DELETE'),
  endAgent: (id: string, agent: string, signal: AbortSignal) => orgRequest<void>(`${at('members', id)}${at('agents', agent)}`, signal, 'DELETE'),
  setAllowance: (id: string, input: MemberAiAllowanceInput, signal: AbortSignal) => orgRequest<MemberAiAllowance>(`/ai${at('members', id)}`, signal, 'PUT', input),
  remove: (id: string, signal: AbortSignal) => orgRequest<void>(at('members', id), signal, 'DELETE'),

  groups: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<MemberGroup>>(withQuery('/groups', { cursor }), signal),
  group: (id: string, signal: AbortSignal) => orgRequest<GroupDetail>(at('groups', id), signal),
  groupMembers: (id: string, cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<GroupMember>>(withQuery(`${at('groups', id)}/members`, { cursor }), signal),
  groupAccess: (id: string, cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<Assignment>>(withQuery(`${at('groups', id)}/access`, { cursor }), signal),
  createGroup: (name: string, signal: AbortSignal) => orgRequest<MemberGroup>('/groups', signal, 'POST', { name }),
  renameGroup: ({ id, revision }: MemberGroup, name: string, signal: AbortSignal) => orgRequest<MemberGroup>(at('groups', id), signal, 'PATCH', { name, revision }),
  deleteGroup: (id: string, signal: AbortSignal) => orgRequest<void>(at('groups', id), signal, 'DELETE'),
  /** Adds the member with this id, or this exact email address. */
  addToGroup: (group: string, member: string, signal: AbortSignal) => orgRequest<void>(`${at('groups', group)}/members`, signal, 'POST', { member }),
  takeFromGroup: (group: string, member: string, signal: AbortSignal) => orgRequest<void>(`${at('groups', group)}/members/${encodeURIComponent(member)}`, signal, 'DELETE'),

  roles: (signal: AbortSignal) => orgRequest<ItemPage<Role>>('/roles', signal),
  createRole: (role: RoleInput, signal: AbortSignal) => orgRequest<Role>('/roles', signal, 'POST', role),
  changeRole: (id: string, role: RoleInput & { revision: number }, signal: AbortSignal) => orgRequest<Role>(at('roles', id), signal, 'PUT', role),
  deleteRole: (id: string, signal: AbortSignal) => orgRequest<void>(at('roles', id), signal, 'DELETE'),

  collections: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<CollectionDetail>>(withQuery('/collections', { cursor }), signal),
  /** Who holds a role at a place, and the roles this person may give there. */
  place: (id: string, signal: AbortSignal) => orgRequest<PlaceAccess>(at('access', id), signal),
  /** Gives a role, or changes when it ends. */
  give: (given: Pick<Assignment, 'principal' | 'scope' | 'roleId' | 'expiresAt'>, signal: AbortSignal) => orgRequest<void>(assignment(given), signal, 'PUT', { expiresAt: given.expiresAt }),
  requests: (cursor: string | null, signal: AbortSignal) => orgRequest<AccessRequestPage>(withQuery('/requests', { cursor }), signal),
  decline: ({ item, member }: AccessRequest, reason: string, signal: AbortSignal) => orgRequest<void>(`${at('requests', item.id)}/${encodeURIComponent(member.id)}/refusal`, signal, 'PUT', { reason }),
  take: (given: Pick<Assignment, 'principal' | 'scope' | 'roleId'>, signal: AbortSignal) => orgRequest<void>(assignment(given), signal, 'DELETE'),
}
