import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'

const { initials } = (await runnerImport('/src/ui/text/initials.ts', { configFile: false, root: `${import.meta.dirname}/..` })).module
const shown = (...args) => initials(...args).replaceAll('\u200c', '')

test('a name is pictured by the first letters of its words, whatever it is written in', () => {
  assert.equal(shown('ada lovelace', 'en'), 'A')
  assert.deepEqual(['  Northside  Trade School ', 'Acme', 'istanbul okulu', '北区 学校', '𝒜cme', ''].map(name => shown(name, name.startsWith('ist') ? 'tr' : 'en', 2)), ['NT', 'A', 'İO', '北学', '𝒜', ''])
  // Two Arabic letters stand side by side, and do not join.
  assert.equal(initials('مدرسة الشمال', 'ar', 2), 'م\u200cا')
})
