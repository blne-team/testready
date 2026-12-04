import { onUnmounted, ref } from 'vue'
import { useHostedSession } from '@/app/session'

/** How long the download link stays valid; browsers start the download asynchronously after the click. */
const downloadLinkLifetime = 1000

/** One page of an account's own records, as the Worker's export routes return them. */
interface ExportPage<Row> { accountId: string; rows: Row[]; nextCursor: string | null }

/**
 * Downloads the account's own records as a JSON file, page by page. It stops if the signed-in account changes
 * mid-export so one account's records never reach another's download.
 */
export function useDataExport<Row>(options: {
  page: (cursor: string | null, signal: AbortSignal) => Promise<ExportPage<Row>>
  file: string
  document: (accountId: string, rows: Row[]) => unknown
}) {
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
      const rows: Row[] = []
      let cursor: string | null = null
      do {
        const page: ExportPage<Row> = await options.page(cursor, signal)
        if (signal.aborted) return
        if (page.accountId !== owner || session.account?.id !== owner) throw new Error('Account changed')
        rows.push(...page.rows)
        cursor = page.nextCursor
      } while (cursor)
      const data = JSON.stringify(options.document(owner, rows), null, 2)
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = options.file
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
