import { isDriver, type DriverKind } from './board-object.ts'
import type { LearnerObject } from './board-object-schema.ts'
import { boardAfterSteps, lessonSteps, type LearnerLesson, type LessonNarration } from './lesson.ts'
import { momentPosition } from './lesson-moments.ts'
import {
  allowsTransition, cueEnd, easedShare, motionAddress, scenarioState, type FigurePose, type MotionCue, type ScenarioState, type MotionBinding,
} from './lesson-motion.ts'

type Pose = FigurePose & { state?: string }
/** A cue with its moments as positions in its step. */
type TimedCue = { cue: Extract<MotionCue, { track: 'state' }>; from: number } | { cue: Exclude<MotionCue, { track: 'state' }>; from: number; to: number }
type Keyframe = { step: number; before: Pose; cues: TimedCue[]; after: Pose }
type Source = Extract<LearnerObject<'page'>, { kind: DriverKind }>
export type LessonInput = number | string
type Control = { kind: 'scenario'; state: ScenarioState } | { kind: 'control'; value: number }

function project(pose: FigurePose, link: MotionBinding, fraction: number) {
  pose[link.track] = link.from + (link.to - link.from) * fraction
  if (link.track === 'rotate') pose.pivot = link.pivot
}

function sample(before: Pose, cues: TimedCue[], position: number): Pose {
  const pose = { ...before }
  for (const timed of cues) {
    if (!('to' in timed)) {
      if (position >= timed.from) pose.state = timed.cue.to
      continue
    }
    const { cue, from, to } = timed
    if (position < from && pose[cue.track] !== undefined) continue
    const share = to > from ? (position - from) / (to - from) : Number(position >= from)
    project(pose, cue, easedShare(cue, Math.min(1, Math.max(0, share))))
  }
  return pose
}

/** What a step's operations have done at a moment within it, beside the finished board: see `stage`. */
export interface LessonStage {
  /** Objects the step has not added yet: they hold their place on the page and are not seen. */
  waiting: ReadonlySet<string>
  /** Objects the step erases later, which the finished board no longer holds. */
  staying: string[]
  marks: ReturnType<typeof boardAfterSteps>['marks']
}

/**
 * Index a validated lesson once, with the known times of its phrases (`narration`); the others are estimated. Store one
 * keyframe per address (an object, or one of its parts) and step. An erase breaks the chain, even if the same object is immediately added again. No clock, browser or learner data lives here.
 */
