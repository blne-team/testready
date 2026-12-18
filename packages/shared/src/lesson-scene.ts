import { isDriver, type DriverKind } from './board-object.ts'
import type { LearnerObject } from './board-object-schema.ts'
import { boardAfterSteps, lessonSteps, type LearnerLesson } from './lesson.ts'
import {
  allowsTransition, motionAddress, scenarioState, type FigurePose, type MotionCue, type ScenarioState, type MotionBinding,
} from './lesson-motion.ts'

type Pose = FigurePose & { state?: string }
type Keyframe = { step: number; before: Pose; cues: MotionCue[]; after: Pose }
type Source = Extract<LearnerObject<'page'>, { kind: DriverKind }>
export type LessonInput = number | string
type Control = { kind: 'scenario'; state: ScenarioState } | { kind: 'control'; value: number }

function project(pose: FigurePose, link: MotionBinding, fraction: number) {
  pose[link.track] = link.from + (link.to - link.from) * fraction
  if (link.track === 'rotate') pose.pivot = link.pivot
}

function sample(before: Pose, cues: MotionCue[], position: number): Pose {
  const pose = { ...before }
  for (const cue of cues) {
    if (cue.track === 'state') {
      if (position >= cue.at) pose.state = cue.to
      continue
    }
    if (position < cue.at && pose[cue.track] !== undefined) continue
    const t = Math.min(1, Math.max(0, (position - cue.at) / (cue.until - cue.at)))
    project(pose, cue, t)
  }
  return pose
}

/**
 * Index a validated lesson once. Store one keyframe per address (an object, or one of its parts) and step. An erase breaks the
 * chain, even if the same object is immediately added again. No clock, browser or learner data lives here.
 */
export function lessonScene(lesson: LearnerLesson) {
  const steps = lessonSteps(lesson)
  const operations = steps.map(({ page, step }) => ({ page, ops: step.ops }))
  const objects = new Map(lesson.pages.flatMap(page => page.objects.map(item => [item.id, item] as const)))
  const tracks = new Map<string, Keyframe[]>()
  const addresses = new Map<string, Set<string>>()
  steps.forEach(({ step }, index) => {
    const changes = new Map<string, MotionCue[]>()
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
      cues.push(cue)
      changes.set(key, cues)
    }
    for (const [id, cues] of changes) {
      const history = tracks.get(id) ?? []
      const before = erased.has(id) ? {} : history.at(-1)?.after ?? {}
      history.push({ step: index + 1, before, cues, after: sample(before, cues, 1) })
      tracks.set(id, history)
    }
  })

  for (const history of tracks.values()) history.reverse()

  /** Bind an immutable step to the caller's time and optional local inputs. Read time only for live tracks. */
  function at(applied: number, time: () => number, inputs: ReadonlyMap<string, LessonInput> = new Map()) {
    const board = boardAfterSteps(operations, applied, lesson.pages[0]!.id)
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
    return { board, presentation, control, accepts }
  }

  return { steps, at }
}
