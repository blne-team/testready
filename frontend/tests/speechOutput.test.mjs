import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { runnerImport } from 'vite'

/** A stand-in for the browser's audio element: `play` settles as `outcome` says, and the test fires its events. */
class FakeAudio {
  static last
  static outcome = 'plays'
  src = ''
  playbackRate = 1
  paused = true
  onended = null
  onerror = null
  constructor() { FakeAudio.last = this }
  play() {
    this.paused = false
    if (FakeAudio.outcome === 'aborted') return Promise.reject(new DOMException('interrupted', 'AbortError'))
    if (FakeAudio.outcome === 'refused') return Promise.reject(new DOMException('not allowed', 'NotAllowedError'))
    return Promise.resolve()
  }
  pause() { this.paused = true }
  removeAttribute(name) { if (name === 'src') this.src = '' }
}
globalThis.Audio = FakeAudio
const { claimSpeech, silenceSpeech } = (await runnerImport('/src/ui/speechOutput.ts', { configFile: false, root: `${import.meta.dirname}/..` })).module
const settle = () => new Promise(resolve => setTimeout(resolve))

beforeEach(() => {
  FakeAudio.outcome = 'plays'
  silenceSpeech()
})

test('a player that takes the speech output stops the one that held it', () => {
  const stopped = []
  const narration = claimSpeech(() => stopped.push('narration'))
  narration.play('clip-1', 1, { ended() {}, failed() {} })
  claimSpeech(() => stopped.push('read aloud'))
  assert.deepEqual(stopped, ['narration'])
  assert.equal(FakeAudio.last.paused, true)
  // The stopped player's sound no longer plays, nor do its late plays.
  narration.play('clip-2', 1, { ended() {}, failed() {} })
  assert.equal(FakeAudio.last.src, '')
})

test('the microphone silences whatever plays', () => {
  let stopped = 0
  claimSpeech(() => stopped++).play('clip', 1, { ended() {}, failed() {} })
  silenceSpeech()
  assert.equal(stopped, 1)
  assert.equal(FakeAudio.last.paused, true)
})

test('a play interrupted by the next step is not a failure', async () => {
  let failed = 0
  FakeAudio.outcome = 'aborted'
  claimSpeech(() => {}).play('clip', 1, { ended() {}, failed: () => failed++ })
  await settle()
  assert.equal(failed, 0)
})

test('a clip that cannot play, or breaks off, fails', async () => {
  let failed = 0
  FakeAudio.outcome = 'refused'
  const claim = claimSpeech(() => {})
  claim.play('clip', 1, { ended() {}, failed: () => failed++ })
  await settle()
  assert.equal(failed, 1)
  FakeAudio.outcome = 'plays'
  claim.play('clip', 1, { ended() {}, failed: () => failed++ })
  FakeAudio.last.onerror()
  assert.equal(failed, 2)
})

test('releasing the output stops its sound, and an ended clip reports it', () => {
  let ended = 0
  const claim = claimSpeech(() => {})
  claim.play('clip', 1.5, { ended: () => ended++, failed() {} })
  assert.equal(FakeAudio.last.playbackRate, 1.5)
  FakeAudio.last.onended()
  assert.equal(ended, 1)
  claim.release()
  assert.equal(FakeAudio.last.paused, true)
  assert.equal(FakeAudio.last.onended, null)
})
