// Requests of pages that have not moved to organizations yet (design/platform/pages.md). They run again when those pages do.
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

