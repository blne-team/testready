import { readFile } from 'node:fs/promises'
import { test as setup } from '@playwright/test'
import { join, Staff } from './people.ts'
import { hearing, seeing } from './provider.ts'
import { linksFile, ownerState } from './site.ts'
import { wordsOf } from './words.ts'

setup('the owner joins with the link they were sent, and connects what it runs on', async ({ page }) => {
  const { owner } = JSON.parse(await readFile(linksFile, 'utf8')) as { owner: string }
  await join(page, owner, await wordsOf('en'))
  await page.context().storageState({ path: ownerState })
  const staff = await Staff.open(page.request)
  await staff.model(seeing)
  await staff.hears(hearing)
})
