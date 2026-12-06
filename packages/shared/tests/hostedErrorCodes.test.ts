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

const texts = sources(workerSource).map(file => readFileSync(file, 'utf8'))
const known: readonly string[] = hostedErrorCodes

test('lists every error code the application Worker returns', () => {
  const emitted = new Set<string>()
  for (const text of texts) {
    // Each code an `error` field can hold, such as `error: 'not_found'` or `error: changed ? 'canvas_changed' : 'not_found'`,
    // but not the values it compares; logged errors are not responses.
    for (const line of text.split('\n').filter(line => !line.includes('console.'))) {
      for (const [, value] of line.matchAll(/\berror: ([^,}]+)/g)) for (const [, code] of value!.matchAll(/(?<![=!]==\s*)'([a-z_]+)'/g)) emitted.add(code!)
    }
    for (const [, code] of text.matchAll(/requestBodyLimit\([^)]*'([a-z_]+)'\)/g)) emitted.add(code!)
  }
  assert.deepEqual([...emitted].filter(code => !known.includes(code)).sort(), [])
  assert.equal(new Set(known).size, known.length)
})

test('lists only error codes the application Worker returns', () => {
  const source = texts.join('\n')
  assert.deepEqual(known.filter(code => !source.includes(`'${code}'`)), [])
})
