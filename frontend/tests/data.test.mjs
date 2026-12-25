import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'
import { createSSRApp, effectScope, nextTick, ref } from 'vue'
import { PiniaColada } from '@pinia/colada'
import vue from '@vitejs/plugin-vue'
import { JSDOM } from 'jsdom'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * What an organization's pages read is asked for once and kept, until its time is over or a save changes what it is about
 * (`src/app/requests/data.ts`): which reads a save makes out of date, what is read again at once and what only when it is next opened.
 */
const root = `${import.meta.dirname}/..`
const { window } = new JSDOM('<!DOCTYPE html>', { url: 'http://localhost/' })
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
for (const name of ['window', 'document', 'localStorage', 'Storage', 'StorageEvent', 'navigator', 'matchMedia', 'BroadcastChannel']) {
  Object.defineProperty(globalThis, name, { value: window[name] ?? globalThis[name], configurable: true, writable: true })
}
const server = await createServer({
  configFile: false, root, logLevel: 'error', appType: 'custom', plugins: [vue()], optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': `${root}/src` } }, server: { middlewareMode: true, ws: false },
})
after(() => server.close())
const { about, dataDefaults, useKept, useList, useRead, useSave, whole } = await server.ssrLoadModule('/src/app/requests/data.ts')
const { useOrganization } = await server.ssrLoadModule('/src/app/access/organization.ts')

/** What was asked of the Worker, and what it answers at each address: by default how many times it was asked there. */
let asked = []
let answers = {}
const settle = async () => { for (let turn = 0; turn < 10; turn++) await new Promise(done => { setImmediate(done) }) }
globalThis.fetch = async (url, { method = 'GET', signal }) => {
  const path = url.replace('/api/v1/orgs/org', '')
  asked.push(`${method} ${path}`)
  const answer = await (answers[`${method} ${path}`] ?? (() => ({ times: asked.filter(entry => entry === `${method} ${path}`).length })))()
  signal.throwIfAborted()
  return answer instanceof Response ? answer : Response.json(answer)
}

let page
let pinia
/** The last page is left and its stores let go of what they hold, such as the channel to other tabs, which would keep this process waiting. */
afterEach(() => {
  page?.stop()
  page = undefined
  disposePinia(pinia)
})
beforeEach(() => {
  asked = []
  answers = {}
  const app = createSSRApp({})
  pinia = createPinia()
  app.use(pinia)
  // Without the timers that drop what is not used, which would keep this process waiting.
  app.use(PiniaColada, { queryOptions: { ...dataDefaults.queryOptions, gcTime: Infinity }, mutationOptions: { gcTime: Infinity } })
  setActivePinia(pinia)
  app.runWithContext(() => { useOrganization().current = { organization: { id: 'org' } } })
  open = use => {
    const scope = effectScope()
    page = scope
    return [app.runWithContext(() => scope.run(use)), () => scope.stop()]
  }
})
/** Opens a page that uses these; what it has, and leaving it. */
let open
const signal = new AbortController().signal

test('what one page read is there for the next, which asks for nothing', async () => {
  const course = () => about('courses').one('/courses/a')
  const [first, leave] = open(() => useRead(course))
  await settle()
  assert.deepEqual(first.value.value, { times: 1 })
  leave()
  const [second] = open(() => useRead(course))
  assert.deepEqual(second.value.value, { times: 1 })
  await settle()
  assert.deepEqual(asked, ['GET /courses/a'])
})

test('a save makes out of date what it is about and what follows from that, and nothing else', async () => {
  const reads = { course: about('courses').one('/courses/a'), home: about('progress').one('/home'), material: about('library').one('/materials/m'), group: about('people').one('/groups/g') }
  const visit = async () => {
    const [, leave] = open(() => Object.values(reads).map(read => useRead(() => read)))
    await settle()
    leave()
  }
  await visit()
  asked = []
  await about('progress').send('/practice/attempts/x', signal, 'PATCH', {})
  await visit()
  assert.deepEqual(asked.sort(), ['GET /courses/a', 'GET /home', 'PATCH /practice/attempts/x'])
  asked = []
  await about('people').send('/groups/g', signal, 'PATCH', {})
  await visit()
  assert.deepEqual(asked.length, 5)
})

test('a save that failed may have been carried out, so what it changes is read again too', async () => {
  const [, leave] = open(() => useRead(() => about('progress').one('/home')))
  await settle()
  leave()
  answers['PUT /practice/attempts/x'] = () => new Response('{}', { status: 500 })
  await assert.rejects(about('progress').send('/practice/attempts/x', signal, 'PUT', {}))
  open(() => useRead(() => about('progress').one('/home')))
  await settle()
  assert.equal(asked.filter(entry => entry === 'GET /home').length, 2)
})

test('after a save the page reads again what it shows, unless the save puts its answer there', async () => {
  const group = () => about('people').one('/groups/g')
  const rename = (_name, abort) => about('people').send('/groups/g', abort, 'PATCH', {})
  answers['PATCH /groups/g'] = () => ({ times: 'answered' })
  const [shown] = open(() => ({ group: useRead(group), renaming: useSave(rename), taking: useSave(rename, { takes: answer => useKept().put(group(), answer) }) }))
  await settle()
  shown.renaming.save('new')
  await settle()
  assert.deepEqual(shown.group.value.value, { times: 2 })
  shown.taking.save('newer')
  await settle()
  assert.deepEqual(shown.group.value.value, { times: 'answered' })
  assert.deepEqual(asked, ['GET /groups/g', 'PATCH /groups/g', 'GET /groups/g', 'PATCH /groups/g'])
})

