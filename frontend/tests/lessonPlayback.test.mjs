import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { effectScope, ref } from 'vue'
import { runnerImport } from 'vite'
import { lessonPlaybackPace } from '@testready/shared'

const load = async file => (await runnerImport(`/src/features/learning/lesson/${file}`, {
  configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } },
})).module
const { useLessonPlayback } = await load('useLessonPlayback.ts')
const { authorPosition } = await load('authorPosition.ts')

const frames = new Set()
globalThis.requestAnimationFrame = callback => { frames.add(callback); return callback }
globalThis.cancelAnimationFrame = callback => frames.delete(callback)
function paint() {
  const callbacks = [...frames]
  frames.clear()
  for (const callback of callbacks) callback()
}
let audio
globalThis.Audio = class {
  constructor() { audio = this }
  set src(url) { this.url = url; this.currentTime = 0; this.duration = 10 }
  play() { return Promise.resolve() }
  pause() {}
  removeAttribute() { this.currentTime = 0 }
}
const scopes = []
const arm = { id: 'arm', kind: 'rectangle', region: 'figure', box: { x: 0, y: 0, width: 50, height: 10 }, color: 'ink', fill: false, dashed: false }
const step = { id: 'show', ops: [{ op: 'add', id: 'arm' }], say: 'Turn', cues: [{ object: 'arm', track: 'rotate', at: 0, until: 1, from: 0, to: 90, ease: 'steady' }] }
/** How far through the step the arm has turned, as the learner sees it: the share of its 90° turn. */
const turned = lesson => (lesson.frame.value.presentation('arm')?.().rotate ?? 0) / 90
function player(source, steps = [step], check, objects = [arm], options = {}) {
  const scope = effectScope()
  scopes.push(scope)
  const playback = scope.run(() => useLessonPlayback(ref({ pages: [{ id: 'diagram', steps, objects }] }), { audio: source, check, ...options }))
  playback.setRate(1)
  return playback
}
afterEach(() => {
  while (scopes.length) scopes.pop().stop()
  assert.equal(frames.size, 0)
})

test('media time drives cues through stalls, rate changes, speech interruption and resume on the final step', () => {
  const lesson = player(() => ['first', 'second'])
  const other = player(() => ['question'])
  lesson.play()
  audio.currentTime = 5
  paint()
  assert.equal(turned(lesson), .25)
  lesson.setRate(1.5)
  paint()
  assert.equal(turned(lesson), .25)
  audio.onended()
  audio.currentTime = 6
  other.play()
  assert.equal(lesson.playing.value, false)
  assert.equal(turned(lesson), .8)
  lesson.play()
  assert.equal(other.playing.value, false)
  assert.equal(audio.url, 'second')
  assert.equal(audio.currentTime, 6)
  assert.equal(audio.playbackRate, 1.5)
  lesson.replay()
  assert.equal(audio.url, 'first')
  assert.equal(audio.currentTime, 0)
  lesson.seek(1)
  assert.equal(turned(lesson), 1)
  assert.equal(frames.size, 0)
})

test('the silent clock preserves elapsed reading time on rate change and pause', t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const duration = lessonPlaybackPace.minStepMs
  const lesson = player(() => undefined)
  lesson.play()
  now = duration * .25
  lesson.setRate(1.5)
  now += duration * .25
  lesson.pause()
  assert.equal(turned(lesson), .625)
  now += duration
  lesson.play()
  paint()
  assert.equal(turned(lesson), .625)
  lesson.replay()
  assert.equal(turned(lesson), 0)
})

test('Next finishes one step, a seek respects the unanswered stop, and Play resumes after a correct answer', async () => {
  const lesson = player(() => ['clip'], [step, { ...step, id: 'ask', ask: 'q' }, { ...step, id: 'end' }], async () => ({ correct: true }))
  lesson.next()
  assert.equal(lesson.playing.value, true)
  audio.onended()
  assert.equal(lesson.playing.value, false)
  assert.equal(lesson.applied.value, 1)
  lesson.seek(3)
  assert.equal(lesson.applied.value, 2)
  lesson.play()
  audio.onended()
  assert.equal(lesson.asking.value, 'q')
  await lesson.answer('q', {})
  assert.equal(lesson.applied.value, 3)
  assert.equal(lesson.playing.value, true)
})

test('leaving a step discards a pending speech request without starting another clock', async () => {
  let resolve
  const lesson = player(() => new Promise(done => { resolve = done }))
  lesson.play()
  lesson.previous()
  resolve(['late'])
  await Promise.resolve()
  assert.equal(lesson.applied.value, 0)
  assert.equal(frames.size, 0)
})

