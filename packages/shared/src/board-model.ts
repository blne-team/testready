import { z } from 'zod'
import { boardObjectLimits, lessonId, wordsField, type Motion } from './board-object.ts'
import { issueParams } from './schema-issues.ts'

/**
 * A 3D model of a lesson page (design/lesson-3d.md): named parts made of simple shapes, as data. A learner turns it, and a
 * lesson turns or slides its parts and looks at it from named places. Lengths are in units of the author's choosing, as
 * the model is fitted to its box: x runs to the right, y up and z towards the reader.
 */

/**
 * Bounds of a model: a part's `shapes` count toward one limit for the model, as each is drawn anew in every picture of it.
 * Coordinates lie within `coordinate` of the middle.
 */
export const modelLimits = { parts: 24, shapes: 120, views: 8, coordinate: 100, outline: 64 } as const

/** What a shape is made of, by a name that reads on any board: plain colours, and materials as they look. */
export const modelColors = ['red', 'blue', 'green', 'yellow', 'violet', 'white', 'grey', 'dark', 'copper', 'brass', 'steel', 'wood'] as const
export type ModelColor = typeof modelColors[number]

const coordinate = z.number().min(-modelLimits.coordinate).max(modelLimits.coordinate)
const length = z.number().positive().max(modelLimits.coordinate)
const point = z.tuple([coordinate, coordinate, coordinate])
export type ModelPoint = z.infer<typeof point>
const axis = z.enum(['x', 'y', 'z'])
export type ModelAxis = z.infer<typeof axis>
const color = { color: z.enum(modelColors) }
const shape = z.discriminatedUnion('shape', [
  /** A box of a width, height and depth about its middle, turned about its own axes by `turn`, in degrees. */
  z.strictObject({ shape: z.literal('box'), size: z.tuple([length, length, length]), at: point, turn: z.tuple([z.number(), z.number(), z.number()]).optional(), ...color }),
  z.strictObject({ shape: z.literal('ball'), radius: length, at: point, ...color }),
  /** A round bar from one point to another, and with `tip` a cone, whose end has that radius (0 for a point). */
  z.strictObject({ shape: z.literal('rod'), radius: length, from: point, to: point, tip: z.number().min(0).max(modelLimits.coordinate).optional(), ...color })
    .refine(({ from, to }) => from.some((value, index) => value !== to[index]), { message: 'A rod runs between two different points', params: issueParams('model_rod') }),
  /** A round ring about an axis: `radius` to the middle of its bar, which is `bar` in radius. */
  z.strictObject({ shape: z.literal('ring'), radius: length, bar: length, at: point, axis, ...color }),
  /** A flat outline, x, y pairs in order round it, `thickness` deep, facing along an axis. */
  z.strictObject({ shape: z.literal('plate'), outline: z.array(z.tuple([coordinate, coordinate])).min(3).max(modelLimits.outline), thickness: length, at: point, axis, ...color }),
])
export type ModelShape = z.infer<typeof shape>

const part = z.strictObject({
  id: lessonId, text: wordsField(boardObjectLimits.labelChars), shapes: z.array(shape).min(1),
  /** The line it turns about: through `about`, along `axis`. */
  turns: z.strictObject({ axis, about: point.optional() }).optional(),
  /** How far it slides from where it stands, once it has slid all the way. */
  slides: point.optional(),
})
export type ModelPart = z.infer<typeof part>
/** What moves a part: it always fades, and it turns and slides only as it says. */
export const modelPartMotion = ({ turns, slides }: Pick<ModelPart, 'turns' | 'slides'>): Motion =>
  ['opacity', ...turns ? ['rotate' as const] : [], ...slides ? ['value' as const] : []]

/** Where a model is looked at from: round it by `yaw`, from straight ahead, and up by `tilt`, in degrees. */
const viewpoint = { yaw: z.number().min(-360).max(360), tilt: z.number().min(-90).max(90) }
export type ModelViewpoint = z.infer<z.ZodObject<typeof viewpoint>>
const view = z.strictObject({ id: lessonId, text: wordsField(boardObjectLimits.labelChars), ...viewpoint })
export type ModelView = z.infer<typeof view>
/** Where a model without views of its own is looked at from. */
export const modelViewpoint: ModelViewpoint = { yaw: 35, tilt: 20 }

const distinct = (values: { id: string }[], context: z.RefinementCtx) => values.forEach(({ id }, index) => {
  if (values.findIndex(other => other.id === id) !== index) {
    context.addIssue({ code: 'custom', path: [index, 'id'], message: `The id "${id}" is used twice`, params: issueParams('id_taken', { id }) })
  }
})
export const modelFields = {
  alt: wordsField(boardObjectLimits.altChars),
  parts: z.array(part).min(1).max(modelLimits.parts).superRefine(distinct)
    .refine(parts => parts.reduce((total, { shapes }) => total + shapes.length, 0) <= modelLimits.shapes,
      { message: `A model holds at most ${modelLimits.shapes} shapes`, params: issueParams('model_shapes', { max: String(modelLimits.shapes) }) }),
  /** The places it is looked at from; it opens at the first. */
  views: z.array(view).min(1).max(modelLimits.views).superRefine(distinct).optional(),
}
