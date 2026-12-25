import { defineStore } from 'pinia'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { showOnHome } from './courses'
import { useKept } from '../requests/data'
import { useSession } from '../access/session'
import { requestMessage } from '../requests/useRequestTask'

/**
 * Puts courses on the person's Home and takes them off, which they can undo. It outlives the card they chose on, which goes
 * from Home with its course, and the page they were on.
 */
export const useHomeChoice = defineStore('homeChoice', () => {
  const [session, i18n, kept] = [useSession(), useI18nStore(), useKept()]

  async function choose(id: string, shown: boolean, undoing = false) {
    try {
      const { course } = await showOnHome(id, shown, new AbortController().signal)
      // One message for each course, so that what there is to undo is always the last choice.
      if (undoing) toast.dismiss(id)
      else toast.success(i18n.t(shown ? 'courseAdded' : 'courseTakenOff', { title: course.title }), { id, action: { label: i18n.t('commonUndo'), onClick: () => void choose(id, !shown, true) } })
      await kept.renew()
    } catch (error) {
      session.handleDenied(error)
      toast.error(i18n.t(requestMessage(error, 'commonSaveError')))
    }
  }
  return { choose }
})
