// Usage: pnpm licenses:report [--check]
// Writes THIRD_PARTY_LICENSES.csv: every production package the website and Workers ship, from the lockfile, fonts
// included. Run it after changing dependencies. Every licence must be one of
// `allowedLicenses` (no GPL, AGPL, LGPL or other strong or network copyleft licence); a dual licence passes when one of its
// choices does. It fails on anything else, and with `--check` (`pnpm check`) it also writes nothing and fails when the file
// differs from what it would write.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import satisfies from 'spdx-satisfies'

/**
 * The licences a shipped package may have. The rule: no GPL or AGPL code in the browser bundle or the Worker, and
 * no LGPL or other strong or network copyleft either. Permissive licences pass, whose terms a notice in this file meets,
 * and so does MPL-2.0, whose copyleft covers only the licensed files themselves: shipping them unmodified, with this notice
 * naming the package and where its source is, meets it.
 */
const allowedLicenses = [
  '0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BSL-1.0', 'CC0-1.0', 'ISC', 'MIT', 'MPL-2.0', 'OFL-1.1',
  'PSF-2.0', 'Python-2.0', 'Unlicense', 'Zlib',
]

/** Packages whose metadata does not name the licence their licence file grants, by name and version. */
const licenseFiles = {
  'khroma@2.1.0': { license: 'MIT', notes: 'license file; package.json names none' },
  'duck@0.1.12': { license: 'BSD-2-Clause', notes: 'LICENSE file; package.json says "BSD"' },
}

/**
 * The most output `pnpm licenses list` may print, in bytes (64 MiB): its JSON of every production package runs to megabytes,
 * above the default output buffer. The repository root, which runs this script, does not depend on the shared contract
 * and its byte units.
 */
const reportOutputBytes = 64 * 1024 * 1024

const report = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--json', '--prod', '--recursive'], { encoding: 'utf8', maxBuffer: reportOutputBytes }))
const packages = Object.values(report).flat()
  .filter(entry => !entry.name.startsWith('@testready/'))
  .flatMap(entry => entry.versions.map(version => ({
    name: entry.name, version, license: entry.license, url: entry.homepage ?? `https://www.npmjs.com/package/${entry.name}`, notes: '',
    ...licenseFiles[`${entry.name}@${version}`],
  })))
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }))

const allowed = license => {
  try {
    return satisfies(license, allowedLicenses)
  } catch {
    return false
  }
}
const refused = packages.filter(row => !allowed(row.license))
if (refused.length) {
  console.error(`Licences outside the allowed list (${allowedLicenses.join(', ')}):`)
  for (const row of refused) console.error(`  ${row.name}@${row.version}: ${row.license}`)
  console.error('Replace the dependency, or, if its licence file grants an allowed licence its metadata does not name, add it to `licenseFiles`.')
  process.exit(1)
}

const cell = value => /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
const rows = [['Name', 'Version', 'License', 'URL', 'Notes'], ...packages.map(row => [row.name, row.version, row.license, row.url, row.notes])]
const file = fileURLToPath(new URL('../THIRD_PARTY_LICENSES.csv', import.meta.url))
const csv = rows.map(row => row.map(cell).join(',')).join('\n') + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== csv) {
    console.error('THIRD_PARTY_LICENSES.csv does not match the dependencies: run `pnpm licenses:report`.')
    process.exit(1)
  }
  process.exit(0)
}
writeFileSync(file, csv)
console.log(`THIRD_PARTY_LICENSES.csv: ${packages.length} packages`)
