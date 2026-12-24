import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

const workers = fileURLToPath(new URL('.', import.meta.url))
/** Tests of pure functions, which run in Node without the Workers, their storage or the network doubles. */
const unitTests = 'tests/unit/**/*.test.ts'

export default defineConfig(async () => {
  // The deployed schema, which each test file's database starts from (`tests/helpers/setup.ts`), and the same schema with
  // the sample course pack as `catalog-sql.mjs --course` loads it, which the course-pack test loads into a database of its own.
  const schema = await readD1Migrations({ projectPath: workers, migrationsDir: '.', migrationsPattern: 'schema.sql' })
  // The schema phase 1 of the platform redesign moves to; the deployed one goes when the last area has moved.
  const target = await readD1Migrations({ projectPath: workers, migrationsDir: '../design/models', migrationsPattern: '../design/models/schema.sql' })
  const course = execFileSync(process.execPath, ['scripts/catalog-sql.mjs', '--course', 'tests/fixtures/course-pack'], { cwd: workers, encoding: 'utf8' })
  const courseMigrations = [...schema, { name: 'course-pack.sql', queries: course.trim().split('\n') }]

  return {
    test: {
      projects: [
        // The unit tests run first, on their own: they take no Workers, so they need no cap on how many run at once.
        { test: { name: 'unit', include: [unitTests], environment: 'node', sequence: { groupOrder: 0 } } },
        {
          plugins: [cloudflareTest({
            remoteBindings: false,
            wrangler: { configPath: './tests/wrangler.jsonc' },
            miniflare: { bindings: { SCHEMA_MIGRATIONS: schema, COURSE_MIGRATIONS: courseMigrations, TARGET_MIGRATIONS: target } },
          })],
          test: {
            name: 'workers',
            include: ['tests/**/*.test.ts'],
            exclude: [unitTests],
            setupFiles: ['tests/helpers/setup.ts'],
            sequence: { groupOrder: 1 },
            // Each test is an integration test: it signs its accounts in, builds its content and makes its requests through
            // both Workers, which can take longer than Vitest's unit-test default of five seconds.
            testTimeout: 30_000,
            // Each test runtime is a workerd process running both Workers with their storage; more than half the cores'
            // worth of them starve one another, and the longest integration tests then run past the timeout.
            maxWorkers: '50%',
            // A runtime that goes on to another test file asks for every module Vitest has cached on disk, and the Workers
            // pool sends their code to workerd in one WebSocket message, past workerd's message limit. Without the disk
            // cache each module is fetched on its own, as for a runtime's first file.
            fsModuleCache: false,
          },
        },
      ],
    },
  }
})
