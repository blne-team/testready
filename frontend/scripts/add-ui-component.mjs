// Usage: pnpm ui:add <component>...
// Adds shadcn-vue components into src/ui/components (see components.json). That folder holds generated files that are
// never edited by hand (customize through ui/theme.css or wrapper components), so shared dependencies such as button
// are regenerated rather than prompting. Add a component when a page first uses it.
import { execFileSync } from 'node:child_process'

const components = process.argv.slice(2)
if (!components.length) {
  console.error('Usage: pnpm ui:add <component> [...components]')
  process.exit(1)
}
execFileSync('npx', ['-y', 'shadcn-vue@2.9.0', 'add', ...components, '--yes', '--overwrite'], { stdio: 'inherit' })
