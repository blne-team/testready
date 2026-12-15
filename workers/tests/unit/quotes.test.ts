import { describe, expect, it } from 'vitest'
import { verifiedQuotations } from '../../src/tutor/quotes'

const passages: Record<number, string> = {
  1: 'Conductors shall be  copper or aluminum.\nAluminum conductors shall be terminated with rated connectors.',
  2: 'Table 2 gives the allowable ampacity — for copper conductors at 30 °C ambient.',
}
const check = (text: string) => verifiedQuotations(text, number => passages[number])

describe('tutor quotations', () => {
  it('keep a quotation that appears in its cited passage, after Unicode, whitespace and case normalization', () => {
    for (const text of [
      'The rule says "Conductors shall be copper or aluminum." [[source:1]]',
      'It reads “conductors shall be copper or aluminum”[[source:1]] here.',
      'Note «Table 2 gives the allowable ampacity - for copper conductors» [[source:2]].',
      'Quoted with a gap: "Conductors shall be … rated connectors" [[source:1]]',
    ]) expect(check(text)).toBe(text)
  })

  it('remove the quotation marks, keeping the words and citation, when the quote is not in the cited passage', () => {
    expect(check('The rule says "Conductors shall be copper only." [[source:1]]'))
      .toBe('The rule says Conductors shall be copper only. [[source:1]]')
    expect(check('“Copper conductors at 30 °C ambient” [[source:1]]')).toBe('Copper conductors at 30 °C ambient [[source:1]]')
    expect(check('An ellipsis keeps order: "rated connectors … Conductors shall be" [[source:1]]'))
      .toBe('An ellipsis keeps order: rated connectors … Conductors shall be [[source:1]]')
  })

  it('accept a quotation found in any of the passages cited after it, and unquote one citing an unknown passage', () => {
    expect(check('"for copper conductors at 30 °C" [[source:1]][[source:2]]')).toBe('"for copper conductors at 30 °C" [[source:1]][[source:2]]')
    expect(check('"copper or aluminum" [[source:9]]')).toBe('copper or aluminum [[source:9]]')
  })

  it('leave quotations without a citation right after them, and every other part of the reply, unchanged', () => {
    const text = 'You wrote "use Table 4", which suggests a different table. See "Table 2" in your copy and the rule [[source:2]].'
    expect(check(text)).toBe(text)
    expect(check('Two quotes: "made up" and "Table 2 gives" [[source:2]]')).toBe('Two quotes: "made up" and "Table 2 gives" [[source:2]]')
    expect(check('Two quotes: "Table 2 gives" and "made up" [[source:2]]')).toBe('Two quotes: "Table 2 gives" and made up [[source:2]]')
  })
})
