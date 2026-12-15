import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createSSRApp, h, nextTick, ref } from 'vue'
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
 * (`keepalive`), audio or video is refused before it is sent while the site does not transcribe (`originalProblem`), and a stored file's upload declares the SHA-256 of its bytes, read as a stream (`putStoredFile`).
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
  const images = requestMessage(new HostedRequestError(409, { error: 'lesson_image_unknown', images: ['a', 'b'] }), 'lessonSaveError')
  assert.deepEqual(images, { key: 'lessonImageUnknown', named: { images: 'a and b' } })
  assert.match(i18n.t(images), /images this lecture does not hold: a and b/)
  const quota = requestMessage(new HostedRequestError(409, { error: 'text_storage_limit', limit: 2 * 1024 * 1024, used: 1024 * 1024 }), 'requestFailed')
  assert.deepEqual(quota, { key: 'textQuotaFull', named: { limit: '2 MB', used: '1 MB' } })
  const large = requestMessage(new HostedRequestError(413, { error: 'image_too_large', maxBytes: 5 * 1024 * 1024 }), 'boardImageError')
  assert.equal(i18n.t(large), 'This image is larger than the site stores (5 MB), even scaled down. Choose a smaller image.')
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

test('audio or video is refused before anything is sent while the site does not transcribe', async () => {
  const { importOriginal, originalProblem } = await load('/src/app/materials.ts')
  const { useHostedSession } = await load('/src/app/session.ts')
  const session = useHostedSession()
  const recording = new window.File(['speech'], 'lecture.mp3', { type: 'audio/mpeg' })
  let sent = 0
  globalThis.fetch = async () => { sent++; throw new Error('nothing is sent') }
  session.siteAi = { ...session.siteAi, capabilities: [] }
  assert.deepEqual(await importOriginal(recording, 'k', '/uploads', {}, new AbortController().signal), { problem: 'materialMediaUntranscribed' })
  assert.equal(sent, 0)
  session.siteAi = { ...session.siteAi, capabilities: ['transcription'] }
  assert.equal(originalProblem(recording), undefined)
  // Disposing the session closes its channel to other tabs, which would keep the test running.
  session.$dispose()
})

