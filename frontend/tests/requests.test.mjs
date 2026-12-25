import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createSSRApp, effectScope, h, nextTick, reactive, ref } from 'vue'
import { PiniaColada } from '@pinia/colada'
import { routeLocationKey, routerKey } from 'vue-router'
import { renderToString } from 'vue/server-renderer'
import { DialogRoot } from 'reka-ui'
import vue from '@vitejs/plugin-vue'
import { JSDOM } from 'jsdom'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * How the browser talks to the Worker (`src/app`): every failure says its error code's message with the details the
 * Worker sent (`requestMessage`), a schema's issues say what is wrong in the interface language (`schemaIssueText`),
 * a record read whole starts over when it changes between pages (`readWhole`), as a lecture's lesson does (`readLesson`),
 * only the save sent as the page goes away asks to outlive it (`keepalive`), and a stored file's upload declares the SHA-256 of its bytes, read as a stream (`putStoredFile`).
 */
const root = `${import.meta.dirname}/..`
const { window } = new JSDOM('<!DOCTYPE html>', { url: 'http://localhost/' })
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
for (const name of ['window', 'document', 'localStorage', 'Storage', 'StorageEvent', 'navigator', 'DOMParser', 'Node', 'matchMedia', 'BroadcastChannel']) {
  Object.defineProperty(globalThis, name, { value: window[name] ?? globalThis[name], configurable: true, writable: true })
}
const server = await createServer({
  configFile: false, root, logLevel: 'error', appType: 'custom', plugins: [vue()], optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': `${root}/src` } }, server: { middlewareMode: true, ws: false },
})
after(() => server.close())
const load = path => server.ssrLoadModule(path)
const pinia = createPinia()
setActivePinia(pinia)
const { HostedRequestError } = await load('/src/app/requests/http.ts')
const { requestMessage } = await load('/src/app/requests/useRequestTask.ts')
const { schemaIssueText } = await load('/src/app/requests/schemaIssues.ts')
const { readWhole } = await load('/src/app/requests/paging.ts')
const { useI18nStore } = await load('/src/i18n/store.ts')
const { autosaveDelayMs, item, lessonDocument, lessonSchemaVersion, newId, practiceSetLimits } = await load('@testready/shared')
const i18n = useI18nStore()
await i18n.ready

test('a failure says its code\'s message with the details the Worker sent', () => {
  const media = requestMessage(new HostedRequestError(409, { error: 'lesson_media_unknown', media: ['a', 'b'] }), 'lessonSaveError')
  assert.deepEqual(media, { key: 'lessonMediaUnknown', named: { media: 'a and b' } })
  assert.match(i18n.t(media), /files this lecture does not hold for that kind of object: a and b/)
  const quota = requestMessage(new HostedRequestError(409, { error: 'text_storage_limit', limit: 2 * 1024 * 1024, used: 1024 * 1024 }), 'requestFailed')
  assert.deepEqual(quota, { key: 'textQuotaFull', named: { limit: '2 MB', used: '1 MB' } })
  const large = requestMessage(new HostedRequestError(413, { error: 'file_too_large', maxBytes: 5 * 1024 * 1024 }), 'boardImageError')
  assert.equal(i18n.t(large), 'This file is larger than the site stores. Choose a file up to 5 MB.')
  // A count message carries its count; a code the call names itself leaves the call's message; a page's status says the rest.
  assert.match(i18n.t(requestMessage(new HostedRequestError(400, { error: 'material_file_name_too_long' }), 'requestFailed')), /up to 500 characters/)
  assert.equal(requestMessage(new HostedRequestError(404, { error: 'not_found' }), 'practiceSetUnavailable'), 'practiceSetUnavailable')
  assert.equal(requestMessage(new HostedRequestError(413, { error: 'invalid_request' }), 'requestFailed'), 'requestTooLarge')
  assert.equal(requestMessage(new HostedRequestError(429), 'requestFailed'), 'requestRateLimited')
  assert.equal(requestMessage(new Error('offline'), 'tutorVoiceError'), 'tutorVoiceError')
})

