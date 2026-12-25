import { ref, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import type { Problem } from '@testready/shared'
import { useSave } from '@/app/requests/data'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'

/**
 * Something done with a whole record: what it is called, what it leads to, and what is said once it is done. What it `run`s also
 * puts the answer in place of what was read, or, of a record that is gone, leaves its page and lets go of it.
 */
export interface Act { label: string; effect: string; said: TextKey; run: (signal: AbortSignal) => Promise<unknown> }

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
    takes(_answer, act) {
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
