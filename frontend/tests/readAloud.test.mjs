import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'
import { speechLimits } from '@testready/shared'

/**
 * Read aloud says text of any length whole (`speakText` in `src/tutor/speech.ts`): one speech request per part within
 * `speechLimits.textChars`, played in order through the page's one speech output, each clip released once it is said.
 */
const load = async path => (await runnerImport(path, { configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } } })).module
const { speakText } = await load('/src/tutor/speech.ts')

test('a long reply is said whole, part after part, each within one request\'s limit', async () => {
  const sentence = `${'word '.repeat(40).trim()}.`
  const text = Array.from({ length: Math.ceil(speechLimits.textChars * 2.5 / sentence.length) }, () => sentence).join(' ')
  const requested = []
  globalThis.fetch = async (_url, init) => {
    requested.push(JSON.parse(init.body).text)
    return new Response(new Blob(['ogg']), { status: 200 })
  }
  const revoked = []
  let made = 0
  URL.createObjectURL = () => `blob:${++made}`
  URL.revokeObjectURL = url => revoked.push(url)
  const played = []
  const claim = { play: (source, _rate, { ended }) => { played.push(source); setTimeout(ended) }, setRate() {}, release() {} }
  let started = 0
  await speakText(text, 'en', claim, new AbortController().signal, () => started++)
  assert.ok(requested.length >= 3)
  for (const part of requested) assert.ok(part.length <= speechLimits.textChars)
  assert.equal(requested.join(' '), text)
  assert.deepEqual(played, requested.map((_, index) => `blob:${index + 1}`))
  assert.deepEqual(revoked, played)
  assert.equal(started, 1)
})

test('stopping ends the reading at once, with nothing left to play', async () => {
  globalThis.fetch = async () => new Response(new Blob(['ogg']), { status: 200 })
  URL.createObjectURL = () => 'blob:clip'
  URL.revokeObjectURL = () => {}
  const controller = new AbortController()
  const played = []
  const claim = { play: source => { played.push(source); controller.abort() }, setRate() {}, release() {} }
  await speakText(`${'One sentence. '.repeat(speechLimits.textChars / 7)}`, 'en', claim, controller.signal, () => {})
  assert.equal(played.length, 1)
})
