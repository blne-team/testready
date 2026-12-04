import type { LearnerGroup, ManagedCollection } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import type { CollectionForm } from './api'

/** Who a collection reaches, as staff read it: every signed-in learner, the named groups, or groups hidden from the reader. */
export function audienceSummary(collection: Pick<ManagedCollection, 'audience' | 'groupIds'>, groups: readonly LearnerGroup[],
  t: (key: MessageKey) => string) {
  if (collection.audience === 'signed_in') return t('managerEveryone')
  if (collection.groupIds === null) return t('collectionAudienceHidden')
  const names = groups.filter(group => collection.groupIds!.includes(group.id)).map(group => group.name)
  return names.length ? names.join(', ') : t('collectionAudienceNone')
}

/** A form draft is savable with a name and, for a group audience, at least one group (or the unchanged hidden list). */
export function collectionFormValid(form: CollectionForm) {
  return !!form.title.trim() && (form.audience === 'signed_in' || form.groupIds === null || form.groupIds.length > 0)
}

export function collectionFormChanged(form: CollectionForm, saved: ManagedCollection) {
  if (saved.title !== form.title.trim() || saved.audience !== form.audience) return true
  if (form.audience !== 'groups') return false
  if (saved.groupIds === null || form.groupIds === null) return saved.groupIds !== form.groupIds
  return saved.groupIds.length !== form.groupIds.length || saved.groupIds.some(id => !form.groupIds!.includes(id))
}

export function collectionForm(collection: ManagedCollection): CollectionForm {
  return { id: collection.id, title: collection.title, audience: collection.audience, groupIds: collection.groupIds && [...collection.groupIds], revision: collection.revision }
}
