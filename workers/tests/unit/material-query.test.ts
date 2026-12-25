import { expect, it } from 'vitest'
import { materialQuery } from '../../src/catalog/materials/material-text'

it('leaves out the common words of the content language from material searches', () => {
  expect(materialQuery('the circuit and the load', 'en')).toBe('"circuit" OR "load"')
  expect(materialQuery('le circuit et la charge', 'fr')).toBe('"circuit" OR "charge"')
  expect(materialQuery('le circuit', 'en')).toBe('"le" OR "circuit"')
})