test('manual control freezes the explanation, stays local, and releases on reset, seek and resume', () => {
  const control = { kind: 'control', id: 'turn', input: 'slider', initial: 0, bindings: [{ object: 'arm', track: 'rotate', from: 0, to: 90 }] }
  const sequence = [{ ...step, ops: [{op:'add', id:'arm'}, {op:'add', id:'turn'}], cues: [{ object: control.id, track: 'value', from: 0, to: 1, at: 0, until: 1 }] }]
  const lesson = player(() => ['clip'], sequence, undefined, [control, {id:'arm',kind:'line'}])
  const other = player(() => ['clip'], sequence, undefined, [control, {id:'arm',kind:'line'}])
  lesson.play()
  audio.currentTime = 4
  paint()
  assert.equal(lesson.frame.value.control(control.id).value, .4)
  lesson.interact(control.id, .8)
  assert.equal(lesson.playing.value, false)
  assert.equal(lesson.frame.value.control(control.id).value, .8)
  assert.equal(lesson.frame.value.presentation('arm')().rotate, 72)
  assert.equal(other.frame.value.control(control.id), undefined)
  lesson.resetControl(control.id)
  assert.equal(lesson.frame.value.control(control.id).value, .4)
  lesson.interact(control.id, 1)
  lesson.play()
  assert.equal(lesson.frame.value.control(control.id).value, .4)
  lesson.interact(control.id, 0)
  lesson.seek(1)
  assert.equal(lesson.frame.value.control(control.id).value, 1)
})

test('a quantity set by hand moves its control, within its range, and what the page works out follows', () => {
  const control = { kind: 'control', id: 'ohms', input: 'slider', initial: 0, range: [10, 20], bindings: [] }
  const readout = { kind: 'readout', id: 'volts', text: 'Voltage', value: '2 ohms' }
  const lesson = player(undefined, [{ ...step, ops: [{ op: 'add', id: 'ohms' }, { op: 'add', id: 'volts' }], cues: undefined }], undefined, [control, readout])
  lesson.seek(1)
  assert.equal(lesson.frame.value.quantities().volts, 20)
  assert.equal(lesson.setQuantity('ohms', 15), true)
  assert.equal(lesson.frame.value.quantities().volts, 30)
  lesson.setQuantity('ohms', 99)
  assert.equal(lesson.frame.value.quantities().volts, 40)
  assert.equal(lesson.setQuantity('volts', 1), false)
  assert.equal(lesson.exploring.value, true)
})

test('the page steps back from what a step points at, and comes forward once the learner moves something', () => {
  const control = { kind: 'control', id: 'turn', input: 'slider', initial: 0, bindings: [{ object: 'arm', track: 'rotate', from: 0, to: 90 }] }
  const lesson = player(() => ['clip'], [{ ...step, ops: [{ op: 'add', id: 'arm' }, { op: 'add', id: 'turn' }], cues: undefined, focus: [{ objects: ['arm'], at: 0.5 }] }], undefined, [control, arm])
  lesson.play()
  assert.equal(lesson.focus.value, undefined)
  audio.currentTime = 6
  paint()
  assert.deepEqual(lesson.focus.value, ['arm'])
  lesson.interact('turn', 1)
  assert.equal(lesson.focus.value, undefined)
  lesson.resetControl('turn')
  assert.deepEqual(lesson.focus.value, ['arm'])
})

test('releasing START after a fault changes the result, and reset returns to the narrated state', () => {
  const file = new URL('../../packages/shared/tests/fixtures/holding-circuit.lesson.json', import.meta.url)
  const page = JSON.parse(readFileSync(file, 'utf8')).pages[0]
  const scenario = page.objects.find(item => item.kind === 'scenario')
  const lesson = player(() => ['clip'], page.steps, undefined, page.objects)
  const state = () => lesson.frame.value.control(scenario.id).state.id
  const act = text => lesson.interact(scenario.id, lesson.frame.value.control(scenario.id).state.actions.find(action => action.text === text).to)
  lesson.seek(2)
  assert.equal(state(), 'running')
  act('Stop')
  act('Press START')
  act('Release START')
  assert.equal(state(), 'running')
  act('Stop')
  act('Add fault')
  act('Press START')
  act('Release START')
  assert.equal(state(), 'fault')
  assert.equal(lesson.exploring.value, true)
  lesson.interact(scenario.id, 'running')
  assert.equal(state(), 'fault')
  lesson.resetControl(scenario.id)
  assert.equal(lesson.exploring.value, false)
  assert.equal(state(), 'running')
})

/** A step that says "Then the arm turns": its rest is there from the start, and its arm once it is named, at .4 of it. */
const reveal = { id: 'reveal', say: 'Then the arm turns', ops: [{ op: 'add', id: 'rest' }, { op: 'add', id: 'arm', at: { said: 'the arm' } }] }
const narration = () => ({ reveal: { clips: ['clip'], phrases: [{ said: 'the arm', nth: 1, start: .4, end: .6 }] } })
const rest = { ...arm, id: 'rest' }
const waits = lesson => [...lesson.stage.value.waiting]

