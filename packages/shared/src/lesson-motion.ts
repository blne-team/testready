import { z } from 'zod'
import { boardObjectLimits, lessonId, percentField, wordsField, type Motion, type MotionFamily } from './board-object.ts'
import { moment, type Moment } from './lesson-moments.ts'

/**
 * A cue runs from one moment of its step to another (`lesson-moments.ts`). A pose is in its target's own box:
 * `x` and `y` move it by percents of its box (a part's, its own bounds), `rotate` turns it about `pivot` (percents of the
 * box, its centre by default), `scaleX` grows it from its left edge and `scaleY` from its bottom edge.
 */
export const motionLimits = { cuesPerStep: 128, linksPerControl: 32, states: 32, actionsPerState: 12, translationPercent: 100, degrees: 3600, scale: 8 } as const
const fraction = z.number().min(0).max(1)
const pivot = z.tuple([percentField, percentField])
const degrees = z.number().min(-motionLimits.degrees).max(motionLimits.degrees)
const offset = z.number().min(-motionLimits.translationPercent).max(motionLimits.translationPercent)
const scale = z.number().min(0).max(motionLimits.scale)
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
  z.strictObject({ object: lessonId, track: z.literal('state'), at: moment, to: lessonId }),
  ...tracks.map(track => track.extend(timing)),
])
export type MotionCue = z.infer<typeof motionCue>
export type MotionBinding = z.infer<typeof binding>
export type FigurePose = Partial<Record<MotionBinding['track'], number>> & { pivot?: [number, number] }

// Object and part ids cannot contain a dot, so `object.part` names one part of one object.
export const motionAddress = (object: string, part?: string) => part ? `${object}.${part}` : object

/** The family of motion a track belongs to: a trace, a value or a state is its own; every other track transforms. */
const familyOf = (track: MotionCue['track']): MotionFamily => track === 'state' || track === 'value' || track === 'trace' ? track : 'transform'

/** When a cue ends: at `until`, or else at the end of the phrase it starts with; undefined when it gives neither. */
export function cueEnd({ at, until }: Exclude<MotionCue, { track: 'state' }>): Moment | undefined {
  return until ?? (typeof at === 'object' && at.edge !== 'end' ? { ...at, edge: 'end' } : undefined)
}

/** How far a cue has moved, from 0 to 1, once `share` of its time has passed. */
export function easedShare(cue: Exclude<MotionCue, { track: 'state' }>, share: number) {
  const gentle = cue.ease ? cue.ease === 'gentle' : familyOf(cue.track) === 'transform' && cue.track !== 'opacity'
  return gentle ? share * share * (3 - 2 * share) : share
}

/** Whether an object or a part that takes the motion `motion` accepts `track`. */
export const allowsTrack = (motion: Motion, track: MotionCue['track']) => motion.includes(familyOf(track))

/** Whether `track` places what it moves within its box (a transform or a trace), so its target needs a box; a value or a state does not. */
export const placedTrack = (track: MotionCue['track']) => familyOf(track) === 'transform' || familyOf(track) === 'trace'