test('what is sent in the background asks for nothing until a page needs it', async () => {
  const [overview, leave] = open(() => useRead(() => about('courses').one('/learnings/l')))
  await settle()
  await about('courses').send('/learnings/l/progress', signal, 'PUT', {})
  await settle()
  assert.deepEqual(asked, ['GET /learnings/l', 'PUT /learnings/l/progress'])
  // The page knows what it changed, which does not make the rest of it up to date.
  open(() => useKept().anticipate(about('courses').one('/learnings/l'), now => ({ ...now, completed: true })))
  assert.deepEqual(overview.value.value, { times: 1, completed: true })
  leave()
  const [again] = open(() => useRead(() => about('courses').one('/learnings/l')))
  await settle()
  assert.deepEqual(again.value.value, { times: 2 })
})

test('a read under way when something changed begins again, so that an older answer is not kept', async () => {
  let release
  answers['GET /home'] = () => new Promise(resolve => { release = resolve })
  const [home] = open(() => useRead(() => about('progress').one('/home')))
  await settle()
  const old = release
  await about('progress').send('/practice/attempts/x', signal, 'PATCH', {})
  await settle()
  release({ now: true })
  old({ now: false })
  await settle()
  assert.deepEqual(home.value.value, { now: true })
})

test('a list adds each page after the rows there are, each row once, and keeps its rows while others are looked for', async () => {
  answers = {
    'GET /members': () => ({ items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'b' }), 'GET /members?cursor=b': () => ({ items: [{ id: 'b' }, { id: 'c' }], nextCursor: null }),
    'GET /members?q=z': () => ({ items: [{ id: 'z' }], nextCursor: null }),
  }
  const q = ref('')
  const [list] = open(() => useList(() => about('people').list('/members', { q: q.value })))
  const ids = () => list.rows.value?.map(({ id }) => id)
  assert.equal(ids(), undefined)
  await settle()
  assert.deepEqual([ids(), list.more.value], [['a', 'b'], true])
  await list.next()
  assert.deepEqual([ids(), list.more.value], [['a', 'b', 'c'], false])
  q.value = 'z'
  await nextTick()
  assert.deepEqual(ids(), ['a', 'b', 'c'])
  await settle()
  assert.deepEqual(ids(), ['z'])
  // All of a list is another reading of it.
  const [all] = open(() => useRead(() => whole(about('people').list('/members'))))
  await settle()
  assert.deepEqual(all.value.value.map(({ id }) => id), ['a', 'b', 'b', 'c'])
})

test('a list whose first page came with its record asks only for the pages after it', async () => {
  answers['GET /groups/g/members?cursor=b'] = () => ({ items: [{ id: 'c' }], nextCursor: null })
  const [list] = open(() => useList(() => about('people').list('/groups/g/members'), { first: () => ({ items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'b' }) }))
  await settle()
  assert.deepEqual([asked, list.rows.value.length, list.more.value], [[], 2, true])
  await list.next()
  await settle()
  assert.deepEqual([asked, list.rows.value.map(({ id }) => id), list.more.value], [['GET /groups/g/members?cursor=b'], ['a', 'b', 'c'], false])
})

test('a list whose first page came with its record says when the next did not come, and still has more', async () => {
  answers['GET /groups/g/members?cursor=b'] = () => new Response('{}', { status: 500 })
  const [list] = open(() => useList(() => about('people').list('/groups/g/members'), { first: () => ({ items: [{ id: 'a' }], nextCursor: 'b' }) }))
  await list.next()
  await settle()
  assert.deepEqual([list.rows.value.length, list.more.value, list.message.value], [1, true, 'requestLoadFailed'])
  for (const again of [list.next, list.retry]) {
    await again()
    await settle()
  }
  assert.deepEqual([asked.length, list.more.value], [3, true])
  answers['GET /groups/g/members?cursor=b'] = () => ({ items: [{ id: 'b' }], nextCursor: null })
  await list.retry()
  await settle()
  assert.deepEqual([list.rows.value.map(({ id }) => id), list.more.value, list.message.value], [['a', 'b'], false, null])
})

test('a page of a list that could not be read is asked for again, and the rows stay', async () => {
  answers = { 'GET /members': () => ({ items: [{ id: 'a' }], nextCursor: 'a' }), 'GET /members?cursor=a': () => new Response('{}', { status: 500 }) }
  const [list] = open(() => useList(() => about('people').list('/members')))
  await settle()
  await list.next()
  assert.deepEqual([list.message.value, list.rows.value.length], ['requestLoadFailed', 1])
  answers['GET /members?cursor=a'] = () => ({ items: [{ id: 'b' }], nextCursor: null })
  await list.retry()
  assert.deepEqual([list.message.value, list.rows.value.length], [null, 2])
  assert.equal(asked.filter(entry => entry === 'GET /members').length, 1)
})

test('leaving the organization lets go of everything read in it', async () => {
  const [, leave] = open(() => useRead(() => about('courses').one('/courses/a')))
  await settle()
  leave()
  open(() => {
    const organization = useOrganization()
    organization.close()
    organization.current = { organization: { id: 'org' } }
  })
  open(() => useRead(() => about('courses').one('/courses/a')))
  await settle()
  assert.equal(asked.length, 2)
})