test('only the save sent as the page goes away outlives it', async () => {
  const sent = []
  globalThis.fetch = async (_url, init) => {
    sent.push(init.keepalive)
    return new Response(JSON.stringify({ revision: 1 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const { boardConnection, learning } = await load('/src/features/learning/api.ts')
  const signal = new AbortController().signal
  await learning.saveProgress('l', 'x', 1, 2, false, signal)
  await learning.saveProgress('l', 'x', 1, 3, true, signal)
  const board = boardConnection('l', { id: 'b', content: { revision: 0, items: [] } })
  await board.save(0, { put: [], remove: ['i'] }, false, signal)
  await board.save(1, { put: [], remove: ['j'] }, true, signal)
  assert.deepEqual(sent, [false, true, false, true])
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

test('opening or finishing a completed attempt leaves its review to the page that requests it', async t => {
  const { attemptsApi } = await load('/src/app/attempts.ts')
  const completed = { id: 'example', status: 'completed' }
  const unavailable = { state: 'unavailable', position: 0 }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([String(url), init.method])
    return String(url).includes('/review')
      ? Response.json({ questions: [unavailable], nextCursor: '0' })
      : Response.json({ attempt: completed })
  })
  const signal = new AbortController().signal
  assert.deepEqual((await attemptsApi.attempt(completed.id, signal)).attempt, completed)
  assert.deepEqual((await attemptsApi.change(completed.id, { action: { type: 'finish' } }, signal)).attempt, completed)
  assert.equal(requests.length, 2)
  assert.equal(requests.some(([url]) => url.includes('/review')), false)

  const page = usePagedList('questions', (cursor, abort) => attemptsApi.review(completed.id, cursor, abort), {
    task: task(), idOf: question => String(question.position),
  })
  await page.load()
  assert.deepEqual(page.rows.value, [unavailable])
  assert.equal(page.cursor.value, '0')
  assert.equal(requests.length, 3)
  assert.match(requests[2][0], /\/review$/)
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

test('exam review requires a page of questions and renders the unavailable slot', async () => {
  const { default: review } = await load('/src/features/exams/ExamReviewQuestions.vue')
  assert.equal(review.props.entries.required, true)
  const html = await renderToString(h(review, { entries: [{ state: 'unavailable', position: 5 }], more: false }))
  assert.match(html, /6\. This question is unavailable\./)
})

test('manager preview choices and linked directory records use separate bounded requests', async t => {
  const { managerApi } = await load('/src/features/manage/api.ts')
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(String(url), window.location.origin))
    return Response.json({})
  })
  const signal = new AbortController().signal
  await managerApi.collectionPreview('collection', signal)
  await managerApi.previewChoices('collection', 'module', 'learning', 'after', signal)
  await managerApi.groups(null, 'linked-group', signal)
  await managerApi.collections(null, 'linked-collection', signal)
  assert.deepEqual(requests.map(url => [url.pathname, Object.fromEntries(url.searchParams)]), [
    ['/api/v1/manager/collections/collection/preview', {}],
    ['/api/v1/manager/collections/collection/preview/choices', { kind: 'module', learningId: 'learning', cursor: 'after' }],
    ['/api/v1/manager/groups', { id: 'linked-group' }],
    ['/api/v1/manager/collections', { id: 'linked-collection' }],
  ])
})

test('a settings save refreshes the session once and Learning follows the new tutor model and grants', async t => {
  const { aiApi } = await load('/src/features/ai-settings/api.ts')
  const { useHostedSession } = await load('/src/app/session.ts')
  const { useLearningAccess } = await load('/src/features/learning/learningContext.ts')
  const session = useHostedSession()
  t.after(() => session.$dispose())
  const { canAsk } = useLearningAccess()
  const signal = new AbortController().signal
  const requests = []
  const account = { id: 'editor', permissions: ['learning.view', 'learning.explain'], expiresAt: Date.now() + 60000, tutorModel: null }
  const site = {
    languages: { enabled: ['en', 'de'], defaultLocale: 'en', contentLocale: 'en' },
    signIn: { registration: false, allowedDomains: [], providers: [] }, limits: { uploadBytes: 1000 },
    ai: { capabilities: ['speech', 'transcription'], traceRetentionDays: 7 },
  }
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    requests.push([method, url])
    if (method === 'GET') return Response.json({ account, site })
    return Response.json({ revision: 2 })
  })
  await session.read()
  assert.equal(canAsk.value, false)
  requests.length = 0
  account.tutorModel = { acceptsImages: true }
  assert.deepEqual(await aiApi.saveProfile('profile', { makeDefault: true }, signal), { revision: 2 })
  assert.deepEqual(requests, [['PUT', '/api/v1/manager/ai/profiles/profile'], ['GET', '/api/v1/auth/session']])
  assert.equal(canAsk.value, true)
  assert.deepEqual(session.siteAi, site.ai)
  account.permissions = ['learning.view']
  await aiApi.assignProfile('group', { profileId: 'profile' }, signal)
  assert.equal(canAsk.value, false)
  assert.equal(requests.length, 4)
  await aiApi.test({}, signal)
  assert.equal(requests.length, 5)
  const failure = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'management_conflict' }, { status: 409 }))
  await assert.rejects(aiApi.saveMedia('speech', {}, signal), HostedRequestError)
  assert.equal(failure.mock.callCount(), 1)
})

test('a second tab refreshes in place after a settings change, even during an older session read', async t => {
  const { siteSettingsApi } = await load('/src/features/site-settings/api.ts')
  const { useHostedSession } = await load('/src/app/session.ts')
  const other = useHostedSession(createPinia())
  const editor = useHostedSession(pinia)
  t.after(() => {
    other.$dispose()
    editor.$dispose()
    setActivePinia(pinia)
  })
  const previous = { id: 'owner', expiresAt: Date.now() + 60000, quotas: { answerChars: 100 } }
  const site = {
    languages: { enabled: ['en', 'de'], defaultLocale: 'en', contentLocale: 'en' },
    signIn: { registration: false, allowedDomains: [], providers: [] },
    ai: { capabilities: [], traceRetentionDays: 7 },
  }
  const session = limit => Response.json({ account: { ...previous, quotas: { answerChars: limit } }, site: { ...site, limits: { uploadBytes: limit } } })
  const pending = Promise.withResolvers()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    calls.push(method)
    if (method === 'PUT') return Response.json({ revision: 2 })
    assert.equal(url, '/api/v1/auth/session')
    return calls.length === 1 ? pending.promise : session(200)
  })
  editor.account = previous
  other.account = previous
  const older = other.refresh()
  setActivePinia(pinia)
  await siteSettingsApi.saveLimits({ revision: 1 }, new AbortController().signal)
  assert.equal(editor.answerChars, 200)
  assert.equal(other.account, previous)
  pending.resolve(session(100))
  await older
  await t.waitFor(() => assert.equal(other.answerChars, 200))
  assert.equal(other.siteLimits.uploadBytes, 200)
  assert.deepEqual(calls, ['GET', 'PUT', 'GET', 'GET'])
})

