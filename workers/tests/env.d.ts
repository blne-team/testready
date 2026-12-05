import type { D1Migration } from 'cloudflare:test'
import type { Bindings } from '../src/platform/http'

declare global {
  namespace Cloudflare {
    /** Bindings of the test Worker in `wrangler.jsonc`: the site and app bindings plus the test migrations. */
    interface Env extends Bindings {
      SITE: Fetcher
      APP: Fetcher
      ASSETS: Fetcher
      LOGIN_LIMIT: RateLimit
      LECTURE_RECORDINGS: R2Bucket
      MATERIAL_DOCUMENTS: R2Bucket
      BOARD_MEDIA: R2Bucket
      LEARNING_AI_LIMIT: RateLimit
      AI_PROVIDER_KEYS: string
      FISH_API_KEY: string
      PI_IMAGE_KEY: string
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}
