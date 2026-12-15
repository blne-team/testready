import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'

/**
 * Every message that takes a count lists one branch per CLDR plural category of its locale, which `pluralRules`
 * (src/i18n/messages.ts) selects by `Intl.PluralRules`. A message with fewer branches throws when a count selects a
 * missing one.
 */
const source = async path => (await runnerImport(path, { configFile: false, root: `${import.meta.dirname}/..` })).module
const { pluralRules } = await source('/src/i18n/messages.ts')
const { en } = await source('/src/i18n/en.ts')
const countKeys = Object.keys(en).filter(key => en[key].includes(' | '))

for (const locale of Object.keys(pluralRules)) {
  test(`${locale} count messages have one branch per plural category`, async () => {
    const messages = (await source(`/src/i18n/${locale}.ts`))[locale]
    const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories.length
    const wrong = countKeys.filter(key => messages[key].split(' | ').length !== categories)
    assert.deepEqual(wrong, [], `${locale} has ${categories} plural categories`)
  })
}
