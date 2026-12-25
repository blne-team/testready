import { computed, onScopeDispose, shallowRef } from 'vue'
import { useRoute } from 'vue-router'
import type { AssistantPlace } from '@testready/shared'

/** Where someone is, as the page they are on says it. */
export interface Here {
  place: AssistantPlace
  /** What a question from here is about, in a few words; none for a page that is about nothing in particular. */
  label?: string
  /** A question here waits for their answer, or they got it wrong, which changes what they may want to ask. */
  question?: 'waits' | 'wrong'
  /** The assistant sleeps here, as in a timed exam. */
  asleep?: boolean
}

/** The page that has more to say of itself than its address, while it is there. */
const told = shallowRef<() => Here | null>()
/** Says where someone is on this page, for as long as it is shown; null while it is not known. */
export function useAssistantPlace(here: () => Here | null) {
  told.value = here
  onScopeDispose(() => { if (told.value === here) told.value = undefined })
}

/** Where someone is now. */
export function useHere() {
  const route = useRoute()
  const param = (name: string) => String(route.params[name])
  return computed((): Here => {
    const here = told.value?.()
    if (here) return here
    switch (route.name) {
      case 'learning': case 'learning-mistakes': return { place: { kind: 'learning', learningId: param('learningId') } }
      case 'course': return { place: { kind: 'course', courseId: param('courseId') } }
      case 'material': return { place: { kind: 'material', materialId: param('materialId') } }
      case 'teaching': return { place: { kind: 'preparing', what: 'course', id: null } }
      case 'people': return { place: { kind: 'managing', what: 'person', id: route.params.memberId ? param('memberId') : null } }
      case 'groups': return { place: { kind: 'managing', what: 'group', id: route.params.groupId ? param('groupId') : null } }
      case 'roles': return { place: { kind: 'managing', what: 'role', id: null } }
      case 'requests': return { place: { kind: 'managing', what: 'request', id: null } }
      case 'organization-settings': return { place: { kind: 'managing', what: 'settings', id: null } }
      case 'ai': return { place: { kind: 'managing', what: 'ai', id: null } }
      default: return { place: { kind: 'page', page: String(route.name ?? 'home') } }
    }
  })
}