test('a schema issue says what is wrong by its reason, not the schema\'s English', () => {
  const choice = item.safeParse({ prompt: 'Pick', interaction: { kind: 'choice', multiple: false, options: [{ text: 'A', correct: false }, { text: 'B', correct: false }] } })
  assert.deepEqual(choice.error.issues.map(issue => schemaIssueText(issue, i18n)), ['A choice needs a correct option.'])
  const lesson = lessonDocument.safeParse({
    version: lessonSchemaVersion, lang: 'en',
    pages: [{ id: 'p', regions: [{ id: 'r', kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }], objects: [], steps: [{ id: 's', say: 'Look.', ops: [{ op: 'add', id: 'missing' }] }] }],
  })
  assert.deepEqual(lesson.error.issues.map(issue => schemaIssueText(issue, i18n)), ['This page has no object “missing”.'])
  const typed = lessonDocument.safeParse({ version: lessonSchemaVersion, lang: 'en', pages: [{ id: 'p', regions: [], objects: [], steps: [{ id: 's', ops: [] }] }] })
  assert.deepEqual(typed.error.issues.map(issue => schemaIssueText(issue, i18n)), ['List at least 1 entry.', 'Expected a value of type string here.'])
})

test('a record read whole starts over from its first page when it changes between pages', async () => {
  const reads = []
  const revisions = [1, 2, 2, 2]
  const read = async (cursor) => {
    reads.push(cursor)
    const revision = revisions[reads.length - 1]
    return cursor === null ? { revision, rows: ['x1'], nextCursor: 'x' } : { revision, rows: ['x2'], nextCursor: null }
  }
  const { first, rows } = await readWhole(read, page => ({ revision: page.revision, rows: page.rows }), new AbortController().signal)
  assert.deepEqual(reads, [null, 'x', null, 'x'])
  assert.equal(first.revision, 2)
  assert.deepEqual(rows, ['x1', 'x2'])
})

test('a lecture\'s lesson is read whole with its narration, again from the lecture when it changes between pages', async () => {
  const { readLesson } = await load('/src/lesson/player/lessonPages.ts')
  const reads = []
  const revisions = [1, 2, 2, 2]
  const part = (revision, page, narration, nextCursor) => ({ revision, pages: [page], narration, nextCursor })
  const first = async () => {
    reads.push(null)
    const revision = revisions[reads.length - 1]
    return { lecture: { revision }, lesson: part(revision, `p1@${revision}`, { s1: ['a'] }, '1') }
  }
  const next = async (cursor) => {
    reads.push(cursor)
    return part(revisions[reads.length - 1], 'p2', null, null)
  }
  const { read, pages, narration } = await readLesson(first, next, new AbortController().signal)
  assert.deepEqual(reads, [null, '1', null, '1'])
  assert.equal(read.lecture.revision, 2)
  assert.deepEqual(pages, ['p1@2', 'p2'])
  assert.deepEqual(narration, { s1: ['a'] })
})

test('a stored file is uploaded with the SHA-256 of its bytes, read as a stream rather than whole', async () => {
  const bytes = new TextEncoder().encode('stored bytes '.repeat(50_000))
  const file = new Blob([bytes], { type: 'image/png' })
  file.arrayBuffer = () => { throw new Error('read whole') }
  let declared
  globalThis.fetch = async (_url, init) => {
    declared = init.headers['X-Content-SHA256']
    return new Response(null, { status: 204 })
  }
  const { putStoredFile } = await load('/src/app/requests/http.ts')
  await putStoredFile('/stored', file, new AbortController().signal)
  const expected = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
  assert.equal(declared, expected)
})

test('both overlay wrappers share an accessible close control with a translated name', async () => {
  const { default: close } = await load('/src/ui/overlays/OverlayClose.vue')
  const { default: dialog } = await load('/src/ui/overlays/DialogContent.vue')
  const { default: sheet } = await load('/src/ui/overlays/SheetContent.vue')
  assert.equal(dialog.props.showCloseButton.default, true)
  assert.equal(sheet.props.showCloseButton.default, true)
  try {
    i18n.setLocale('de')
    await nextTick()
    await i18n.retry()
    const html = await renderToString(h(DialogRoot, { open: true }, { default: () => h(close) }))
    assert.match(html, /<button[^>]+aria-label="Schließen"/)
    assert.doesNotMatch(html, /aria-label="Close"/)
  } finally {
    i18n.setLocale('en')
    await nextTick()
    await i18n.retry()
  }
})

