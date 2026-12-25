import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { skillMarkdownField } from '../../src/teaching/skill-file'

const examples = join(import.meta.dirname, '../../../tutor-skills')

it.each(readdirSync(examples, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name))('the example %s can be imported as it is, and has its folder\'s name', name => {
  expect(skillMarkdownField.parse(readFileSync(join(examples, name, 'SKILL.md'), 'utf8')).name).toBe(name)
})
