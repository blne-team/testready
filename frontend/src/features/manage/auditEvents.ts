import type { AuditEvent, ManagerWorkspace } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { learnerPermissionLabels, staffPermissionLabels } from './permissionLabels'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** One labelled fact about an audit event, such as the permissions it granted or the groups it added. */
interface AuditDetail { label: string; values: string[] }

/** An audit event as staff read it: what it changed (a name when one is known) and its details in words. */
export interface AuditEntry { event: AuditEvent; target: string | null; details: AuditDetail[] }

const permissionLabels: Record<string, MessageKey> = { ...staffPermissionLabels, ...learnerPermissionLabels }
const roleLabels: Record<string, MessageKey> = { learner: 'managerLearner', manager: 'managerStaff', owner: 'managerOwner' }
const audienceLabels: Record<string, MessageKey> = { signed_in: 'managerEveryone', groups: 'managerGroupsOnly' }
const accountTargets = new Set(['group.member_added', 'group.member_removed'])

function parse(detail: string | null): unknown {
  if (detail === null) return null
  try {
    return JSON.parse(detail)
  } catch {
    return detail
  }
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
const text = (value: unknown) => typeof value === 'string' ? value : null

/**
 * Names for the accounts, groups and collections an audit log mentions: current group and collection names from the
 * manager workspace, the email of each account that acted, and the names group events recorded (newest first), which
 * still name groups that were deleted since.
 */
function auditNames(events: readonly AuditEvent[], workspace: ManagerWorkspace) {
  const accounts = new Map<string, string>()
  const groups = new Map<string, string>()
  for (const event of events) {
    if (event.actorEmail && !accounts.has(event.actorId)) accounts.set(event.actorId, event.actorEmail)
    const name = event.action === 'group.deleted' ? text(record(parse(event.detail)).name)
      : event.action === 'group.created' || event.action === 'group.renamed' ? event.detail : null
    if (name && !groups.has(event.targetId)) groups.set(event.targetId, name)
  }
  for (const group of workspace.groups) groups.set(group.id, group.name)
  const collections = new Map(workspace.collections.map(collection => [collection.id, collection.title]))
  return { accounts, groups, collections }
}

/** Describes each event with the names and permission labels staff recognise in place of record IDs and stored JSON. */
export function auditEntries(events: readonly AuditEvent[], workspace: ManagerWorkspace, t: Translate): AuditEntry[] {
  const names = auditNames(events, workspace)
  const group = (id: string) => names.groups.get(id) ?? t('auditGroupUnavailable')
  const collection = (id: string) => names.collections.get(id) ?? t('auditCollectionUnavailable')
  const permissions = (values: unknown): AuditDetail => {
    const labels = strings(values).map(permission => permissionLabels[permission] ? t(permissionLabels[permission]) : permission)
    return { label: t('auditPermissions'), values: labels.length ? labels : [t('auditNone')] }
  }

  return events.map(event => {
    const { action, targetId } = event
    const detail = parse(event.detail)
    const fields = record(detail)
    const target = action.startsWith('account.') || accountTargets.has(action) ? names.accounts.get(targetId) ?? event.targetEmail
      : action.startsWith('group.') || action === 'ai.group_assignment_updated' ? group(targetId)
        : action.startsWith('collection.') ? collection(targetId)
          : null
    const details: AuditDetail[] = []
    if (action === 'group.renamed' && event.detail) details.push({ label: t('auditNewName'), values: [event.detail] })
    else if (accountTargets.has(action) && event.detail) details.push({ label: t('auditGroup'), values: [group(event.detail)] })
    else if (action === 'group.permissions_changed') details.push(permissions(detail))
    else if (action === 'account.permissions_changed') details.push(permissions(fields.permissions))
    else if (action === 'account.role_changed' && event.detail) {
      const role = event.detail
      details.push({ label: t('auditRole'), values: [roleLabels[role] ? t(roleLabels[role]) : role] })
    } else if (action === 'account.group_delegation_changed') {
      details.push({ label: t('auditGroup'), values: [group(text(fields.groupId) ?? '')] }, permissions(fields.permissions))
    } else if (action === 'account.collection_delegation_changed') {
      details.push({ label: t('auditCollection'), values: [collection(text(fields.collectionId) ?? '')] }, permissions(fields.permissions))
    } else if (action === 'collection.created' || action === 'collection.updated') {
      const audience = text(fields.audience)
      if (audience) details.push({ label: t('auditAudience'), values: [audienceLabels[audience] ? t(audienceLabels[audience]) : audience] })
      const added = strings(fields.addedGroupIds)
      const removed = strings(fields.removedGroupIds)
      if (added.length) details.push({ label: t('auditGroupsAdded'), values: added.map(group) })
      if (removed.length) details.push({ label: t('auditGroupsRemoved'), values: removed.map(group) })
    } else if (action !== 'group.created' && action !== 'group.deleted') details.push(...otherDetails(detail))
    return { event, target, details }
  })
}

/** Details of other events, such as AI settings and content revisions, listed field by field. */
function otherDetails(detail: unknown): AuditDetail[] {
  if (detail === null || detail === '') return []
  if (typeof detail !== 'object') return [{ label: '', values: [String(detail)] }]
  if (Array.isArray(detail)) return [{ label: '', values: detail.map(String) }]
  return Object.entries(detail as Record<string, unknown>)
    .filter(([, value]) => value !== null && value !== '')
    .map(([label, value]) => ({ label, values: Array.isArray(value) ? value.map(String) : [String(value)] }))
}
