import type { AccountExport, AccountExportRecord } from '@testready/shared'
import { readWhole } from '@/app/paging'
import { product } from '@/app/product'
import { useRequestTask } from '@/app/useRequestTask'
import { downloadFile } from '@/ui/download'
import { accountApi } from './api'

/**
 * Downloads the account's own records as one JSON file (`AccountExport`), read page by page. Settings remounts when the
 * signed-in account changes, which abandons an export in flight; each page also names the account it read, and an export
 * whose pages name different accounts (the browser's session changed between two requests) fails rather than mix their
 * records.
 */
export function useDataExport() {
  const { busy, message, run } = useRequestTask()

  function download() {
    return run(async signal => {
      let accountId: string | undefined
      const { first, rows: records } = await readWhole(async (cursor, abort) => {
        const page = await accountApi.dataExport(cursor, abort)
        accountId ??= page.accountId
        if (page.accountId !== accountId) throw new Error('The account changed during the export')
        return page
      }, page => ({ rows: page.records }), signal)
      if (signal.aborted) return
      const document: AccountExport<AccountExportRecord> = { accountId: first.accountId, exportedAt: new Date().toISOString(), records }
      downloadFile(`${product.name.toLowerCase()}-data.json`, new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }))
    }, 'accountExportError')
  }

  return { busy, message, download }
}
