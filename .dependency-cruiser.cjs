/**
 * Module boundaries, checked by `pnpm boundaries` (part of `pnpm check`). design/source-map.md describes the layout these rules keep.
 */

/** Worker modules, lowest first: each may import only modules below it. `app.ts` and `site.ts` sit on top. */
const workerLayers = ['platform', 'access', 'ai', 'sign-in', 'catalog', 'teaching', 'learning', 'practice', 'management', 'mcp', 'assistant', 'export']

const layerRules = workerLayers.map((layer, index) => ({
  name: `worker-layer-${layer}`,
  comment: `${layer} may import only the Worker modules below it (${workerLayers.slice(0, index).join(', ') || 'none'}).`,
  severity: 'error',
  from: { path: `^workers/src/${layer}/` },
  to: { path: ['^workers/src/(app|site)\\.ts$', ...workerLayers.slice(index + 1).map(higher => `^workers/src/${higher}/`)] },
}))

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'Modules form a graph without cycles; generated shadcn-vue components are exempt.',
      severity: 'error',
      from: { pathNot: '^frontend/src/ui/components/' },
      to: { circular: true },
    },
    ...layerRules,
    {
      name: 'features-stay-apart',
      comment: 'A frontend feature never imports another feature; shared pieces move to app/, lesson/ or ui/.',
      severity: 'error',
      from: { path: '^frontend/src/features/([^/]+)/' },
      to: { path: '^frontend/src/features/', pathNot: '^frontend/src/features/$1/' },
    },
    {
      name: 'shared-frontend-code-without-features',
      comment: 'app/, assistant/, lesson/, ui/ and i18n/ serve every feature, so they import none (the router alone wires features in).',
      severity: 'error',
      from: { path: '^frontend/src/(app|assistant|lesson|ui|i18n)/', pathNot: '^frontend/src/app/router\\.ts$' },
      to: { path: '^frontend/src/features/' },
    },
    {
      name: 'lesson-below-the-assistant',
      comment: 'The lesson player and its board serve the assistant and the features, and know neither.',
      severity: 'error',
      from: { path: '^frontend/src/lesson/' },
      to: { path: '^frontend/src/(assistant|features)/' },
    },
    {
      name: 'contracts-stand-alone',
      comment: 'The shared contracts import neither app.',
      severity: 'error',
      from: { path: '^packages/shared/' },
      to: { path: '^(frontend|workers)/' },
    },
    {
      name: 'apps-stay-apart',
      comment: 'The frontend and the Workers share only @testready/shared.',
      severity: 'error',
      from: { path: '^(frontend|workers)/' },
      to: { path: '^(frontend|workers)/', pathNot: '^$1/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(node_modules|dist)/|\\.d\\.ts$' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'frontend/tsconfig.app.json' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default'], extensions: ['.ts', '.vue', '.mjs', '.js', '.json'] },
  },
}
