import { ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import { useQueryCache, type EntryKey } from '@pinia/colada'
import type { Problem } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { organizationKey, useSave } from '@/app/queries'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

/** Something done with a whole record: what it is called, what it leads to, and what is said once it is done. */
export interface Act { label: string; effect: string; said: TextKey; run: (signal: AbortSignal) => Promise<unknown> }

/**
 * What a page keeps of the record it read as `key`. `changed` takes what a save answered, `gone` lets go of it, and each has the
 * course's other pages read again as they open: this page has read nothing that changed.
 */
export function useRecordCache<Value>(key: EntryKey) {
  const [queries, organization] = [useQueryCache(), useOrganization()]
  const here = (inside: EntryKey) => organizationKey(organization.current?.organization.id, inside)
  const renewOthers = () => { void queries.invalidateQueries({ key: here(['teach']) }, false) }
  return {
    changed(value: Value) {
      renewOthers()
      queries.setQueryData<Value>(here(key), value)
    },
    gone() {
      renewOthers()
      const entry = queries.get(here(key))
      if (entry) queries.remove(entry)
    },
  }
}

/**
 * Publishing, withdrawing and deleting a record, one at a time. One that is not ready says what is missing (`problems`), and of
 * one that someone else changed meanwhile the draft as it is now is read (`renew`), for the person to look at first (`moved`).
 */
export function useActs(renew: () => unknown) {
  const i18n = useI18nStore()
  const problems = shallowRef<readonly Problem[]>([])
  const moved = ref(false)
  let close = () => {}
  const acting = useSave((act: Act, signal) => act.run(signal), {
    onSaved(_answer, act) {
      close()
      toast.success(i18n.t(act.said))
    },
    onRefused({ code, details }) {
      if (code !== 'not_ready' && code !== 'management_conflict') return
      close()
      acting.clear()
      if (code === 'not_ready') problems.value = details.problems ?? []
      else {
        moved.value = true
        void renew()
      }
    },
  })
  return {
    busy: acting.busy, message: acting.message, problems, moved,
    start(act: Act, done: () => void) {
      close = done
      problems.value = []
      moved.value = false
      acting.save(act)
    },
  }
}
