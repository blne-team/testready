import type { MemberGroup, Role } from '@testready/shared'
import { about, whole } from '../requests/data'

const people = about('people')
/** The groups the person sees, and the roles there are, which several features choose from. */
export const memberGroups = () => people.list<MemberGroup>('/groups')
export const allRoles = () => whole(people.list<Role>('/roles'))