/** Opens an organization whose member holds `permissions` somewhere, as its address does. */
async function inOrganization(t, ...permissions) {
  const { useSession } = await load('/src/app/access/session.ts')
  const { useOrganization } = await load('/src/app/access/organization.ts')
  const session = useSession()
  const organization = useOrganization()
  t.after(() => {
    organization.$dispose()
    session.$dispose()
    pinia.state.value = {}
  })
  const acme = { id: 'org', slug: 'acme', name: 'Acme' }
  const answers = {
    '/api/v1/auth/session': { account: { id: 'account', name: 'Ada', operator: false, expiresAt: Date.now() + 60_000 }, memberships: [{ organization: acme, status: 'active' }, { organization: { ...acme, id: 'other', slug: 'other' }, status: 'suspended' }], providers: [] },
    '/api/v1/orgs/org/session': { organization: acme, member: { id: 'member', name: 'Ada' }, held: [], heldSomewhere: permissions, accessRequests: 0, languages: { enabled: ['en', 'de'], default: 'en', content: 'de' } },
  }
  t.mock.method(globalThis, 'fetch', async url => Response.json(answers[url]))
  return { session, organization }
}

test('an organization opens for its active members, with what they may do and its languages', async t => {
  const { organization, session } = await inOrganization(t, 'practice.view')
  assert.equal(await organization.open('nowhere'), 'not-a-member')
  assert.equal(await organization.open('other'), 'suspended')
  // Two askers share one opening.
  assert.deepEqual(await Promise.all([organization.open('acme'), organization.open('acme')]), [null, null])
  assert.equal(globalThis.fetch.mock.calls.filter(({ arguments: [url] }) => url.includes('/orgs/')).length, 1)
  assert.deepEqual([organization.may('practice.view'), organization.may('content.write')], [true, false])
  assert.deepEqual([i18n.contentLocale, i18n.availableLocales.length], ['de', 2])
  // It closes with the person's session, and so does what they could do.
  session.clear()
  await nextTick()
  assert.deepEqual([organization.current, organization.may('practice.view')], [undefined, false])
  assert.equal(i18n.contentLocale, 'en')
  assert.equal(await organization.open('acme'), 'signed-out')
})

test('an organization still opening as its person leaves neither opens afterwards nor answers whoever asks next', async t => {
  const { organization, session } = await inOrganization(t, 'practice.view')
  await session.read()
  const answered = globalThis.fetch
  let answer
  t.mock.method(globalThis, 'fetch', url => url.includes('/orgs/') ? new Promise(resolve => { answer = () => resolve(answered(url)) }) : answered(url))
  const opening = organization.open('acme')
  await new Promise(resolve => setTimeout(resolve))
  session.clear()
  const next = organization.open('acme')
  answer()
  await assert.rejects(opening, { name: 'AbortError' })
  assert.equal(await next, 'signed-out')
  assert.equal(organization.current, undefined)
})

test('signing in again in another tab keeps what the same person has open, and starts over for anyone else', async t => {
  const { organization, session } = await inOrganization(t)
  await organization.open('acme')
  const open = organization.current
  const other = new BroadcastChannel('testready-account')
  t.after(() => other.close())
  const reads = () => globalThis.fetch.mock.calls.filter(({ arguments: [url] }) => url.endsWith('/auth/session')).length
  const told = async id => {
    const before = reads()
    other.postMessage(id)
    await t.waitFor(() => assert.equal(reads(), before + 1))
    await settled()
  }
  await told('account')
  assert.equal(organization.current, open)
  // Nor does it matter that the session could not be read then.
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline') })
  await told('account')
  assert.deepEqual([organization.current, session.account.id], [open, 'account'])
  // Someone else's session is not acted in with this person's page, even while it is not known whose it is.
  await told('another')
  assert.deepEqual([organization.current, session.account], [undefined, null])
})

