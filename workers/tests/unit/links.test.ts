import { newId } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { knownLinks } from '../../src/assistant/links'

const [known, other] = [newId(), newId()], pages = '#/o/north'
const kept = (address: string) => knownLinks(`See [this](${address}).`, new Set([known]), pages)

describe('the links of a reply', () => {
  it.each([`#/o/north/practice/${known}`, `/o/north/practice/${known}`, ` \`/o/north/practice/${known}\` `, `<#/o/north/practice/${known}>`, `https://made-up.example/#/o/north/practice/${known}`])('leads to our own page from %s', address => {
    expect(kept(address)).toBe(`See [this](#/o/north/practice/${known}).`)
  })
  it('keeps the section of a material, and a page without an id', () => {
    expect(kept(`#/o/north/materials/${known}?section=${known}`)).toContain(`(#/o/north/materials/${known}?section=${known})`)
    expect(kept('#/o/north/exams')).toContain('(#/o/north/exams)')
  })
  it.each([`#/o/north/practice/${other}`, `#/o/south/practice/${known}`, 'https://elsewhere.example', 'javascript:alert(1)', '#/o/north/', ''])('leaves the words of %s without a link', address => {
    expect(kept(address)).toBe('See this.')
  })
})
