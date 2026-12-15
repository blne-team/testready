import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

/**
 * Design-system guard (`pnpm --dir frontend run lint`). Pages are built from shadcn-vue components in src/ui/components, lucide icons
 * and the theme tokens in src/ui/theme.css. These rules keep the legacy Material component classes, heroicons,
 * inline styles and raw --md-* colour values from coming back.
 */

export default [
  { ignores: ['src/ui/components/**'] },
  ...pluginVue.configs['flat/base'],
  { files: ['src/**/*.ts'], languageOptions: { parser: tseslint.parser } },
  { files: ['src/**/*.vue'], languageOptions: { parserOptions: { parser: tseslint.parser } } },
  {
    files: ['src/**/*.{ts,vue}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@heroicons/*'], message: 'Use @lucide/vue icons.' }] }],
      'vue/no-restricted-class': ['error', '/^btn-/', '/^input-outlined$/', '/^card-(elevated|outlined|filled)$/', '/^workspace-/', '/\\[rgb\\(var\\(--md-/'],
      'vue/no-static-inline-styles': ['error', { allowBinding: false }],
    },
  },
]
