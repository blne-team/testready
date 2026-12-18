import { z } from 'zod'
import { boardObjectLimits, lessonId, percentField, wordsField, type Motion, type MotionFamily } from './board-object.ts'

/**
 * Positions in a step are fractions of its narration, with an equal interval per clip. A pose is in its target's own box:
 * `x` and `y` move it by percents of its box (a part's, its own bounds), `rotate` turns it about `pivot` (percents of the
 * box, its centre by default), `scaleX` grows it from its left edge and `scaleY` from its bottom edge.
 */
export const motionLimits = { cuesPerStep: 128, linksPerControl: 32, states: 32, actionsPerState: 12, translationPercent: 100, degrees: 3600, scale: 8 } as const
const fraction = z.number().min(0).max(1)
const pivot = z.tuple([percentField, percentField])
const degrees = z.number().min(-motionLimits.degrees).max(motionLimits.degrees)
const offset = z.number().min(-motionLimits.translationPercent).max(motionLimits.translationPercent)
const scale = z.number().min(0).max(motionLimits.scale)
const timing = { at: fraction, until: fraction }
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
const binding = z.discriminatedUnion('track', tracks)
export const controlFields = {
  input: z.enum(['slider', 'switch']), initial: fraction,
  bindings: z.array(binding).min(1).max(motionLimits.linksPerControl),
}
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
  z.strictObject({ object: lessonId, track: z.literal('state'), at: fraction, to: lessonId }),
  ...tracks.map(track => track.extend(timing)),
])
export type MotionCue = z.infer<typeof motionCue>
export type MotionBinding = z.infer<typeof binding>
export type FigurePose = Partial<Record<MotionBinding['track'], number>> & { pivot?: [number, number] }

// Object and part ids cannot contain a dot, so `object.part` names one part of one object.
export const motionAddress = (object: string, part?: string) => part ? `${object}.${part}` : object

/** The family of motion a track belongs to: a trace, a value or a state is its own; every other track transforms. */
const familyOf = (track: MotionCue['track']): MotionFamily => track === 'state' || track === 'value' || track === 'trace' ? track : 'transform'

/** Whether an object or a part that takes the motion `motion` accepts `track`. */
export const allowsTrack = (motion: Motion, track: MotionCue['track']) => motion.includes(familyOf(track))

/** Whether `track` places what it moves within its box (a transform or a trace), so its target needs a box; a value or a state does not. */
export const placedTrack = (track: MotionCue['track']) => familyOf(track) === 'transform' || familyOf(track) === 'trace'
