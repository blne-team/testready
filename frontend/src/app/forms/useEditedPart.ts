import { onScopeDispose, ref, watch, type Ref } from 'vue'
import equal from 'fast-deep-equal'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { useSave } from '../requests/data'
import type { HostedRequestError } from '../requests/http'
import { useDraft } from './useDraft'

/**
 * Part of a record staff share, as its editor works on it, for `DraftForm`: a draft of what `read` answers, and saving it
 * over that. When someone else changed the part meanwhile, `current` finds what they saved in the refusal: it becomes what
 * the draft is compared with and saved over, the draft stays, and `overtaken` says so. A save of several requests tells
 * `reached` what is stored after each, so that one that fails midway is compared with that and goes on from there. `onSaved`
 * puts the answer in place of what was read.
 */
export function useEditedPart<Part, Answer>(read: () => Part, { save, part, current, onSaved }: {
  save: (value: Part, saved: Part, signal: AbortSignal, reached: (stored: Part) => void) => Promise<Answer>
  /** The part in what a save answered. */
  part: (answer: Answer) => Part
  current: (refusal: HostedRequestError) => Part | null | undefined
  onSaved?: (value: Part, answer: Answer) => unknown
}) {
  const i18n = useI18nStore()
  const saved = ref(read()) as Ref<Part>
  const { draft, dirty, reset, commit } = useDraft(saved)
  const overtaken = ref(false)
  watch(read, value => {
    // Read again meanwhile, it may bring what someone else saved.
    if (dirty.value && !equal(value, saved.value)) overtaken.value = true
    saved.value = value
  })
  let here = true
  onScopeDispose(() => { here = false })

  const saving = useSave((value: Part, signal) => save(value, saved.value, signal, stored => { saved.value = stored }), {
    takes(answer) {
      const value = part(answer)
      toast.success(i18n.t('managerSaved'))
      if (here) {
        overtaken.value = false
        commit(value)
      }
      return onSaved?.(value, answer)
    },
    onRefused(error) {
      const now = error.status === 409 ? current(error) : null
      if (!now) return
      saved.value = now
      overtaken.value = true
      saving.clear()
    },
  })
  function discard() {
    reset()
    overtaken.value = false
    saving.clear()
  }
  return { draft, dirty, busy: saving.busy, message: saving.message, overtaken, save: () => saving.save(draft.value), discard }
}
/** What the form around an edited part needs of it. */
export type EditedPart = Pick<ReturnType<typeof useEditedPart<unknown, unknown>>, 'dirty' | 'busy' | 'message' | 'overtaken' | 'save' | 'discard'>
