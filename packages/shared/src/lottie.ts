import { z } from 'zod'
import { rasterDataUrlPattern } from './raster-image.ts'

/** The media type of a Lottie animation: Bodymovin JSON, as After Effects, Figma plugins and LottieFiles export it. */
export const lottieMediaType = 'application/json'

/** An image a Lottie animation holds: embedded (`e`) as a raster image's `data:` URL, never a file to fetch. */
const asset = z.looseObject({ p: z.string().optional(), e: z.number().optional() })
  .refine(asset => asset.p === undefined || (asset.e === 1 && rasterDataUrlPattern.test(asset.p)))
/** A font is one the device has, or one the animation draws from its glyphs: never a style sheet to fetch (`fPath`). */
const font = z.looseObject({ fPath: z.string().optional() }).refine(font => !font.fPath)

const animation = z.looseObject({
  v: z.string(),
  /** Frames per second, and the frames it plays: from `ip` to before `op`. */
  fr: z.number().positive(),
  ip: z.number(),
  op: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  layers: z.array(z.unknown()),
  assets: z.array(asset).optional(),
  fonts: z.looseObject({ list: z.array(font) }).optional(),
}).refine(data => data.op > data.ip)

/** What a lesson knows of an animation: its size, frame rate and the frames it plays. */
export interface LottieAnimation { width: number; height: number; rate: number; first: number; end: number }

/**
 * Reads parsed Lottie JSON as a lesson shows it, or undefined when it is not an animation a lesson may play: one that
 * would load an image or a font from elsewhere. Everything else it holds is the player's to read. The player is the light
 * build of lottie-web, which draws in SVG and never runs an animation's expressions, as they are code.
 */
export function readAnimation(data: unknown): LottieAnimation | undefined {
  const read = animation.safeParse(data)
  if (!read.success) return
  const { w: width, h: height, fr: rate, ip: first, op: end } = read.data
  return { width, height, rate, first, end }
}
