import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostedErrorCodes } from '../src/errors.ts'

const workerSource = new URL('../../../workers/src', import.meta.url).pathname

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sources(join(directory, entry.name)) : entry.name.endsWith('.ts') ? [join(directory, entry.name)] : [])
}

test('lists every error code the application Worker returns', () => {
  const emitted = new Set<string>()
  for (const file of sources(workerSource)) {
    const text = readFileSync(file, 'utf8')
    for (const [, code] of text.matchAll(/\berror: '([a-z_]+)'/g)) emitted.add(code!)
    for (const [, code] of text.matchAll(/requestBodyLimit\([^)]*'([a-z_]+)'\)/g)) emitted.add(code!)
  }
  const known: readonly string[] = hostedErrorCodes
  assert.deepEqual([...emitted].filter(code => !known.includes(code)).sort(), [])
  assert.equal(new Set(known).size, known.length)
})