test('a lost start is sent again as it was, and another choice is another attempt', async t => {
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const { useAttemptStart, useStartedAttempt } = await load('/src/app/content/attempts.ts')
  let starting
  const opened = []
  await renderToString(createSSRApp({ setup() { starting = useAttemptStart(); return () => null } }).provide(routerKey, { push: route => opened.push(route) }))
  const sent = []
  const answers = [new Error('lost response'), Response.json({ error: 'internal_error' }, { status: 500 }), Response.json({ error: 'not_found' }, { status: 404 }), null]
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const id = url.split('/').at(-1)
    sent.push([url.replace(id, ''), id, JSON.parse(body)])
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return answer ?? Response.json({ attempt: { id } })
  })
  const draw = { kind: 'set', setId: 'set', mode: 'random', count: 10 }
  for (let times = 0; times < 4; times++) await starting.start(draw)
  assert.deepEqual(sent[0], ['/api/v1/orgs/org/practice/attempts/', sent[0][1], draw])
  // Sent again while it may have been carried out; a refusal ends it, and the next is a new one.
  assert.deepEqual([sent[1][1], sent[2][1]], [sent[0][1], sent[0][1]])
  assert.notEqual(sent[3][1], sent[0][1])
  assert.deepEqual(opened, [{ name: 'attempt', params: { attemptId: sent[3][1] } }])
  // The attempt it answered is there for the page it opens, once.
  const handoff = useStartedAttempt()
  assert.equal(handoff.take(sent[3][1]).attempt.id, sent[3][1])
  assert.equal(handoff.take(sent[3][1]), undefined)
})

test('an attempt takes over what changed elsewhere, and sends a lost command again', async t => {
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const { useAttempt } = await load('/src/features/practice/attempt/useAttempt.ts')
  // Its page stays open: what an attempt's review reads is read for a page that shows it.
  const page = effectScope()
  t.after(() => page.stop())
  // Without the timers that drop what is not used, which would keep this process waiting.
  const app = createSSRApp({}).use(pinia).use(PiniaColada, { queryOptions: { gcTime: Infinity } })
  const attempt = app.runWithContext(() => page.run(() => useAttempt('one', () => {})))
  const at = (revision, status = 'in_progress') => ({ id: 'one', revision, status, position: 0, source: { kind: 'mistakes' }, currentQuestion: status === 'completed' ? null : { state: 'available', position: 0, question: { id: 'q' }, response: null } })
  const commands = []
  const answers = [Response.json({ attempt: at(0) }), new Error('lost'), Response.json({ attempt: at(1) }), Response.json({ error: 'attempt_conflict', current: at(5) }, { status: 409 }), Response.json({ error: 'attempt_conflict', current: at(6, 'completed') }, { status: 409 }), Response.json({ items: [], nextCursor: null })]
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    if (body) commands.push(JSON.parse(body))
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return answer
  })
  await attempt.reload()
  await attempt.answer({ kind: 'choice', selected: ['a'] })
  assert.ok(attempt.pending.value)
  await attempt.retry()
  assert.deepEqual(commands[1], commands[0])
  assert.deepEqual([attempt.pending.value, attempt.attempt.value.revision], [undefined, 1])
  await attempt.act({ type: 'move', position: 1 })
  assert.deepEqual([commands[2].expectedRevision, attempt.attempt.value.revision, attempt.message.value], [1, 5, 'savedConflict'])
  // One that ended elsewhere shows its results, not a complaint.
  await attempt.act({ type: 'finish' })
  await t.waitFor(() => assert.deepEqual(attempt.review.rows.value, []))
  assert.deepEqual([attempt.attempt.value.status, attempt.message.value], ['completed', null])
})

test('a finished attempt keeps the place of a question that no longer opens', async () => {
  const { default: review } = await load('/src/features/practice/attempt/AttemptReview.vue')
  const html = await renderToString(h(review, { entries: [{ state: 'unavailable', position: 5 }], more: false }))
  assert.match(html, /6\. This question is unavailable\./)
})

test('only the save sent as the page goes away outlives it', async t => {
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const sent = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent.push(init.keepalive)
    return new Response(null, { status: 204 })
  })
  const { studyApi } = await load('/src/features/learning/studyApi.ts')
  const signal = new AbortController().signal
  await studyApi.savePlace('l', 'x', 1, 2, false, signal)
  await studyApi.savePlace('l', 'x', 1, 3, true, signal)
  assert.deepEqual(sent, [false, true])
})

