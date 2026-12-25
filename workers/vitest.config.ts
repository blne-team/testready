import { fileURLToPath } from 'node:url'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

const workers = fileURLToPath(new URL('.', import.meta.url))
/** Tests of pure functions, which run in Node without the Workers, their storage or the network doubles. */
const unitTests = 'tests/unit/**/*.test.ts'
/** What the largest requests cost in CPU time. */
const cpuTests = 'tests/cpu-budget.test.ts'

export default defineConfig(async () => {
  // The deployed schema, which each test file's database starts from (`tests/helpers/setup.ts`).
  const schema = await readD1Migrations({ projectPath: workers, migrationsDir: '.', migrationsPattern: 'schema.sql' })

  /** A project whose tests run on the Workers runtime, with the Workers, their storage and the network doubles. */
  const onWorkers = (name: string, groupOrder: number, files: { include: string[]; exclude?: string[] }) => ({
    plugins: [cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './tests/wrangler.jsonc' },
      miniflare: { bindings: { SCHEMA_MIGRATIONS: schema } },
    })],
    test: {
      name,
      ...files,
      setupFiles: ['tests/helpers/setup.ts'],
      sequence: { groupOrder },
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
  })

  return {
    test: {
      projects: [
        // The unit tests run first, on their own: they take no Workers, so they need no cap on how many run at once.
        { test: { name: 'unit', include: [unitTests], environment: 'node', sequence: { groupOrder: 0 } } },
        onWorkers('workers', 1, { include: ['tests/**/*.test.ts'], exclude: [unitTests, cpuTests] }),
        // The clock of these goes on while other tests hold the processor, so they run last, alone.
        onWorkers('cpu', 2, { include: [cpuTests] }),
      ],
    },
  }
})
