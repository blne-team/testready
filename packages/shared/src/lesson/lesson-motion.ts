import { z } from 'zod'
import { boardObjectLimits, lessonId, percentField, wordsField, type Motion, type MotionFamily } from '../board/board-object.ts'
import { moment, type Moment } from './lesson-moments.ts'
import { namedExpression } from '../board/plot-expression.ts'
import { issueParams } from '../base/schema-issues.ts'

/**
 * A cue runs from one moment of its step to another (`lesson-moments.ts`). A pose is in its target's own box:
 * `x` and `y` move it by percents of its box (a part's, its own bounds), `rotate` turns it about `pivot` (percents of the
 * box, its centre by default), `scaleX` grows it from its left edge and `scaleY` from its bottom edge. A negative scale
 * also mirrors it, as an arrow that turns round when its value does.
 */
export const motionLimits = { cuesPerStep: 128, linksPerControl: 32, states: 32, actionsPerState: 12, translationPercent: 100, degrees: 3600, scale: 8 } as const
const fraction = z.number().min(0).max(1)
const pivot = z.tuple([percentField, percentField])
const degrees = z.number().min(-motionLimits.degrees).max(motionLimits.degrees)
const offset = z.number().min(-motionLimits.translationPercent).max(motionLimits.translationPercent)
const scale = z.number().min(-motionLimits.scale).max(motionLimits.scale)
/**
 * How a cue moves between its ends: `gentle` starts and stops softly, as things do when they move, and `steady` keeps one
 * speed, for a change whose speed says something. A move, a turn or a growth is gentle and any other track steady unless
 * the cue says so.
 */
const ease = z.enum(['gentle', 'steady'])
/** When a cue runs. `until` may be left out after the start of a phrase, and then is that phrase's end. */
const timing = { at: moment, until: moment.optional(), ease: ease.optional() }
const target = { object: lessonId, part: lessonId.optional() }
const tracks = [
  z.strictObject({ ...target, track: z.literal('rotate'), from: degrees, to: degrees, pivot: pivot.optional() }),
  z.strictObject({ ...target, track: z.literal('scale'), from: scale, to: scale }),
  z.strictObject({ ...target, track: z.literal('scaleX'), from: scale, to: scale }),
  z.strictObject({ ...target, track: z.literal('scaleY'), from: scale, to: scale }),
  z.strictObject({ ...target, track: z.literal('x'), from: offset, to: offset }),
  z.strictObject({ ...target, track: z.literal('y'), from: offset, to: offset }),
  z.strictObject({ ...target, track: z.literal('opacity'), from: fraction, to: fraction }),
  z.strictObject({ ...target, track: z.literal('trace'), from: fraction, to: fraction }),
  z.strictObject({ ...target, track: z.literal('value'), from: fraction, to: fraction }),
] as const
const [turned, scaled, widened, heightened, across, down, ...others] = tracks
/** The learner may take hold of the object itself: moving or turning it sets the control as its binding says, backwards. */
const drag = { drag: z.literal(true).optional() }
const binding = z.discriminatedUnion('track', [turned.extend(drag), across.extend(drag), down.extend(drag), scaled, widened, heightened, ...others])
/** The most a track takes either way, or 0 to 1. */
const trackRanges = {
  rotate: [-motionLimits.degrees, motionLimits.degrees], x: [-motionLimits.translationPercent, motionLimits.translationPercent],
  y: [-motionLimits.translationPercent, motionLimits.translationPercent], scale: [-motionLimits.scale, motionLimits.scale],
  scaleX: [-motionLimits.scale, motionLimits.scale], scaleY: [-motionLimits.scale, motionLimits.scale], opacity: [0, 1], trace: [0, 1], value: [0, 1],
} as const satisfies Record<z.infer<typeof binding>['track'], readonly [number, number]>
type ShownTrack = keyof typeof trackRanges
/** `value` as `track` takes it, held within what it may be; undefined for a value an expression could not give. */
export const onTrack = (track: ShownTrack, value: number) =>
  Number.isFinite(value) ? Math.min(trackRanges[track][1], Math.max(trackRanges[track][0], value)) : undefined
/** What an expression of the page's quantities gives a track, in the track's own units. */
const computedBinding = z.strictObject({ ...target, track: z.enum(Object.keys(trackRanges) as [ShownTrack, ...ShownTrack[]]), value: namedExpression, pivot: pivot.optional() })
export type ComputedBinding = z.infer<typeof computedBinding>
const amount = z.number().min(-boardObjectLimits.coordinate).max(boardObjectLimits.coordinate)
/** How a quantity is written: its `unit`, and how many `decimals` it shows. */
export const quantityFields = {
  unit: wordsField(boardObjectLimits.unitChars).optional(), decimals: z.int().min(0).max(boardObjectLimits.decimals).optional(),
}
/**
 * A control's position runs from 0 to 1. With a `range` it stands for a quantity between those two values, which its page's
 * expressions name by the control's id. It moves other objects in step with its position (`bindings`), or by an expression
 * of the page's quantities (`computed`).
 */
