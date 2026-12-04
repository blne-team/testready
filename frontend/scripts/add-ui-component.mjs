// Usage: pnpm ui:add <component>...
// Adds shadcn-vue components into src/ui/components (see components.json), then points their `cn` helper import at
// src/ui/lib/utils. shadcn-vue 2.9.0 writes `import { cn } from "cn"` regardless of the configured utils alias.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const components = process.argv.slice(2)
if (!components.length) {
  console.error('Usage: pnpm ui:add <component> [...components]')
  process.exit(1)
}
// src/ui/components holds generated files that are never edited by hand (customize through ui/theme.css or wrapper
// components), so shared dependencies such as button are regenerated rather than prompting.
execFileSync('npx', ['-y', 'shadcn-vue@2.9.0', 'add', ...components, '--yes', '--overwrite'], { stdio: 'inherit' })

const root = new URL('../src/ui/components', import.meta.url).pathname
const files = dir => readdirSync(dir).flatMap(name => statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)])
for (const file of files(root).filter(file => /\.(vue|ts)$/.test(file))) {
  const source = readFileSync(file, 'utf8')
  const fixed = source.replaceAll('from "cn"', 'from "@/ui/lib/utils"')
  if (fixed !== source) writeFileSync(file, fixed)
}
