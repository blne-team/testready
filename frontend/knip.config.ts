import type { KnipConfig } from 'knip'

/** `pnpm check:unused`. Generated shadcn-vue components in src/ui/components export more than the app uses. */
export default {
  entry: ['scripts/*.mjs'],
  project: ['src/**/*.{ts,vue,css}', 'scripts/*.mjs'],
  ignore: ['src/ui/components/**'],
  compilers: {
    // Follow CSS @import and @plugin so packages used only from stylesheets count as used.
    css: (text: string) => [...text.matchAll(/(?<=@)(?:import|plugin)[^;]+/g)].join('\n').replace('plugin', 'import'),
  },
} satisfies KnipConfig
