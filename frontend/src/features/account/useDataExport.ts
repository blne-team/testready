import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import type { MessageKey } from '@/i18n/messages'
import { downloadFile } from '@/ui/download'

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
  error: MessageKey
}) {
  const session = useHostedSession()
  const { busy, message, run } = useRequestTask()

  function download() {
    const owner = session.account?.id
    if (!owner) return
    return run(async signal => {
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
      downloadFile(options.file, new Blob([data], { type: 'application/json' }))
    }, options.error)
  }

  return { busy, message, download }
}
