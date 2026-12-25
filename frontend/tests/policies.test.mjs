import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { runnerImport } from 'vite'

/**
 * The privacy policy and terms state the site's name, its limits and the interface's labels only through the
 * placeholders `PolicyView` fills (`policyValues`), so they never drift from the site and its pages: every placeholder is
 * one it fills, each locale uses the placeholders English uses, and no policy writes the product's name itself.
 */
const root = `${import.meta.dirname}/..`
const source = async path => (await runnerImport(path, { configFile: false, root })).module
const { policies, policyValues } = await source('/src/features/account/policies/index.ts')
const { product } = await source('/src/app/shell/product.ts')
const known = new Set(Object.keys(policyValues({ t: key => key, n: value => String(value) })))
const read = (locale, kind) => readFile(`${root}/src/features/account/policies/${locale}/${kind}.md`, 'utf8')
const placeholders = text => new Set([...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]))

for (const locale of Object.keys(policies)) {
  for (const kind of ['privacy', 'terms']) {
    test(`${locale} ${kind} states the site through its placeholders`, async () => {
      const text = await read(locale, kind)
      const used = placeholders(text)
      assert.deepEqual([...used].filter(name => !known.has(name)), [], 'unknown placeholders')
      assert.deepEqual([...used].sort(), [...placeholders(await read('en', kind))].sort(), 'placeholders differ from English')
      assert.equal(text.includes(product.name), false, `writes ${product.name} instead of {appName}`)
    })
  }
}
