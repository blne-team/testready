import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createSSRApp, h, nextTick } from 'vue'
import { routerKey } from 'vue-router'
import { renderToString } from 'vue/server-renderer'
import { DialogRoot } from 'reka-ui'
import vue from '@vitejs/plugin-vue'
import { JSDOM } from 'jsdom'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * How the browser talks to the Worker (`src/app`): every failure says its error code's message with the details the
 * Worker sent (`requestMessage`), a schema's issues say what is wrong in the interface language (`schemaIssueText`),
 * every paged list adds a page's rows once each and drops an abandoned read (`usePagedList`), a record read whole starts
 * over when it changes between pages (`readWhole`), as a lecture's lesson does (`readLesson`), only the save sent as the page goes away asks to outlive it
 * (`keepalive`), and a stored file's upload declares the SHA-256 of its bytes, read as a stream (`putStoredFile`).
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
const { HostedRequestError } = await load('/src/app/http.ts')
const { requestMessage } = await load('/src/app/useRequestTask.ts')
const { schemaIssueText } = await load('/src/app/schemaIssues.ts')
const { readWhole, usePagedList } = await load('/src/app/paging.ts')
const { useI18nStore } = await load('/src/i18n/store.ts')
const { item, lessonDocument, lessonSchemaVersion } = await load('@testready/shared')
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

/** A request task as `useRequestTask` runs one, without a view: each run with its own signal, failures kept. */
function task() {
  const failures = []
  let controller = new AbortController()
  return {
    failures,
    abandon() { controller.abort(); controller = new AbortController() },
    run: async (work, error) => {
      const { signal } = controller
      try { await work(signal) } catch (cause) { if (!signal.aborted) failures.push(error, cause) }
    },
  }
}

test('a paged list adds each page after the rows listed, each row once, and drops a read the view abandoned', async () => {
  const pages = { null: { rows: [{ id: 'a' }, { id: 'b' }], nextCursor: 'b' }, b: { rows: [{ id: 'b' }, { id: 'c' }], nextCursor: null } }
  const runner = task()
  const list = usePagedList('rows', async cursor => pages[cursor], { task: runner })
  await list.load()
  assert.deepEqual(list.rows.value.map(row => row.id), ['a', 'b'])
  await list.more()
  assert.deepEqual(list.rows.value.map(row => row.id), ['a', 'b', 'c'])
  assert.equal(list.cursor.value, null)
  // A read the view moves on from changes nothing.
  let release
  const slow = usePagedList('rows', () => new Promise(resolve => { release = resolve }), { task: runner })
  const reading = slow.load()
  runner.abandon()
  release(pages.null)
  await reading
  assert.equal(slow.rows.value, undefined)
  assert.deepEqual(runner.failures, [])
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
  const { readLesson } = await load('/src/features/learning/lesson/lessonPages.ts')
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
  const { putStoredFile } = await load('/src/app/http.ts')
  await putStoredFile('/stored', file, new AbortController().signal)
  const expected = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
  assert.equal(declared, expected)
})

test('both overlay wrappers share an accessible close control with a translated name', async () => {
  const { default: close } = await load('/src/ui/OverlayClose.vue')
  const { default: dialog } = await load('/src/ui/DialogContent.vue')
  const { default: sheet } = await load('/src/ui/SheetContent.vue')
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
  const { useSession } = await load('/src/app/session.ts')
  const { useOrganization } = await load('/src/app/organization.ts')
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

test('a lost start is sent again as it was, and another choice is another attempt', async t => {
  const { organization } = await inOrganization(t)
  await organization.open('acme')
  const { useAttemptStart, useStartedAttempt } = await load('/src/app/attempts.ts')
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
  const { useAttempt } = await load('/src/features/practice/useAttempt.ts')
  let attempt
  await renderToString(createSSRApp({ setup() { attempt = useAttempt('one', () => {}); return () => null } }))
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
  const { default: review } = await load('/src/features/practice/AttemptReview.vue')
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