export function lessonScene(lesson: LearnerLesson, narration: LessonNarration | null = null) {
  const steps = lessonSteps(lesson)
  const operations = steps.map(({ page, step }) => ({ page, ops: step.ops }))
  const objects = new Map(lesson.pages.flatMap(page => page.objects.map(item => [item.id, item] as const)))
  const tracks = new Map<string, Keyframe[]>()
  const addresses = new Map<string, Set<string>>()
  /** When each step's movements end. */
  const movementEnds: number[][] = []
  steps.forEach(({ step }, index) => {
    const changes = new Map<string, TimedCue[]>()
    const position = (moment: Parameters<typeof momentPosition>[1]) => momentPosition(step.say, moment, narration?.[step.id]?.phrases)
    const erased = new Set<string>()
    for (const op of step.ops) if (op.op === 'erase') {
      for (const key of addresses.get(op.id) ?? []) {
        changes.set(key, [])
        erased.add(key)
      }
    }
    for (const cue of step.cues ?? []) {
      const key = motionAddress(cue.object, 'part' in cue ? cue.part : undefined)
      const keys = addresses.get(cue.object) ?? new Set<string>()
      keys.add(key)
      addresses.set(cue.object, keys)
      const cues = changes.get(key) ?? []
      const from = position(cue.at)
      if (cue.track === 'state') cues.push({ cue, from })
      else {
        const end = cueEnd(cue)
        cues.push({ cue, from, to: end === undefined ? from : position(end) })
      }
      changes.set(key, cues)
    }
    movementEnds.push([...changes.values()].flatMap(cues => cues.map(timed => 'to' in timed ? timed.to : timed.from)))
    for (const [id, cues] of changes) {
      const history = tracks.get(id) ?? []
      const before = erased.has(id) ? {} : history.at(-1)?.after ?? {}
      history.push({ step: index + 1, before, cues, after: sample(before, cues, 1) })
      tracks.set(id, history)
    }
  })

  for (const history of tracks.values()) history.reverse()

  /** When each operation of the step before `applied` happens, for a step that gives any a moment of its own. */
  function timedOperations(applied: number) {
    const entry = steps[applied - 1]
    if (!entry?.step.ops.some(op => op.at)) return []
    const { say, id, ops } = entry.step
    return ops.map(op => op.at === undefined ? 0 : momentPosition(say, op.at, narration?.[id]?.phrases))
  }

  /** Bind an immutable step to the caller's time and optional local inputs. Read time only for live tracks. */
  function at(applied: number, time: () => number, inputs: ReadonlyMap<string, LessonInput> = new Map()) {
    const board = boardAfterSteps(operations, applied, lesson.pages[0]!.id)
    const moments = timedOperations(applied)
    /** When the last of what the step times is done. */
    const over = Math.max(0, ...moments, ...movementEnds[applied - 1] ?? [])
    const active = new Map<string, Keyframe>()
    const sources = new Map<string, Source>()
    const targets = new Map<string, { id: string; link: Source['bindings'][number] }[]>()
    for (const id of board.visible) {
      for (const key of addresses.get(id) ?? []) {
        const frame = tracks.get(key)?.find(entry => entry.step <= applied)
        if (frame?.cues.length) active.set(key, frame)
      }
      const item = objects.get(id)!
      if (!isDriver(item)) continue
      sources.set(id, item)
      for (const link of item.bindings) {
        const key = motionAddress(link.object, link.part)
        const links = targets.get(key) ?? []
        links.push({ id, link })
        targets.set(key, links)
      }
    }

    function pose(id: string): Pose {
      const frame = active.get(id)
      if (!frame) return {}
      return frame.step === applied ? sample(frame.before, frame.cues, time()) : frame.after
    }
    function control(id: string): Control | undefined {
      const source = sources.get(id)
      if (!source) return
      const input = inputs.get(id)
      if (source.kind === 'scenario') {
        const state = scenarioState(source.states, typeof input === 'string' ? input : pose(id).state)
        return { kind: 'scenario', state }
      }
      const value = typeof input === 'number' ? input : pose(id).value ?? source.initial
      return { kind: 'control', value: source.input === 'switch' ? Math.round(value) : value }
    }
    function accepts(id: string, input: LessonInput) {
      const current = control(id)
      if (current?.kind === 'scenario') return typeof input === 'string' && allowsTransition(current.state, input)
      return current?.kind === 'control' && typeof input === 'number' && input >= 0 && input <= 1
    }
    function presentation(object: string, part?: string): (() => FigurePose) | undefined {
      const id = motionAddress(object, part)
      const links = targets.get(id)
      if (!links && (!active.has(id) || sources.has(id))) return
      return () => {
        const result = { ...pose(id) }
        for (const binding of links ?? []) {
          const source = control(binding.id)!
          const { link } = binding
          if (source.kind === 'control') project(result, link, source.value)
          else if ('when' in link) project(result, link, Number(link.when.includes(source.state.id)))
        }
        return result
      }
    }
    /** How many of the step's operations have happened now; all of them once it is over. */
    const happened = () => {
      const now = time()
      const next = moments.findIndex(moment => moment > now)
      return next < 0 ? moments.length : next
    }
    /** The board once the first `count` operations of its step have happened, beside the finished board. */
    function stage(count: number): LessonStage {
      const current = operations[applied - 1]
      if (count >= moments.length || !current) return { waiting: new Set(), staying: [], marks: board.marks }
      const so = boardAfterSteps([...operations.slice(0, applied - 1), { page: current.page, ops: current.ops.slice(0, count) }], applied, lesson.pages[0]!.id)
      const there = new Set(so.visible)
      return { waiting: new Set(board.visible.filter(id => !there.has(id))), staying: so.visible.filter(id => !board.visible.includes(id)), marks: so.marks }
    }
    /** Whether something the step times is still to happen or under way. */
    const unfinished = () => time() < over
    return { board, presentation, control, accepts, stage, happened, unfinished }
  }

  return { steps, at }
}
