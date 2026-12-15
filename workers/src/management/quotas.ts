import type { AccountQuotas } from '@testready/shared'
import { accountQuotasJson, personalQuotasJson, quotaSource } from '../platform/quotas'
import { fileUse } from '../learning/stored-file-uses'
import { textUse } from '../learning/text-use'

/**
 * SQL: account `account`'s quotas as Users shows them to the owner, an `AccountQuotas` in JSON: its own, the ones that
 * apply and where they come from, and the bytes of files (`fileUse`, counting files within their claim window since
 * `windowStart`) and of text (`textUse`) it keeps now.
 */
export const accountQuotasView = (account: string, windowStart: string) => `json_object('personal', json(${personalQuotasJson(account)}),
  'effective', json(${accountQuotasJson(account)}), 'source', ${quotaSource(account)},
  'fileUsed', ${fileUse(account, windowStart)}, 'textUsed', ${textUse(account)})`

/** The `accountQuotasView` column of a row. */
export const accountQuotasOf = (json: string) => JSON.parse(json) as AccountQuotas
