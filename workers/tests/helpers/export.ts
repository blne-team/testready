import { expect } from 'vitest'
import type { AccountDataExportPage, AccountExportRecord } from '@testready/shared'
import { api, call } from './api'

export const exportPath = `${api}/account/export`

/** The account export's pages for `cookie`, read to the last one; each page names the same account. */
export async function exportPages(cookie: string) {
  const pages: AccountDataExportPage[] = []
  let cursor: string | null = null
  do {
    const response = await call(`${exportPath}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { cookie })
    expect(response.status).toBe(200)
    const page = await response.json() as AccountDataExportPage
    pages.push(page)
    cursor = page.nextCursor
  } while (cursor)
  expect(new Set(pages.map(page => page.accountId)).size).toBe(1)
  return pages
}

/** Every record the account export holds for `cookie`, in export order. */
export const exportedRecords = async (cookie: string) => (await exportPages(cookie)).flatMap(page => page.records)

type Exported<Kind extends AccountExportRecord['kind']> = Extract<AccountExportRecord, { kind: Kind }>

/** The exported attempts for `cookie`, each with its exported answers. */
export async function exportedAttempts(cookie: string) {
  const records = await exportedRecords(cookie)
  const answers = records.filter((record): record is Exported<'answer'> => record.kind === 'answer')
  return records.filter((record): record is Exported<'attempt'> => record.kind === 'attempt')
    .map(attempt => ({ ...attempt, answers: answers.filter(answer => answer.attemptId === attempt.id) }))
}
