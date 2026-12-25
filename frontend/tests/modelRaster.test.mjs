import assert from 'node:assert/strict'
import test from 'node:test'
import { fillTriangles } from '../src/features/learning/objects/modelRaster.ts'

const [width, height] = [20, 10]
/** One colour for every light, or as many as `shades` has. */
const paint = (raster, corners, ...shades) => fillTriangles(raster, Float32Array.from(corners.flat()), corners.map((_, index) => index), Uint32Array.from(shades))
const blank = () => ({ width, height, pixels: new Uint32Array(width * height), near: new Float32Array(width * height) })
/** A rectangle facing the reader, `left` and `right` how near its two sides are. */
const sheet = (left, right = left, light = 1) => {
  const [a, b, c, d] = [[0, 0, left, light], [0, height, left, light], [width, height, right, light], [width, 0, right, light]]
  return [a, b, c, a, c, d]
}
const row = ({ pixels }) => [...pixels.slice(5 * width, 6 * width)]

test('shapes that pass through each other each show where they are in front, whichever is drawn first', () => {
  const crossed = [...Array(10).fill(2), ...Array(10).fill(1)]
  for (const order of [[1, 2], [2, 1]]) {
    const raster = blank()
    for (const shade of order) paint(raster, shade === 1 ? sheet(1, 3) : sheet(3, 1), shade)
    // They meet in the middle: the one nearer on the left shows there.
    assert.deepEqual(row(raster), crossed)
  }
})

test('two triangles that share a side leave no pixel between them, and none is filled twice', () => {
  const raster = blank()
  paint(raster, sheet(1), 7)
  assert.ok(raster.pixels.every(pixel => pixel === 7))
  const halves = [blank(), blank()]
  paint(halves[0], sheet(1).slice(0, 3), 1)
  paint(halves[1], sheet(1).slice(3), 1)
  assert.ok(halves[0].pixels.every((pixel, index) => pixel + halves[1].pixels[index] === 1))
})

test('what faces away or lies outside the picture draws nothing, and light runs evenly over a face', () => {
  const raster = blank()
  paint(raster, sheet(1).toReversed(), 5)
  paint(raster, sheet(1).map(([x, y, ...rest]) => [x + width, y, ...rest]), 5)
  assert.ok(raster.pixels.every(pixel => pixel === 0))
  const [a, b, c, , , d] = sheet(1)
  const lit = [a, b, c, a, c, d].map(([x, y, near]) => [x, y, near, x / width])
  paint(raster, lit, 0, 1, 2, 3)
  const shades = row(raster)
  assert.deepEqual([shades[0], shades.at(-1)], [0, 3])
  assert.deepEqual(shades, shades.toSorted())
})
