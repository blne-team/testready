import type { D1Migration } from 'cloudflare:test'
import type { Bindings } from '../src/platform/http'

declare global {
  namespace Cloudflare {
    /** Bindings of the test Worker in `wrangler.jsonc`: the site and app bindings plus the test migrations. */
    interface Env extends Bindings {
      SITE: Fetcher
      APP: Fetcher
      LOGIN_LIMIT: RateLimit
      LEARNING_AI_LIMIT: RateLimit
      /** The deployed schema, which every test file's database starts from. */
      SCHEMA_MIGRATIONS: D1Migration[]
      /** A database with only the schema, for reading the settings a new deployment starts with. */
      FRESH_DB: D1Database
      /** A database for loading a course pack into a fresh schema. */
      COURSE_DB: D1Database
      /** The schema, then the statements of `catalog-sql.mjs --course` for the fixture pack in `fixtures/course-pack/`. */
      COURSE_MIGRATIONS: D1Migration[]
      /** A database of the platform redesign's schema (`design/models/schema.sql`), which the areas of phase 1 move to one at a time. */
      TARGET_DB: D1Database
      TARGET_MIGRATIONS: D1Migration[]
    }
  }
}
