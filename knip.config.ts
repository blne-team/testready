import type { KnipConfig } from 'knip'

/**
 * `pnpm check:unused`: unused files, exports and dependencies across the workspace. `pnpm check` runs it twice: as is, and
 * with `--production`, which leaves tests out and so reports code that only tests use. A `!` marks production files.
 */
export default {
  workspaces: {
    '.': {
      entry: ['scripts/*.mjs!'],
    },
    frontend: {
      entry: ['scripts/*.mjs!'],
      project: ['src/**/*.{ts,vue,css}!', 'scripts/*.mjs!'],
      // Generated shadcn-vue components export more than the app uses.
      ignore: ['src/ui/components/**'],
      // The build copies each content language's trained data for text recognition from these packages by path
      // (`vite.config.ts`, `src/ui/documents/ocrFiles.ts`); nothing imports them.
      ignoreDependencies: ['@tesseract.js-data/*'],
    },
    workers: {
      // The sample course pack, which the local site loads by path, is a fixture of the tests too.
      entry: ['src/app.ts!', 'scripts/*.mjs!', 'tests/fixtures/course-pack/index.ts!', 'tests/worker.ts'],
      project: ['src/**/*.ts!', 'scripts/**/*.{mjs,ts}!', 'tests/fixtures/course-pack/*.ts!', 'tests/**/*.ts'],
    },
    e2e: {
      // The local site loads the model double by its file's name.
      entry: ['provider.ts'],
      project: ['**/*.ts'],
    },
    'packages/shared': {
      // The contracts' index is their public surface: an export no app imports is unused too.
      includeEntryExports: true,
      project: ['src/**/*.ts!', 'tests/**/*.ts'],
    },
  },
} satisfies KnipConfig