test('an object named by the narration waits for its words, and holds its place until then', () => {
  const lesson = player(() => ['clip'], [reveal], undefined, [arm, rest], { narration })
  lesson.play()
  audio.currentTime = 3.9
  paint()
  assert.deepEqual(waits(lesson), ['arm'])
  // Its place on the board is there to be laid out and measured.
  assert.deepEqual(lesson.board.value.visible, ['rest', 'arm'])
  audio.currentTime = 4
  paint()
  assert.deepEqual(waits(lesson), [])
  lesson.pause()
  assert.deepEqual(waits(lesson), [])
  lesson.replay()
  assert.deepEqual(waits(lesson), ['arm'])
})

test('Next shows the rest of a step the learner cannot go past yet, and then has nothing more to do', async () => {
  const ask = { ...reveal, ask: 'q' }
  const lesson = player(() => ['clip'], [ask, { ...step, id: 'end', ops: [] }], async () => ({ correct: true }), [arm, rest], { narration })
  lesson.play()
  audio.currentTime = 1
  paint()
  assert.equal(lesson.canGoOn.value, true)
  lesson.next()
  assert.deepEqual([lesson.applied.value, lesson.playing.value, waits(lesson)], [1, false, []])
  assert.equal(lesson.canGoOn.value, false)
  // It was playing on its own, so it goes on once the question is answered.
  await lesson.answer('q', {})
  assert.deepEqual([lesson.applied.value, lesson.playing.value], [2, true])
  audio.onended()
  assert.equal(lesson.canGoOn.value, false)
})

test('asking about a step shows it as it ends, and Play says the rest without taking anything back', () => {
  const lesson = player(() => ['clip'], [reveal], undefined, [arm, rest], { narration })
  lesson.play()
  audio.currentTime = 2
  paint()
  lesson.settle()
  assert.deepEqual([lesson.playing.value, waits(lesson)], [false, []])
  lesson.play()
  paint()
  assert.equal(audio.currentTime, 2)
  assert.deepEqual(waits(lesson), [])
  lesson.replay()
  assert.deepEqual(waits(lesson), ['arm'])
})

test('a step without a voice stays for as long as its words take, whatever script they are in', t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  /** The share of the step that has passed after `seconds`. */
  const passed = (say, seconds) => {
    now = 0
    const lesson = player(() => undefined, [{ ...step, say }])
    lesson.play()
    now = seconds * 1000
    paint()
    return turned(lesson)
  }
  // The same sentence, about a dozen words long, is far from said after the shortest time a step stays.
  for (const say of ['The current through a resistor grows with the voltage and falls with resistance.', '通过电阻的电流随电压增大而增大，随电阻增大而减小。', '抵抗を流れる電流は、電圧が大きいほど大きく、抵抗が大きいほど小さくなります。', '저항에 흐르는 전류는 전압이 클수록 커지고 저항이 클수록 작아집니다.']) {
    const share = passed(say, 2.4)
    assert.ok(share > .3 && share < .7, `${say}: ${share}`)
  }
  assert.equal(passed('Turn', 2.4), 1)
})

test('a step without known times shows its objects by estimate, in its reading time', t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const lesson = player(() => undefined, [reveal], undefined, [arm, rest])
  lesson.play()
  paint()
  assert.deepEqual(waits(lesson), ['arm'])
  now = lessonPlaybackPace.minStepMs * .5
  paint()
  assert.deepEqual(waits(lesson), [])
})

test('a picture of a step holds it at its moment and starts nothing', () => {
  assert.equal(turned(player(() => ['clip'], [step], undefined, [arm], { start: { step: 1, answers: {} }, still: .5 })), .5)
  assert.equal(turned(player(() => ['clip'], [step], undefined, [arm], { start: { step: 1, answers: {} }, still: 1 })), 1)
})

test('an author opens any step with the questions before it answered', () => {
  const ask = id => ({ id, region: 'figure', kind: 'question', item: { prompt: id, interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: 'No', correct: false }, { id: 'b', text: 'Yes', correct: true }] } } })
  const steps = ['first', 'second'].map(id => ({ id: `ask-${id}`, say: '', ops: [{ op: 'add', id }], ask: id }))
  const objects = [ask('first'), ask('second')]
  const lesson = { lang: 'en', pages: [{ id: 'diagram', regions: [], steps: [...steps, { id: 'end', say: '', ops: [] }], objects }] }
  const at = number => player(() => undefined, lesson.pages[0].steps, undefined, objects, { start: authorPosition(lesson, number) })
  assert.deepEqual([at(2).applied.value, at(2).settled.value, at(2).asking.value], [2, ['first'], 'second'])
  assert.deepEqual([at(3).applied.value, at(3).settled.value], [3, ['first', 'second']])
  assert.deepEqual(authorPosition(lesson, 2).answers.first.response, { kind: 'choice', selected: ['b'] })
})
