import type {
  AccessRequest, AccountLink, Assignment, GroupDetail, GroupMember, ItemPage, Member, MemberAiAllowance, MemberAiAllowanceInput, MemberDetail, MemberGroup, MemberInvitation, MemberInvitationInput, MembershipStatus, PlaceAccess, Role, RoleInput,
} from '@testready/shared'
import { about } from '@/app/requests/data'

const people = about('people')
const at = (list: string, id: string) => `/${list}/${encodeURIComponent(id)}`
const assignment = ({ principal, scope, roleId }: Pick<Assignment, 'principal' | 'scope' | 'roleId'>) => `${at('access', scope.id)}/${encodeURIComponent(principal.id)}/${encodeURIComponent(roleId)}`

/** People, the groups they are in, the roles there are, and who holds which where. */
export const peopleApi = {
  members: (query: string, status: MembershipStatus | null) => people.list<Member>('/members', { q: query, status }),
  member: (id: string) => people.one<MemberDetail>(at('members', id)),
  memberAccess: (id: string) => people.list<Assignment>(`${at('members', id)}/access`),
  invite: (person: MemberInvitationInput, signal: AbortSignal) => people.send<MemberInvitation>('/members', signal, 'POST', person),
  renewInvitation: (id: string, signal: AbortSignal) => people.send<AccountLink>(`${at('members', id)}/invitation`, signal, 'POST'),
  withdrawInvitation: (id: string, signal: AbortSignal) => people.send<void>(`${at('members', id)}/invitation`, signal, 'DELETE'),
  suspend: (id: string, suspended: boolean, signal: AbortSignal) => people.send<void>(`${at('members', id)}/status`, signal, 'PUT', { suspended }),
  recover: (id: string, removeSignInMethods: boolean, signal: AbortSignal) => people.send<AccountLink>(`${at('members', id)}/recovery`, signal, 'POST', { removeSignInMethods }),
  endSessions: (id: string, signal: AbortSignal) => people.send<void>(`${at('members', id)}/sessions`, signal, 'DELETE'),
  endAgent: (id: string, agent: string, signal: AbortSignal) => people.send<void>(`${at('members', id)}${at('agents', agent)}`, signal, 'DELETE'),
  setAllowance: (id: string, input: MemberAiAllowanceInput, signal: AbortSignal) => people.send<MemberAiAllowance>(`/ai${at('members', id)}`, signal, 'PUT', input),
  remove: (id: string, signal: AbortSignal) => people.send<void>(at('members', id), signal, 'DELETE'),

  group: (id: string) => people.one<GroupDetail>(at('groups', id)),
  groupMembers: (id: string) => people.list<GroupMember>(`${at('groups', id)}/members`),
  groupAccess: (id: string) => people.list<Assignment>(`${at('groups', id)}/access`),
  /** The roles everyone in the organization holds: their first page, and all of them as a list. */
  everyone: () => people.one<ItemPage<Assignment>>('/everyone/access'),
  everyoneAccess: () => people.list<Assignment>('/everyone/access'),
  createGroup: (name: string, signal: AbortSignal) => people.send<MemberGroup>('/groups', signal, 'POST', { name }),
  renameGroup: ({ id, revision }: MemberGroup, name: string, signal: AbortSignal) => people.send<MemberGroup>(at('groups', id), signal, 'PATCH', { name, revision }),
  deleteGroup: (id: string, signal: AbortSignal) => people.send<void>(at('groups', id), signal, 'DELETE'),
  /** Adds the member with this id, or this exact email address. */
  addToGroup: (group: string, member: string, signal: AbortSignal) => people.send<void>(`${at('groups', group)}/members`, signal, 'POST', { member }),
  takeFromGroup: (group: string, member: string, signal: AbortSignal) => people.send<void>(`${at('groups', group)}/members/${encodeURIComponent(member)}`, signal, 'DELETE'),

  createRole: (role: RoleInput, signal: AbortSignal) => people.send<Role>('/roles', signal, 'POST', role),
  changeRole: (id: string, role: RoleInput & { revision: number }, signal: AbortSignal) => people.send<Role>(at('roles', id), signal, 'PUT', role),
  deleteRole: (id: string, signal: AbortSignal) => people.send<void>(at('roles', id), signal, 'DELETE'),

  /** Who holds a role at a place, and the roles this person may give there. */
  place: (id: string) => people.one<PlaceAccess>(at('access', id)),
  /** Gives a role, or changes when it ends. */
  give: (given: Pick<Assignment, 'principal' | 'scope' | 'roleId' | 'expiresAt'>, signal: AbortSignal) => people.send<void>(assignment(given), signal, 'PUT', { expiresAt: given.expiresAt }),
  requests: () => people.list<AccessRequest>('/requests'),
  decline: ({ item, member }: AccessRequest, reason: string, signal: AbortSignal) => people.send<void>(`${at('requests', item.id)}/${encodeURIComponent(member.id)}/refusal`, signal, 'PUT', { reason }),
  take: (given: Pick<Assignment, 'principal' | 'scope' | 'roleId'>, signal: AbortSignal) => people.send<void>(assignment(given), signal, 'DELETE'),
}