/** Runs `setup` as a page that stays open does. */
function onPage(t, setup) {
  const page = effectScope()
  t.after(() => page.stop())
  // Without the timers that drop what is not used, which would keep this process waiting.
  return createSSRApp({}).provide(routeLocationKey, reactive({ meta: { for: 'member' }, params: {}, name: 'home' })).use(pinia).use(PiniaColada, { queryOptions: { gcTime: Infinity }, mutationOptions: { gcTime: Infinity } }).runWithContext(() => page.run(setup))
}
/** Requests that wait until the test answers them. */
function heldRequests(t) {
  const sent = []
  t.mock.method(globalThis, 'fetch', (url, { body, keepalive }) => new Promise((answer, fail) => { sent.push({ url, body: body && JSON.parse(body), keepalive, answer, fail }) }))
  return sent
}
const settled = () => new Promise(resolve => setImmediate(resolve))

test('an exam answer changed while the one before is being saved shows at once and is saved after it, the last one only', async t => {
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const { useAttempt } = await load('/src/features/practice/attempt/useAttempt.ts')
  const sent = heldRequests(t)
  const attempt = onPage(t, () => useAttempt('one', () => {}))
  const pick = (...selected) => ({ kind: 'choice', selected })
  const at = (revision, response, position = 0) => Response.json({ attempt: { id: 'one', revision, status: 'in_progress', position, source: { kind: 'exam', exam: {} }, currentQuestion: { state: 'available', position, question: { id: `q${position}` }, response } } })
  const read = attempt.reload()
  await settled()
  sent[0].answer(at(0, null))
  await read

  const saving = attempt.answer(pick('a'))
  assert.equal(attempt.answering.value, true)
  void attempt.answer(pick('a', 'c'))
  void attempt.answer(pick('a', 'c', 'd'))
  assert.deepEqual(attempt.response.value, pick('a', 'c', 'd'))
  await settled()
  assert.equal(sent.length, 2)
  sent[1].answer(at(1, pick('a')))
  await settled()
  assert.deepEqual(attempt.response.value, pick('a', 'c', 'd'))
  assert.deepEqual([sent.length, sent[2].body.action.response, sent[2].body.expectedRevision], [3, pick('a', 'c', 'd'), 1])
  sent[2].answer(at(2, pick('a', 'c', 'd')))
  await saving
  assert.deepEqual([attempt.busy.value, attempt.attempt.value.revision, attempt.response.value], [false, 2, pick('a', 'c', 'd')])

  // A lost save is put right first, and what was picked since follows it.
  const lost = attempt.answer(pick('b'))
  void attempt.answer(pick('c'))
  await settled()
  sent[3].fail(new Error('lost'))
  await lost
  assert.deepEqual([sent.length, attempt.message.value !== null, attempt.response.value], [4, true, pick('c')])
  const again = attempt.retry()
  await settled()
  assert.deepEqual(sent[4].body, sent[3].body)
  sent[4].answer(at(3, pick('b')))
  await settled()
  assert.deepEqual(sent[5].body.action.response, pick('c'))
  sent[5].answer(at(4, pick('c')))
  await again
  assert.equal(sent.length, 6)

  // One that is refused takes what followed it along, and one they walk away from never reaches another question.
  const refused = attempt.answer(pick('a'))
  void attempt.answer(pick('b'))
  await settled()
  sent[6].answer(Response.json({ error: 'invalid_request' }, { status: 400 }))
  await refused
  assert.deepEqual([sent.length, attempt.response.value], [7, pick('c')])
  const left = attempt.answer(pick('a'))
  void attempt.answer(pick('b'))
  await settled()
  sent[7].fail(new Error('lost'))
  await left
  const moved = attempt.act({ type: 'move', position: 1 })
  await settled()
  sent[8].answer(at(6, null, 1))
  await moved
  assert.deepEqual([sent.length, attempt.response.value], [9, null])
})

