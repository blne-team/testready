import { modelViewpoint, type ModelViewpoint } from '../board/board-model.ts'
import { isDriver, type DriverKind } from '../board/board-object.ts'
import type { LearnerObject } from '../board/board-object-schema.ts'
import { boardAfterSteps, lessonSteps, type LearnerLesson, type LessonNarration } from './lesson.ts'
import { momentPosition } from './lesson-moments.ts'
import {
  allowsTransition, cueEnd, easedShare, motionAddress, onTrack, positionOf, quantityAt, scenarioState, type ComputedBinding, type FigurePose, type MotionCue, type ScenarioState, type MotionBinding,
} from './lesson-motion.ts'
import { quantityExpression, type Quantities } from '../board/plot-expression.ts'

type Pose = FigurePose & { state?: string }
/** A cue with its moments as positions in its step. */
type TimedCue = { cue: Extract<MotionCue, { track: 'state' }>; from: number } | { cue: Exclude<MotionCue, { track: 'state' }>; from: number; to: number }
type Keyframe = { step: number; before: Pose; cues: TimedCue[]; after: Pose }
type Source = Extract<LearnerObject<'page'>, { kind: DriverKind }>
/** What a learner sets: a control's position, a scenario's state, or where they look at a model from. */
export type LessonInput = number | string | ModelViewpoint
type Control = { kind: 'scenario'; state: ScenarioState } | { kind: 'control'; value: number }
/** What sets an object: a link of a control or a scenario to it, or an expression a control has computed for it. */
type Setting = { id: string; link: Source['bindings'][number] } | { computed: ComputedBinding; value: (quantities: Quantities) => number }
/** What the learner can take hold of an object by: the control that moves it, and how far it takes it. */
export interface LessonGrip { control: string; track: 'rotate' | 'x' | 'y'; from: number; to: number; pivot?: [number, number] }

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
    const eased = easedShare(cue, Math.min(1, Math.max(0, share)))
    if (cue.track === 'view') {
      if (position >= from) pose.view = { ...pose.view && { from: pose.view.to }, to: cue.to, share: eased }
    } else project(pose, cue, eased)
  }
  return pose
}

/** A lesson at a step and a moment within it, as `lessonScene` answers it. */
export interface LessonMoment {
  board: ReturnType<typeof boardAfterSteps>
  presentation: (object: string, part?: string) => (() => FigurePose) | undefined
  control: (id: string) => Control | undefined
  viewpoint: (id: string) => ModelViewpoint | undefined
  turns: (id: string, part: string) => [number, number]
  quantities: () => Quantities
  positionFor: (id: string, quantity: number) => number | undefined
  grips: (object: string) => LessonGrip[]
  accepts: (id: string, input: LessonInput) => boolean
  /** What the step points at now, while the rest of its page steps back; undefined when all of it counts alike. */
  focus: () => readonly string[] | undefined
  stage: (count: number) => LessonStage
  happened: () => number
  unfinished: () => boolean
}

