import { createEventHook } from '@vueuse/core'
import { defineStore } from 'pinia'
import { toast } from 'vue-sonner'
import type { Course } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { showOnHome } from './courses'
import { useSession } from './session'
import { requestMessage } from './useRequestTask'

/**
 * Puts courses on the person's Home and takes them off, which they can undo. It outlives the card they chose on, which goes
 * from Home with its course, and the page they were on: whichever page is open hears of the change through `onChanged`.
 */
export const useHomeChoice = defineStore('homeChoice', () => {
  const session = useSession()
  const i18n = useI18nStore()
  const changed = createEventHook<Course>()

  async function choose(id: string, shown: boolean, undoing = false) {
    try {
      const { course } = await showOnHome(id, shown, new AbortController().signal)
      // One message for each course, so that what there is to undo is always the last choice.
      if (undoing) toast.dismiss(id)
      else toast.success(i18n.t(shown ? 'courseAdded' : 'courseTakenOff', { title: course.title }), { id, action: { label: i18n.t('commonUndo'), onClick: () => void choose(id, !shown, true) } })
      void changed.trigger(course)
    } catch (error) {
      session.handleDenied(error)
      toast.error(i18n.t(requestMessage(error, 'commonSaveError')))
    }
  }
  return { choose, onChanged: changed.on }
})