test('a lecture that ends with a question is completed by its answer, also by one who looks away at once', async t => {
  const { usePlace } = await load('/src/features/learning/lectures/usePlace.ts')
  // Before the session sets the timer that ends it, which is cleared with the same clock.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const sent = heldRequests(t)
  const look = async state => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
    document.dispatchEvent(new window.Event('visibilitychange'))
    await settled()
  }
  const saved = async (index = sent.length - 1) => {
    sent[index].answer(new Response(null, { status: 204 }))
    await settled()
  }
  const wait = async () => {
    await nextTick()
    t.mock.timers.tick(autosaveDelayMs)
    await settled()
  }
  const lesson = { pages: [{ id: 'p', objects: [], steps: [{ id: 'one', ops: [] }, { id: 'two', ops: [], ask: 'q' }] }] }
  const open = () => {
    const playback = { applied: ref(1), total: ref(2), solved: ref([]) }
    return { ...playback, place: onPage(t, () => usePlace({ learningId: 'l', id: 'x', revision: 3, lesson }, { step: 1 }, playback, false)) }
  }

  const first = open()
  first.applied.value = 2
  await wait()
  await saved()
  assert.deepEqual([sent.length, first.place.completed.value], [1, false])
  first.solved.value = ['q']
  await wait()
  assert.equal(sent.length, 2)
  await saved()
  assert.equal(first.place.completed.value, true)
  await look('hidden')
  await look('visible')
  assert.equal(sent.length, 2)

  const second = open()
  Object.assign(second.applied, { value: 2 })
  Object.assign(second.solved, { value: ['q'] })
  await look('hidden')
  window.dispatchEvent(new window.Event('pagehide'))
  assert.deepEqual([sent.length, sent[2].keepalive], [3, true])
  // What was lost as they left is saved when they are back.
  sent[2].fail(new Error('lost'))
  await settled()
  await look('visible')
  assert.deepEqual([sent.length, sent[3].keepalive], [4, false])
  await saved()
  assert.equal(second.place.completed.value, true)
})

test('a set whose save failed midway is compared with what was stored, so discarding takes that back', async t => {
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const { questionsApi } = await load('/src/features/teach/questions/api.ts')
  const { useEditedPart } = await load('/src/app/forms/useEditedPart.ts')
  const ask = prompt => ({ id: newId(), item: { prompt, interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: 'Yes', correct: true }, { id: 'b', text: 'No', correct: false }] } } })
  const [old, ...imported] = ['old', ...Array.from({ length: practiceSetLimits.batchQuestions + 10 }, (_, index) => `${index}`)].map(ask)
  const summary = revision => ({ id: 'set', collectionId: 'course', title: 'Drill', examOnly: false, revision })
  // Its only question stands past a gap that others left.
  const read = { practiceSet: summary(4), questions: [old], positions: [7] }
  const contentOf = ({ practiceSet: { title, examOnly }, questions }) => ({ title, examOnly, questions })
  let whole = read
  const part = onPage(t, () => useEditedPart(() => contentOf(read), {
    save: (content, _saved, signal, reached) => questionsApi.saveSet(whole, content, signal, now => { reached(contentOf(whole = now)) }),
    part: contentOf, current: () => null,
  }))
  const sent = heldRequests(t)
  part.draft.value.questions = [old, ...imported]
  part.save()
  await settled()
  sent[0].answer(Response.json({ practiceSet: summary(5) }))
  await settled()
  sent[1].answer(Response.json({ error: 'internal_error' }, { status: 500 }))
  await t.waitFor(() => assert.ok(part.message.value))
  assert.deepEqual([part.dirty.value, part.overtaken.value, part.draft.value.questions.length], [true, false, imported.length + 1])

  part.discard()
  const stored = part.draft.value.questions
  assert.deepEqual([part.dirty.value, stored.length], [false, sent[0].body.questions.length + 1])
  // Taking them out again reaches every question the first request stored.
  part.draft.value.questions = [old]
  part.save()
  await settled()
  const taken = sent.slice(2).flatMap(({ body }) => body.removed)
  assert.deepEqual([sent[2].body.revision, taken.length, taken.includes(old.id)], [5, stored.length - 1, false])
  sent[2].answer(Response.json({ practiceSet: summary(6) }))
  await t.waitFor(() => assert.equal(part.busy.value, false))
  assert.deepEqual([whole.questions, whole.positions, part.dirty.value], [[old], [0], false])
})

