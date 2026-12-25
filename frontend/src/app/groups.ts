import type { ItemPage, MemberGroup } from '@testready/shared'
import { withQuery } from './http'
import { orgRequest } from './organization'
import { readWhole } from './paging'
import { useOrganizationQuery } from './queries'

/** The groups the person sees, all of them, for a page that has one chosen. */
export const useGroups = () => useOrganizationQuery(['groups'], async signal =>
  (await readWhole((cursor, abort) => orgRequest<ItemPage<MemberGroup>>(withQuery('/groups', { cursor }), abort), page => ({ rows: page.items }), signal)).rows)
