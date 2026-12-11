import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

const workers = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig(async () => {
  // Every test starts from the deployed schema plus the catalog seed that `catalog-sql.mjs` generates for D1.
  const schema = await readD1Migrations({ projectPath: workers, migrationsDir: '.', migrationsPattern: 'schema.sql' })
  const seed = execFileSync(process.execPath, ['scripts/catalog-sql.mjs'], { cwd: workers, encoding: 'utf8' })
  const migrations = [...schema, { name: 'catalog-seed.sql', queries: seed.trim().split('\n') }]
  // A small course pack as `catalog-sql.mjs --course` loads one into a fresh schema.
  const course = execFileSync(process.execPath, ['scripts/catalog-sql.mjs', '--course', 'tests/fixtures/course-pack'], { cwd: workers, encoding: 'utf8' })
  const courseMigrations = [...schema, { name: 'course-pack.sql', queries: course.trim().split('\n') }]

  return {
    plugins: [cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './tests/wrangler.jsonc' },
      miniflare: { bindings: { TEST_MIGRATIONS: migrations, COURSE_MIGRATIONS: courseMigrations } },
    })],
    test: {
      include: ['tests/**/*.test.ts'],
      setupFiles: ['tests/helpers/setup.ts'],
      // Each test is an integration test: it rebuilds the schema and seed, signs its accounts in and builds its content
      // through both Workers, which takes several seconds, longer than Vitest's unit-test default of five.
      testTimeout: 30_000,
      // Each test runtime is a workerd process running both Workers with their storage; more than a quarter of the cores'
      // worth of them starve one another, and the longest integration tests then run past the timeout.
      maxWorkers: '25%',
      // A runtime that goes on to another test file asks for every module Vitest has cached on disk, and the Workers pool
      // sends their code to workerd in one WebSocket message, past workerd's message limit. Without the disk cache each
      // module is fetched on its own, as for a runtime's first file.
      fsModuleCache: false,
    },
  }
})