/** The assistant of someone who has one, and the requests it makes, each answered by the test. */
async function assistantOf(t) {
  const { organization } = await inOrganization(t, 'learning.explain')
  await organization.open('acme')
  organization.current = { ...organization.current, tutorModel: { acceptsImages: false } }
  const { useAssistant } = await load('/src/assistant/useAssistant.ts')
  const assistant = onPage(t, () => useAssistant())
  t.after(() => assistant.$dispose())
  const sent = heldRequests(t)
  /** An answer as it comes: `say` sends an event, and `end` closes the connection, or breaks it. */
  const events = async index => {
    let stream
    sent[index].answer(new Response(new ReadableStream({ start(controller) { stream = controller } }), { headers: { 'Content-Type': 'text/event-stream' } }))
    await settled()
    return {
      async say(data, event = 'event') { stream.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); await settled() },
      async end(error) { if (error) stream.error(error); else stream.close(); await settled(); await settled() },
    }
  }
  const at = index => sent[index].url.replace('/api/v1/orgs/org/assistant/', '').replace(assistant.conversation, 'here')
  const turn = (id, index, reply = 'Done.') => ({ turn: { id, index, place: {}, question: 'Why?', about: null, picture: null, reply, changes: [] }, conversation: { id: assistant.conversation, title: 'Why?', updatedAt: 0 } })
  return { assistant, sent, events, at, turn }
}

test('an answer whose connection breaks is taken up where it stands, and one that is gone says so', async t => {
  const { assistant, sent, events, at, turn } = await assistantOf(t)
  void assistant.ask('Why?')
  await settled()
  const { id } = sent[0].body
  const first = await events(0)
  await first.say({ asked: { id, question: 'Why?', about: null, picture: null } })
  await first.say({ text: 'Beca' })
  await first.end(new Error('lost'))
  assert.deepEqual([at(1), sent[1].body], ['conversations/here/run', undefined])
  const again = await events(1)
  await again.say({ asked: { id, question: 'Why?', about: null, picture: null } })
  await again.say({ text: 'Because it' })
  assert.equal(assistant.asking.text, 'Because it')
  await again.say(turn(id, 1))
  await again.end()
  assert.deepEqual([assistant.asking, assistant.turns.length, assistant.failed], [null, 1, null])

  void assistant.ask('And then?')
  await settled()
  const lost = await events(2)
  await lost.end()
  sent[3].answer(Response.json({ error: 'not_found' }, { status: 404 }))
  await settled()
  assert.deepEqual([assistant.asking, assistant.failed.question, assistant.failed.message, sent.length], [null, 'And then?', 'assistantFailed', 4])
})

test('someone who opens the assistant anew finds the answer they left, and what they ask at once goes first', async t => {
  const { assistant, sent, events, at, turn } = await assistantOf(t)
  assistant.open = true
  await settled()
  assert.equal(at(0), 'running')
  sent[0].answer(Response.json({ conversation: 'left', turns: [turn('one', 1).turn], before: null }))
  await settled()
  assert.deepEqual([assistant.conversation, assistant.turns.length, at(1)], ['left', 1, 'conversations/here/run'])
  const answer = await events(1)
  await answer.say({ asked: { id: 'two', question: 'What now?', about: null, picture: 'shown' } })
  await answer.say({ tool: 'my_learning' })
  assert.deepEqual([assistant.asking.question, assistant.asking.tool, assistant.asking.shown], ['What now?', 'my_learning', '/api/v1/orgs/org/assistant/pictures/shown'])
  await answer.say(turn('two', 2))
  await answer.end()
  assert.deepEqual([assistant.asking, assistant.turns.map(({ id }) => id)], [null, ['one', 'two']])
  // Opened again, there is nothing to look for.
  assistant.open = false
  await settled()
  assistant.open = true
  await settled()
  assert.equal(sent.length, 2)
})

