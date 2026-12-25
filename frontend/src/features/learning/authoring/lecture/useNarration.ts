import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { lessonSteps, stepPhrases, type LectureDraft } from '@testready/shared'
import { useOrganization } from '@/app/access/organization'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { authoring } from '../api'

/**
 * How much of a draft lesson is spoken, where the organization has a voice, and having the rest prepared: round after
 * round, for as long as the page is open, each keeping what it made.
 */
export function useNarration(lecture: () => LectureDraft, { change, reload }: { change: (part: Partial<LectureDraft>) => void; reload: () => unknown }) {
  const organization = useOrganization()
  const i18n = useI18nStore()
  const { busy, message, run, cancel } = useRequestTask()
  const steps = computed(() => {
    const { lesson } = lecture()
    return lesson && organization.current?.media.includes('speech') ? lessonSteps(lesson).map(({ step }) => step).filter(({ say }) => say.trim()) : []
  })
  const known = (id: string) => lecture().narration?.[id]
  const total = computed(() => steps.value.length)
  const done = computed(() => steps.value.filter(({ id }) => known(id)).length)
  /** Whether a spoken step names a phrase whose time its narration does not know, which the player then estimates. */
  const estimated = computed(() => steps.value.some(step => {
    const spoken = known(step.id)
    return spoken && stepPhrases(step).some(({ said, nth = 1 }) => !spoken.phrases?.some(phrase => phrase.said === said && phrase.nth === nth))
  }))

  const prepare = () => run(async signal => {
    const { id } = lecture()
    let left = Number.POSITIVE_INFINITY
    try {
      while (left > 0) {
        const { revision, narration, remaining } = await authoring.prepareNarration(id, signal)
        if (signal.aborted) return
        // The lesson changed meanwhile: what is missing now is another question.
        if (revision !== lecture().revision) return void reload()
        change({ narration })
        if (remaining >= left) throw new Error('A round of narration prepared nothing')
        left = remaining
      }
    } catch (error) {
      // A round that fails keeps what it made before.
      if (!signal.aborted) void reload()
      throw error
    }
    toast.success(i18n.t('lectureNarrationReady'))
  }, 'lectureNarrationFailed')

  return { total, done, missing: computed(() => total.value - done.value), estimated, busy, message, prepare, stop: cancel }
}
export type Narration = ReturnType<typeof useNarration>
