import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

/**
 * Design-system guard (`pnpm lint:ui`). Pages are built from shadcn-vue components in src/ui/components, lucide icons
 * and the theme tokens in src/ui/theme.css. These rules keep the legacy Material component classes, heroicons,
 * inline styles and raw --md-* colour values from coming back.
 */

/** Pages not yet moved to the design system. Remove a file from this list when it is migrated; never add one. */
const legacyPages = [
  'src/features/catalog/CatalogView.vue',
]

export default [
  { ignores: ['src/ui/components/**'] },
  ...pluginVue.configs['flat/base'],
  { files: ['src/**/*.ts'], languageOptions: { parser: tseslint.parser } },
  { files: ['src/**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } } },
  {
    files: ['src/**/*.{ts,vue}'],
    ignores: legacyPages,
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@heroicons/*'], message: 'Use @lucide/vue icons.' }] }],
      'vue/no-restricted-class': ['error', '/^btn-/', '/^input-outlined$/', '/^card-(elevated|outlined|filled)$/', '/^workspace-/', '/\\[rgb\\(var\\(--md-/'],
      'vue/no-static-inline-styles': ['error', { allowBinding: false }],
    },
  },
]
