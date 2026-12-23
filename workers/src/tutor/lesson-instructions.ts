import { boardComponents, boardObjectKinds, isDriver, motionLimits, type MotionFamily } from '@testready/shared'

const { translationPercent, degrees, scale } = motionLimits
const list = new Intl.ListFormat('en', { type: 'disjunction' })

/**
 * The pages instructions describe: lessons authors and agents write (`authored`, every kind a page takes), or pages the
 * tutor teaches (`teachable`).
 */
type PageScope = 'authored' | 'teachable'
/** The kinds a page of `scope` holds, other than drivers, whose motion includes `family`. */
const kindsTaking = (scope: PageScope, family: MotionFamily) => boardObjectKinds.filter(kind => {
  const { page, motion } = boardComponents[kind]
  return (scope === 'authored' ? page !== false : page === 'teachable') && !isDriver({ kind }) && (motion as readonly MotionFamily[]).includes(family)
})

/** How a step times what it shows and moves to what it says (design/lesson-timing.md). */
const timingInstructions = `A moment is a phrase of the step's say, {"said": "current flows"}, or a fraction of the step from 0 to 1. Prefer phrases: you cannot hear the voice, and they stay right when it changes. Copy the phrase exactly from say, in whole words. It means when the voice begins the phrase; with "edge": "end", when it has finished it; with "nth", which time it says it, when it says it more than once. An op with at happens at that moment, and without one as the step starts, so an object can appear or be marked as it is named; list ops in the order they happen. A cue that starts at a phrase and has no until ends with the phrase. Use phrases or fractions in a step, not both. In a step that names phrases, write say as it is spoken, without symbols, unit signs, decimals or numbers of three digits or more ("E equals m c squared", "twelve point five percent"), and put the written form in caption. Moves, turns and growth start and stop gently; ease "steady" keeps one speed, for a change whose speed means something, and ease "gentle" softens any other track. In a flow region erase only as a step starts, because what is below moves up.`

/**
 * The playback vocabulary of pages of `scope`, with the shared limits of each track and the kinds that take a trace or a
 * shown value (`boardComponents`).
 */
export function motionInstructions(scope: PageScope) {
  const traced = kindsTaking(scope, 'trace')
  const valued = kindsTaking(scope, 'value')
  const value = valued.length ? `, or value on ${list.format(valued.map(kind => `an ${kind}`))}: its playhead, 0 its first frame and 1 its last` : ''
  return `A step can animate visible figure objects using cues. Each names object (id), track (x or y in box percent from -${translationPercent} to ${translationPercent}, rotate in degrees from -${degrees} to ${degrees} with optional pivot [x,y] in box percent, scale factor from 0 to ${scale}, scaleX from the left, scaleY from the bottom, opacity, trace on a ${list.format(traced)}${value}), numeric from and to, and the moments at and until. Keep opacity, trace and value in 0–1. Put intervals for each track in order without overlap. A control object has text, input (slider or switch), initial (0–1) and bindings (object, track, from, to and optional rotation pivot). Bind only visible figure objects, never another control or scenario, with one driver per track${valued.length ? `; a binding on ${list.format(valued.map(kind => `an ${kind}'s`))} value lets the learner scrub it` : ''}. Animate the control with a value cue (0–1). A scenario has text, states (id, text, actions of text and to, first state initial) and bindings with when (state IDs using the to value). Demonstrate available actions with state cues (object, track "state", at, to). ${timingInstructions}`
}
