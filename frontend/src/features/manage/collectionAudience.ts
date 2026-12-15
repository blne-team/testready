import type { LearnerGroup, ManagedCollection } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import type { CollectionForm } from './api'

/** Who a collection reaches, as staff read it: every signed-in learner, the named groups, or groups hidden from the reader. */
export function audienceSummary(collection: Pick<ManagedCollection, 'audience' | 'groupIds'>, groups: readonly LearnerGroup[],
  t: (key: TextKey) => string) {
  if (collection.audience === 'signed_in') return t('managerEveryone')
  if (collection.groupIds === null) return t('collectionAudienceHidden')
  const names = groups.filter(group => collection.groupIds!.includes(group.id)).map(group => group.name)
  return names.length ? names.join(', ') : t('collectionAudienceNone')
}

/** What a form draft is missing: a name and, for a group audience, at least one group (unless the list is hidden and kept). */
export function collectionFormErrors(form: CollectionForm): { title?: TextKey; groups?: TextKey } {
  return {
    ...(!form.title.trim() ? { title: 'collectionNameRequired' } : {}),
    ...(form.audience === 'groups' && form.groupIds !== null && !form.groupIds.length ? { groups: 'collectionGroupsRequired' } : {}),
  }
}

export const collectionFormValid = (form: CollectionForm) => !Object.keys(collectionFormErrors(form)).length

/** A collection as its settings form edits it; the groups are kept in one order, so choosing the same groups is no change. */
export function collectionForm(collection: ManagedCollection): CollectionForm {
  return { id: collection.id, title: collection.title, audience: collection.audience, groupIds: collection.groupIds && [...collection.groupIds].sort(), revision: collection.revision }
}
