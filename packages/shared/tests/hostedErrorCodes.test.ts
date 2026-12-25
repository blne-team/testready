import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostedErrorCodes } from '../src/base/errors.ts'

const workerSource = new URL('../../../workers/src', import.meta.url).pathname

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sources(join(directory, entry.name)) : entry.name.endsWith('.ts') ? [join(directory, entry.name)] : [])
}

const contractSource = new URL('../src', import.meta.url).pathname

// The type checks that the Worker answers only listed codes (`fail`, `errorBody`, and the named limits of the contract's
// schemas, `refusedAs`); this checks the list keeps none it no longer answers.
test('lists only error codes the Workers answer', () => {
  const source = sources(workerSource).map(file => readFileSync(file, 'utf8')).join('\n')
  // The contract's schemas name the limits they refuse by (`refusedAs`); the list of codes itself is not a use.
  const contract = sources(contractSource).filter(file => !file.endsWith('errors.ts')).map(file => readFileSync(file, 'utf8')).join('\n')
  assert.deepEqual(hostedErrorCodes.filter(code => !source.includes(`'${code}'`) && !contract.includes(`'${code}'`)), [])
  assert.equal(new Set(hostedErrorCodes).size, hostedErrorCodes.length)
})