test('what was stopped, left or undone stays apart from what follows', async t => {
  const { assistant, sent, events, at, turn } = await assistantOf(t)
  const change = state => ({ id: 'change', act: 'created', state, item: null, names: { item: 'Set' }, undo: state === 'done' })
  void assistant.ask('Why?')
  await settled()
  const answer = await events(0)
  await answer.say({ change: change('done') })
  // Undone while it is still being answered, it shows so at once.
  assistant.settle({ changes: [change('done')], how: 'undo' })
  await t.waitFor(() => assert.equal(at(1), 'changes/change/undo'))
  sent[1].answer(Response.json(change('undone')))
  await t.waitFor(() => assert.equal(assistant.asking.changes[0].state, 'undone'))

  // A question asked before the Worker has said that it stopped is not stopped with it.
  assistant.stop()
  await settled()
  const stop = sent.findIndex(({ url }) => url.endsWith('/stop'))
  void assistant.ask('And now?')
  await settled()
  const next = sent.length - 1
  sent[stop].answer(new Response(null, { status: 204 }))
  await settled()
  const second = await events(next)
  await second.say(turn(sent[next].body.id, 1))
  await second.end()
  assert.deepEqual([assistant.turns.length, assistant.failed], [1, null])

  // The part before belongs to the conversation it was asked for.
  const before = assistant.read(assistant.conversation, new AbortController().signal, 1)
  await settled()
  assistant.begin()
  sent.at(-1).answer(Response.json({ conversation: {}, turns: [turn('old', 0).turn], before: null, running: false }))
  await before
  assert.deepEqual(assistant.turns, [])
})

test('the exam clock loses the time the device slept, and has the Worker say what is left', async t => {
  const { useExamClock } = await load('/src/features/practice/attempt/examClock.ts')
  let [page, device] = [1000, 5_000_000]
  t.mock.method(performance, 'now', () => page)
  t.mock.method(Date, 'now', () => device)
  t.mock.timers.enable({ apis: ['setInterval'] })
  let asked = 0
  const clock = onPage(t, () => useExamClock(() => { asked++ }))
  const pass = async (ms, slept = 0) => {
    page += ms
    device += ms + slept
    t.mock.timers.tick(250)
    await nextTick()
  }
  const minutes = count => count * 60_000
  clock.set(minutes(40))
  await pass(minutes(1))
  assert.deepEqual([clock.remaining.value, asked], [minutes(39), 0])
  // The lid was closed for half an hour.
  await pass(1000, minutes(30))
  assert.deepEqual([clock.remaining.value, clock.level.value, asked], [minutes(9) - 1000, 'normal', 1])
  await pass(1000)
  assert.equal(asked, 1)
  clock.set(minutes(8))
  await pass(1000)
  assert.deepEqual([clock.remaining.value, asked], [minutes(8) - 1000, 1])
  // Longer than there was left, it is over.
  await pass(1000, minutes(30))
  assert.deepEqual([clock.remaining.value, clock.level.value, asked], [0, 'over', 2])
})

test('a file with a field the format lacks is told which, and not that all of it is wrong', async () => {
  const { importProblems } = await load('/src/features/teach/questions/importIssues.ts')
  const { practiceSetFileSchema } = await load('@testready/shared')
  const file = { title: 'Set', description: 'x', questions: [{ points: 2, item: { prompt: 'Why?', interaction: { kind: 'choice', options: [{ text: 'A', correct: true, mark: 1 }, { text: 'B' }] } } }] }
  const problems = importProblems(file, practiceSetFileSchema.safeParse(file).error.issues, i18n)
  assert.equal(problems.length, 3)
  for (const [index, field] of ['description', 'points', 'mark'].entries()) assert.ok(problems.some(line => line.includes(`not part of the format: ${field}`)), `${field}: ${problems[index]}`)
  assert.ok(problems.every(line => !line.includes('not a question') && !line.includes('must be')), problems.join('; '))
})

test('what was taken out goes back to its place, once', async () => {
  const { putBack } = await load('/src/features/teach/records/putBack.ts')
  const [a, b, c] = ['a', 'b', 'c'].map(id => ({ id }))
  assert.deepEqual(putBack([a, c], 1, b), [a, b, c])
  assert.deepEqual(putBack([a, b, c], 1, b), [a, b, c])
})

test('a model option is sent only where the provider can take it', async () => {
  const { optionsValid } = await load('/src/features/ai/models/ModelOptions.vue')
  const { hostedAiProfileDefaults } = await load('@testready/shared')
  const options = more => optionsValid({ ...hostedAiProfileDefaults, maxTokens: null, temperature: null, topP: null, reasoningEffort: null, ...more })
  assert.deepEqual([{}, { temperature: 0.7 }, { temperature: 99 }, { maxTokens: 1.5 }, { timeoutSeconds: Number.NaN }, { retries: null }].map(options), [true, true, false, false, false, false])
})
