/**
 * Triangles filled into a picture with a depth at each of its pixels, so that shapes which touch or pass through each
 * other show exactly what is in front (design/lesson-3d.md). No page, canvas or library here.
 */

/** A picture being drawn: its pixels, and how near what each shows is (0 for nothing). */
export interface Raster { width: number; height: number; pixels: Uint32Array; near: Float32Array }
/** One corner of a triangle takes this many numbers: across, down, how near it is (one over its distance), and its light. */
export const cornerNumbers = 4
/** How much nearer something must be to cover what is there, as a share: of two faces in one place the first drawn stays. */
const nearer = 1 + 1e-5

/**
 * Fills the triangles `order` names by three corners each, when they face the reader. `shades` gives the pixel for each
 * light from 0 to 1, evenly.
 */
export function fillTriangles({ width, height, pixels, near }: Raster, corners: Float32Array, order: ArrayLike<number>, shades: Uint32Array) {
  const brightest = shades.length - 1
  for (let at = 0; at < order.length; at += 3) {
    const [a, b, c] = [order[at]! * cornerNumbers, order[at + 1]! * cornerNumbers, order[at + 2]! * cornerNumbers]
    const ax = corners[a]!, ay = corners[a + 1]!
    const abx = corners[b]! - ax, aby = corners[b + 1]! - ay, acx = corners[c]! - ax, acy = corners[c + 1]! - ay
    // Down the picture grows, so what faces the reader goes round the other way.
    const area = abx * acy - acx * aby
    if (!(area < 0)) continue
    const an = corners[a + 2]!, bn = corners[b + 2]! - an, cn = corners[c + 2]! - an
    const al = corners[a + 3]!, bl = corners[b + 3]! - al, cl = corners[c + 3]! - al
    const nearAcross = (bn * acy - cn * aby) / area, nearDown = (cn * abx - bn * acx) / area
    const lightAcross = (bl * acy - cl * aby) / area, lightDown = (cl * abx - bl * acx) / area
    const by = ay + aby, cy = ay + acy, bx = ax + abx, cx = ax + acx
    const top = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), bottom = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy) - 0.5) - 1)
    for (let y = top; y <= bottom; y++) {
      // A pixel is filled when its middle is within the triangle.
      const middle = y + 0.5
      let from = Infinity, to = -Infinity
      if (ay <= middle !== by <= middle) { const x = ax + abx * (middle - ay) / aby; from = Math.min(from, x); to = Math.max(to, x) }
      if (by <= middle !== cy <= middle) { const x = bx + (cx - bx) * (middle - by) / (cy - by); from = Math.min(from, x); to = Math.max(to, x) }
      if (cy <= middle !== ay <= middle) { const x = ax + acx * (middle - ay) / acy; from = Math.min(from, x); to = Math.max(to, x) }
      const start = Math.max(0, Math.ceil(from - 0.5)), end = Math.min(width, Math.ceil(to - 0.5))
      let depth = an + (start + 0.5 - ax) * nearAcross + (middle - ay) * nearDown
      let light = al + (start + 0.5 - ax) * lightAcross + (middle - ay) * lightDown
      for (let pixel = y * width + start, last = y * width + end; pixel < last; pixel++, depth += nearAcross, light += lightAcross) {
        if (depth <= near[pixel]! * nearer) continue
        near[pixel] = depth
        pixels[pixel] = shades[light <= 0 ? 0 : light >= 1 ? brightest : (light * brightest + 0.5) | 0]!
      }
    }
  }
}