/** What a step's operations have done at a moment within it, beside the finished board: see `stage`. */
export interface LessonStage {
  /** Objects the step has not added yet: they hold their place on the page and are not seen. */
  waiting: ReadonlySet<string>
  /** Objects the step erases later, which the finished board no longer holds. */
  staying: string[]
  /** What is marked. A mark on a model's part, which has the rest of the model step back, lasts as long as its step. */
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
  /** Each expression of the lesson, read once. */
  const expressions = new Map<string, (quantities: Quantities) => number>()
  const compiled = (expression: string) => {
    const known = expressions.get(expression) ?? quantityExpression(expression)
    expressions.set(expression, known)
    return known
  }
  const tracks = new Map<string, Keyframe[]>()
  const addresses = new Map<string, Set<string>>()
  /** Of object `id`, added in the step before `added`, the addresses that first fade in from nothing before it is erased. */
  function fadingIn(id: string, added: number) {
    const first = new Map<string, number>()
    for (const { step, page } of steps.slice(added - 1)) {
      if (page !== steps[added - 1]!.page) break
      if (step !== steps[added - 1]!.step && step.ops.some(op => op.op === 'erase' && op.id === id)) break
      for (const cue of step.cues ?? []) if (cue.object === id && cue.track === 'opacity') {
        const key = motionAddress(id, cue.part)
        if (!first.has(key)) first.set(key, cue.from)
      }
    }
    return [...first].flatMap(([key, from]) => from === 0 ? [key] : [])
  }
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
    // What first fades in is hidden until then, so that it gives nothing away.
    const hidden = new Set(step.ops.flatMap(op => op.op === 'add' ? fadingIn(op.id, index + 1).map(key => {
      changes.set(key, [])
      addresses.set(op.id, (addresses.get(op.id) ?? new Set<string>()).add(key))
      return key
    }) : []))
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
      const before = hidden.has(id) ? { opacity: 0 } : erased.has(id) ? {} : history.at(-1)?.after ?? {}
      history.push({ step: index + 1, before, cues, after: sample(before, cues, 1) })
      tracks.set(id, history)
    }
  })

  for (const history of tracks.values()) history.reverse()

  /** What each step points at, in its order, with the question it asks, and the positions in the step where each begins. */
  const pointing = steps.map(({ step }) => step.focus?.map(({ objects: ids, at: moment }) => ({
    from: moment === undefined ? 0 : momentPosition(step.say, moment, narration?.[step.id]?.phrases), ids: ids.length && step.ask ? [...new Set([...ids, step.ask])] : ids,
  })) ?? [])

  /** When each operation of the step before `applied` happens, for a step that gives any a moment of its own. */
  function timedOperations(applied: number) {
    const entry = steps[applied - 1]
    if (!entry?.step.ops.some(op => op.at)) return []
    const { say, id, ops } = entry.step
    return ops.map(op => op.at === undefined ? 0 : momentPosition(say, op.at, narration?.[id]?.phrases))
  }

  /** Bind an immutable step to the caller's time and optional local inputs. Read time only for live tracks. */
  function at(applied: number, time: () => number, inputs: ReadonlyMap<string, LessonInput> = new Map()): LessonMoment {
    const board = boardAfterSteps(operations, applied, lesson.pages[0]!.id)
    const moments = timedOperations(applied)
    /** When the last of what the step times is done. */
    const points = pointing[applied - 1] ?? []
    const over = Math.max(0, ...moments, ...movementEnds[applied - 1] ?? [], ...points.map(({ from }) => from))
    const active = new Map<string, Keyframe>()
    const sources = new Map<string, Source>()
    const targets = new Map<string, Setting[]>()
    const setBy = (link: { object: string; part?: string }, setting: Setting) => {
      const key = motionAddress(link.object, link.part)
      targets.set(key, [...targets.get(key) ?? [], setting])
    }
    for (const id of board.visible) {
      for (const key of addresses.get(id) ?? []) {
        const frame = tracks.get(key)?.find(entry => entry.step <= applied)
        if (frame && (frame.cues.length || Object.keys(frame.after).length)) active.set(key, frame)
      }
      const item = objects.get(id)!
      if (!isDriver(item)) continue
      sources.set(id, item)
      for (const link of item.bindings) setBy(link, { id, link })
      if (item.kind === 'control') for (const link of item.computed ?? []) setBy(link, { computed: link, value: compiled(link.value) })
    }
    const seen = new Set(board.visible)
    /** The controls that stand for a quantity, and the readouts in their order, so that each finds those it uses. */
    const here = [...objects.values()].filter(item => seen.has(item.id))
    const ranged = here.flatMap(item => item.kind === 'control' && item.range ? [{ id: item.id, range: item.range }] : [])
    const readouts = here.flatMap(item => item.kind === 'readout' ? [item] : [])
    /** While a step has yet to erase something, it still shows what it was: the quantities as the step before left them. */
    const leaving = steps[applied - 1]?.step.ops.some(op => op.op === 'erase' && op.at) ? at(applied - 1, () => 1, inputs) : undefined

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
    /** Where model `id` is looked at from: as the learner turned it, else as the lesson looks at it now. */
    function viewpoint(id: string): ModelViewpoint | undefined {
      const item = seen.has(id) ? objects.get(id) : undefined
      if (item?.kind !== 'model') return
      const input = inputs.get(id)
      if (typeof input === 'object') return input
      const of = (view?: string): ModelViewpoint => item.views?.find(({ id }) => id === view) ?? item.views?.[0] ?? modelViewpoint
      const { view } = pose(id)
      const [from, to, share] = [of(view?.from), of(view?.to), view?.share ?? 1]
      return { yaw: from.yaw + (to.yaw - from.yaw) * share, tilt: from.tilt + (to.tilt - from.tilt) * share }
    }
    /** The least and the most degrees that part `part` of model `id` is turned by, in the whole lesson. */
    function turns(id: string, part: string): [number, number] {
      const own = (link: { object: string; part?: string; track: string }) => link.object === id && link.part === part && link.track === 'rotate'
      const cues = steps.flatMap(({ step }) => (step.cues ?? []).flatMap(cue => 'part' in cue && 'from' in cue && own(cue) ? [cue.from, cue.to] : []))
      const items = [...objects.values()].filter(isDriver)
      const links = items.flatMap(item => (item.bindings as MotionBinding[]).flatMap(link => own(link) ? [link.from, link.to] : []))
      // What an expression turns can go all the way round.
      const worked = items.some(item => item.kind === 'control' && item.computed?.some(own)) ? [0, 360] : []
      const all = [0, ...cues, ...links, ...worked]
      return [Math.min(...all), Math.max(...all)]
    }
    function accepts(id: string, input: LessonInput) {
      if (typeof input === 'object') return !!viewpoint(id)
      const current = control(id)
      if (current?.kind === 'scenario') return typeof input === 'string' && allowsTransition(current.state, input)
      return current?.kind === 'control' && typeof input === 'number' && input >= 0 && input <= 1
    }
    /** The value of each quantity on the board now, by its name: a control's within its range, and what a readout works out. */
    function quantities(): Quantities {
      const values: Record<string, number> = { ...leaving?.quantities() }
      for (const { id, range } of ranged) {
        const current = control(id)
        if (current?.kind === 'control') values[id] = quantityAt(range, current.value)
      }
      for (const { id, value } of readouts) values[id] = compiled(value)(values)
      return values
    }
    /** Where control `id` stands for `quantity`, held within its range; undefined when it is no such control on the board. */
    function positionFor(id: string, quantity: number) {
      const source = sources.get(id)
      return source?.kind === 'control' && source.range ? positionOf(source.range, quantity) : undefined
    }
    /** What the learner can take hold of `object` by, if anything. */
    const grips = (object: string): LessonGrip[] => (targets.get(object) ?? []).flatMap(setting => {
      if (!('link' in setting) || !('drag' in setting.link) || !setting.link.drag) return []
      const { track, from, to, ...rest } = setting.link
      return [{ control: setting.id, track, from, to, ...'pivot' in rest && rest.pivot && { pivot: rest.pivot } }]
    })
    function presentation(object: string, part?: string): (() => FigurePose) | undefined {
      const id = motionAddress(object, part)
      const links = targets.get(id)
      if (!links && (!active.has(id) || sources.has(id))) return
      return () => {
        const result = { ...pose(id) }
        const values = links?.some(setting => 'computed' in setting) ? quantities() : {}
        for (const setting of links ?? []) {
          if ('computed' in setting) {
            const { track, pivot } = setting.computed
            result[track] = onTrack(track, setting.value(values))
            if (track === 'rotate' || pivot) result.pivot = pivot
            continue
          }
          const source = control(setting.id)!
          const { link } = setting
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
      const marked = (marks: LessonStage['marks']) => {
        if (!Object.keys(marks).some(id => objects.get(id)?.kind === 'model')) return marks
        const now = current ? boardAfterSteps([{ page: current.page, ops: moments.length ? current.ops.slice(0, count) : current.ops }], 1, current.page).marks : {}
        return Object.fromEntries(Object.entries(marks).map(([id, held]) => [id, objects.get(id)?.kind === 'model' ? now[id] ?? [] : held]))
      }
      if (count >= moments.length || !current) return { waiting: new Set(), staying: [], marks: marked(board.marks) }
      const so = boardAfterSteps([...operations.slice(0, applied - 1), { page: current.page, ops: current.ops.slice(0, count) }], applied, lesson.pages[0]!.id)
      const there = new Set(so.visible)
      return { waiting: new Set(board.visible.filter(id => !there.has(id))), staying: so.visible.filter(id => !board.visible.includes(id)), marks: marked(so.marks) }
    }
    function focus() {
      if (!points.length) return
      const now = time()
      const ids = points.filter(({ from }) => from <= now).at(-1)?.ids
      return ids?.length ? ids : undefined
    }
    /** Whether something the step times is still to happen or under way. */
    const unfinished = () => time() < over
    return { board, presentation, control, viewpoint, turns, quantities, positionFor, grips, focus, accepts, stage, happened, unfinished }
  }

  return { steps, at }
}
