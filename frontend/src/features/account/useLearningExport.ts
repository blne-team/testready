import { onUnmounted, ref } from 'vue'
import type { LearningExportRecord } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import { accountApi } from './api'

/** How long the download link stays valid; browsers start the download asynchronously after the click. */
const downloadLinkLifetime = 1000

/**
 * Downloads the account's own Learning records as JSON, page by page. It stops if the signed-in account changes
 * mid-export so one account's records never reach another's download.
 */
export function useLearningExport() {
  const session = useHostedSession()
  const controller = new AbortController()
  const exporting = ref(false)
  const failed = ref(false)
  onUnmounted(() => controller.abort())

  async function download() {
    const owner = session.account?.id
    if (!owner || exporting.value) return
    exporting.value = true
    failed.value = false
    const { signal } = controller
    try {
      const records: LearningExportRecord[] = []
      let cursor: string | null = null
      do {
        const page = await accountApi.learningExport(cursor, signal)
        if (signal.aborted) return
        if (page.accountId !== owner || session.account?.id !== owner) throw new Error('Account changed')
        records.push(...page.records)
        cursor = page.nextCursor
      } while (cursor)
      const url = URL.createObjectURL(new Blob([JSON.stringify({ records }, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'testready-learning.json'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), downloadLinkLifetime)
    } catch {
      if (!signal.aborted) failed.value = true
    } finally {
      exporting.value = false
    }
  }

  return { exporting, failed, download }
}
