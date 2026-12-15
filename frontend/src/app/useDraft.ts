import { computed, isReadonly, isRef, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { cloneFnJSON } from '@vueuse/core'
import equal from 'fast-deep-equal'

/**
 * A deep copy of a draft's plain JSON data (VueUse's JSON clone also unwraps Vue's proxies at every level); a saved value
 * not read yet (undefined) stays as it is, since JSON has no undefined.
 */
const copy = <T>(value: T): T => value === undefined ? value : cloneFnJSON(value)

/**
 * An editor's working copy of a saved value. `dirty` says whether the draft differs from what is saved (deep equality).
 * The draft follows the saved value while it holds no edits, so a refreshed record shows at once; once edited, it keeps
 * the edits until the editor discards them (`reset`) or saves.
 *
 * `commit(value)` adopts a value as saved and the draft starts over from it: after a save, the stored copy the server
 * returned; on a conflict, the server's current copy. It writes `saved` when the editor owns it as a ref; when the saved
 * value comes from a parent (a prop), the parent updates it and the editor calls `reset` instead.
 */
export function useDraft<T>(saved: MaybeRefOrGetter<T>) {
  const draft = ref(copy(toValue(saved))) as Ref<T>
  const dirty = computed(() => !equal(draft.value, toValue(saved)))

  watch(() => toValue(saved), (next, previous) => {
    if (equal(draft.value, previous) || equal(draft.value, next)) draft.value = copy(next)
  })

  function reset() {
    draft.value = copy(toValue(saved))
  }

  function commit(value: T) {
    if (isRef(saved) && !isReadonly(saved)) (saved as Ref<T>).value = value
    draft.value = copy(value)
  }

  return { draft, dirty, reset, commit }
}