test('the provider fields offer only keys for the selected provider and approved endpoint', async () => {
  const { default: fields } = await load('/src/features/ai-settings/AiProviderFields.vue')
  const { hostedAiProviders } = await load('@testready/shared')
  const root = hostedAiProviders['fish-audio'].baseURL
  const credentials = [root, root + '/tts', 'https://other.example'].map((endpoint, i) => ({ id: String(i), endpoint, name: 'key-' + i }))
  const snapshot = { credentials, endpointPolicy: { any: false, endpoints: [root, root + '/tts'] } }
  const render = (use, provider) => renderToString(createSSRApp(fields, { snapshot, use, modelValue: { provider, credentialId: '' } })
    .component('RouterLink', (_, { slots }) => slots.default?.()))
  const speech = await render('speech', 'fish-audio')
  assert.match(speech, /key-0/)
  assert.doesNotMatch(speech, /key-[12]/)
  const image = await render('image', 'pi-image')
  assert.match(image, /key-1/)
  assert.doesNotMatch(image, /key-2/)
  assert.equal(requestMessage(new HostedRequestError(400, { error: 'ai_endpoint_mismatch' }), 'requestFailed'), 'workspaceAiEndpointMismatch')
})

test('a lost practice start reuses the attempt id only for the same release and choice', async t => {
  const { usePracticeAttempt } = await load('/src/features/practice/usePracticeAttempt.ts')
  const { useHostedSession } = await load('/src/app/session.ts')
  const session = useHostedSession()
  t.after(() => session.$dispose())
  session.account = { id: 'learner', permissions: ['practice.view', 'practice.submit'] }
  let practice
  const app = createSSRApp({
    setup() {
      practice = usePracticeAttempt({ attemptId: ref(''), setSlug: ref('set') })
      return () => null
    },
  })
  const opened = []
  app.provide(routerKey, { push: route => opened.push(route.params.id) })
  await renderToString(app)
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const id = url.split('/').at(-1)
    sent.push({ id, body: JSON.parse(body) })
    if (sent.length < 5) throw new Error('lost response')
    return Response.json({ attempt: { id } })
  })
  const set = { slug: 'set', version: 1, title: 'Practice' }
  const draw = { mode: 'random', count: 10 }
  await practice.start({ ...set, ...draw })
  await practice.start({ ...set, ...draw })
  assert.ok(sent[0].id)
  assert.deepEqual(sent[1], sent[0])
  await practice.start({ ...set, ...draw, count: 25 })
  await practice.start({ ...set, version: 2, ...draw, count: 25 })
  await practice.start({ ...set, version: 2, ...draw, count: 25 })
  assert.notEqual(sent[2].id, sent[1].id)
  assert.notEqual(sent[3].id, sent[2].id)
  assert.deepEqual(sent[4], sent[3])
  assert.deepEqual(opened, [sent[3].id])
})

test('changing practice questions abandons the previous tutor reply, draft and history', async t => {
  const { useConversation } = await load('/src/tutor/useConversation.ts')
  const { useHostedSession } = await load('/src/app/session.ts')
  const session = useHostedSession()
  t.after(() => session.$dispose())
  let questionId = 'first'
  let tutor
  await renderToString(createSSRApp({
    setup() {
      tutor = useConversation({ kind: 'practice', place: () => ({ attemptId: 'attempt', questionId }) })
      return () => null
    },
  }))
  const reply = Promise.withResolvers()
  let sending
  t.mock.method(globalThis, 'fetch', async (url, { method, signal }) => {
    if (method === 'POST') {
      sending = signal
      return reply.promise
    }
    const id = new URL(url, 'https://example.org').searchParams.get('questionId')
    if (id) return Response.json({ conversations: [{ id }], nextCursor: id === 'first' ? 'more' : null })
    return Response.json({ conversation: { id: url.split('/').at(-1) }, turns: [{ index: 1 }], available: true })
  })
  tutor.resume()
  await t.waitFor(() => assert.equal(tutor.openId.value, 'first'))
  await t.waitFor(() => assert.equal(tutor.busy.value, false))
  assert.equal(tutor.moreConversations.value, 'more')
  tutor.ask({ text: 'Explain' })
  await t.waitFor(() => assert.ok(sending))
  tutor.draft.value = 'Another question'
  questionId = 'second'
  tutor.changePlace()
  assert.equal(sending.aborted, true)
  assert.equal(tutor.draft.value, '')
  assert.equal(tutor.conversations.value, undefined)
  assert.equal(tutor.moreConversations.value, null)
  tutor.resume()
  await t.waitFor(() => assert.equal(tutor.busy.value, false))
  reply.resolve(Response.json({ turn: { index: 2 } }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(tutor.openId.value, 'second')
  assert.deepEqual(tutor.conversations.value, [{ id: 'second' }])
  assert.deepEqual(tutor.turns.value, [{ index: 1 }])
})
