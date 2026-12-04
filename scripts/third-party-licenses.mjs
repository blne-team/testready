// Usage: pnpm licenses:report
// Writes THIRD_PARTY_LICENSES.csv: every production package the website and Workers ship, from the lockfile, plus the
// bundled assets that do not come from a package. Run it after changing dependencies.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const assets = [
  { category: 'Font', name: 'Inter (latin subset)', version: '', license: 'OFL-1.1', url: 'https://github.com/rsms/inter', notes: 'frontend/public/fonts/inter' },
  { category: 'Model', name: 'PaddleOCR detection, recognition and dictionary (ppu-paddle-ocr V6 tiny)', version: '', license: 'Apache-2.0', url: 'https://github.com/PaddlePaddle/PaddleOCR', notes: 'Downloaded into frontend/public/ocr by scripts/fetch-ocr-models.mjs' },
]

const report = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--json', '--prod', '--recursive'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
const packages = Object.values(report).flat()
  .filter(entry => !entry.name.startsWith('@testready/'))
  .flatMap(entry => entry.versions.map(version => ({
    category: 'npm', name: entry.name, version, license: entry.license, url: entry.homepage ?? `https://www.npmjs.com/package/${entry.name}`, notes: '',
  })))
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }))

const cell = value => /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
const rows = [['Category', 'Name', 'Version', 'License', 'URL', 'Notes'], ...[...packages, ...assets].map(row =>
  [row.category, row.name, row.version, row.license, row.url, row.notes])]
writeFileSync(fileURLToPath(new URL('../THIRD_PARTY_LICENSES.csv', import.meta.url)), rows.map(row => row.map(cell).join(',')).join('\n') + '\n')
console.log(`THIRD_PARTY_LICENSES.csv: ${packages.length} packages, ${assets.length} assets`)
