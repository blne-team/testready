import type { AccountQuotas, AccountQuotasInput, AuditLogPage, GroupQuotas, GroupQuotasInput } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'
import { saveSessionSettings } from '@/app/session'

/** The history and the quotas, which wait for their move to organizations. */
export const managerApi = {
  /** A page of the audit log, newest first, after the page whose `nextCursor` is `cursor` (null for the latest). */
  audit: (cursor: string | null, signal: AbortSignal) => hostedRequest<AuditLogPage>(withQuery('/manager/audit', { cursor }), signal),
  accountQuotas: (id: string, input: AccountQuotasInput, signal: AbortSignal) =>
    saveSessionSettings<AccountQuotas>(`/manager/quotas/accounts/${encodeURIComponent(id)}`, signal, 'PUT', input),
  groupQuotas: (id: string, input: GroupQuotasInput, signal: AbortSignal) =>
    saveSessionSettings<{ quotas: GroupQuotas | null }>(`/manager/quotas/groups/${encodeURIComponent(id)}`, signal, 'PUT', input),
}
