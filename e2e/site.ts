import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'

/** Where the site under test runs, beside a preview someone may have open on its own port, and what a run leaves behind. */
export const port = 8791
export const origin = `http://localhost:${port}`
export const organizationSlug = 'northfield'
export const results = fileURLToPath(new URL('.results', import.meta.url))
mkdirSync(results, { recursive: true })
export const linksFile = `${results}/links.json`
/** The signed-in owner's cookies, which the tests set people up with. */
export const ownerState = `${results}/owner.json`