export const controlFields = {
  input: z.enum(['slider', 'switch']), initial: fraction,
  range: z.tuple([amount, amount]).refine(([from, to]) => from < to, { message: 'A range runs from a smaller to a larger value', params: issueParams('axis_order') }).optional(),
  ...quantityFields,
  bindings: z.array(binding).max(motionLimits.linksPerControl).default([]),
  computed: z.array(computedBinding).min(1).max(motionLimits.linksPerControl).optional(),
}
/** The quantity a control with `range` stands for at `position`. */
export const quantityAt = ([from, to]: readonly [number, number], position: number) => from + (to - from) * position
/** The position at which a control with `range` stands for `quantity`, held within the control. */
export const positionOf = ([from, to]: readonly [number, number], quantity: number) => Math.min(1, Math.max(0, (quantity - from) / (to - from)))
// A scenario is a finite state machine. Each named state selects one end of every visual binding.
const description = wordsField(boardObjectLimits.labelChars)
const state = z.strictObject({
  id: lessonId, text: description,
  actions: z.array(z.strictObject({ text: description, to: lessonId })).max(motionLimits.actionsPerState),
})
const condition = { when: z.array(lessonId).min(1).max(motionLimits.states) }
const [first, ...rest] = tracks
const conditionalBinding = z.discriminatedUnion('track', [
  first.extend(condition), ...rest.map(track => track.extend(condition)),
])
export const scenarioFields = {
  states: z.array(state).min(2).max(motionLimits.states),
  bindings: z.array(conditionalBinding).min(1).max(motionLimits.linksPerControl),
}

export type ScenarioState = z.infer<typeof state>
export function scenarioState(states: ScenarioState[], id?: string) {
  return id === undefined ? states[0]! : states.find(state => state.id === id)!
}
export function allowsTransition(state: ScenarioState, to: string) {
  return state.actions.some(action => action.to === to)
}

export const motionCue = z.discriminatedUnion('track', [
  z.strictObject({ object: lessonId, track: z.literal('state'), at: moment, to: lessonId }),
  /** Looks at a model from one of its views, going there from wherever it was looked at. */
  z.strictObject({ object: lessonId, track: z.literal('view'), ...timing, to: lessonId }),
  ...tracks.map(track => track.extend(timing)),
])
export type MotionCue = z.infer<typeof motionCue>
export type MotionBinding = z.infer<typeof binding>
export type FigurePose = Partial<Record<ShownTrack, number>> & {
  pivot?: [number, number]
  /** A model's view, by its id, and on the way to it, how far (`share`) from the one before, or from where it opens. */
  view?: { from?: string; to: string; share: number }
}

// Object and part ids cannot contain a dot, so `object.part` names one part of one object.
export const motionAddress = (object: string, part?: string) => part ? `${object}.${part}` : object

/** The family of motion a track belongs to: a trace, a value, a state or a view is its own; every other track transforms. */
const familyOf = (track: MotionCue['track']): MotionFamily => track === 'state' || track === 'value' || track === 'trace' || track === 'view' ? track : 'transform'

/** When a cue ends: at `until`, or else at the end of the phrase it starts with; undefined when it gives neither. */
export function cueEnd({ at, until }: Exclude<MotionCue, { track: 'state' }>): Moment | undefined {
  return until ?? (typeof at === 'object' && at.edge !== 'end' ? { ...at, edge: 'end' } : undefined)
}

/** How far a cue has moved, from 0 to 1, once `share` of its time has passed. */
export function easedShare(cue: Exclude<MotionCue, { track: 'state' }>, share: number) {
  const gentle = cue.ease ? cue.ease === 'gentle' : cue.track === 'view' || (familyOf(cue.track) === 'transform' && cue.track !== 'opacity')
  return gentle ? share * share * (3 - 2 * share) : share
}

/** Whether an object or a part that takes the motion `motion` accepts `track`. */
export const allowsTrack = (motion: Motion, track: MotionCue['track']) => motion.includes(familyOf(track)) || (motion as readonly string[]).includes(track)

/** Whether `track` places what it moves within its box (a transform or a trace), so its target needs a box; a value or a state does not. */
export const placedTrack = (track: MotionCue['track']) => familyOf(track) === 'transform' || familyOf(track) === 'trace'
