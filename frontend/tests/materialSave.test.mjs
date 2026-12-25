import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import vue from '@vitejs/plugin-vue'
import { JSDOM } from 'jsdom'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { materialSectionLimits, newId } from '@testready/shared'

/**
 * How the page of a material saves its draft (`src/features/teach/materials/api.ts`): its sections go in batches and only
 * when they changed, a save that comes too late carries the whole material as it is now, one whose answer was lost is not
 * taken for someone else's, and practice sets the person cannot see stay linked.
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
const pinia = createPinia()
setActivePinia(pinia)
const { useOrganization } = await server.ssrLoadModule('/src/app/access/organization.ts')
const { editOf, materialsApi } = await server.ssrLoadModule('/src/features/teach/materials/api.ts')
const { useSession } = await server.ssrLoadModule('/src/app/access/session.ts')
const organization = createSSRApp({}).use(pinia).runWithContext(() => useOrganization())
organization.current = { organization: { id: 'o1' } }
after(() => {
  organization.$dispose()
  useSession().$dispose()
  return server.close()
})

/** The requests made, and what the Worker answers to each by its method and path. */
let sent, answers
beforeEach(() => { [sent, answers] = [[], {}] })
globalThis.fetch = async (url, { method, body }) => {
  const path = url.replace('/api/v1/orgs/o1/materials/m1', '')
  sent.push({ call: `${method} ${path}`, body: body && JSON.parse(body) })
  const { status = 200, ...answer } = answers[`${method} ${path}`]
  return new Response(JSON.stringify(answer), { status, headers: { 'Content-Type': 'application/json' } })
}
const calls = () => sent.map(({ call }) => call)
const section = text => ({ id: newId(), locator: 'Page 1', text, format: 'plain' })
const summary = { id: 'm1', collectionId: 'c1', title: 'Light', revision: 4, publishedRevision: null, state: 'draft', changed: null, can: ['content.write'] }
const record = { ...summary, revision: 3, edition: '', sourceUrl: '', file: null, practiceSetIds: ['seen', 'unseen'], practiceSets: [{ id: 'seen', title: 'Seen' }], sections: [section('A prism bends light.')] }
const save = (edit, written = () => {}) => materialsApi.save(record, { ...editOf(record), ...edit }, new AbortController().signal, written)
/** The material as someone else's save left it, `more` of it. */
const reads = more => {
  const now = { ...record, revision: 4, ...more }
  answers['GET '] = { material: now }
  answers['GET /revisions/4?from=0'] = { material: now, sections: now.sections, next: null }
}

test('the details alone are saved while the sections are as they were, and unseen sets stay', async () => {
  answers['PUT '] = { material: summary }
  const saved = await save({ title: ' Light ', practiceSets: [] })
  assert.deepEqual(calls(), ['PUT '])
  assert.equal(sent[0].body.keepSections, true)
  assert.deepEqual(sent[0].body.practiceSetIds, ['unseen'])
  assert.deepEqual([saved.title, saved.revision, saved.sections], ['Light', 4, record.sections])
})

test('changed sections follow in batches, a long one in parts', async () => {
  answers['PUT '] = { revision: 4, save: 's' }
  answers['PUT /sections'] = { material: summary }
  const heard = []
  const saved = await save({ sections: [...record.sections, section('word '.repeat(materialSectionLimits.batchChars / 4))] }, (done, of) => heard.push([done, of]))
  assert.equal(saved.sections.length, 3)
  const batches = sent.slice(1).map(({ body }) => body)
  assert.deepEqual(batches.flatMap(({ sections }) => sections), saved.sections)
  assert.deepEqual(batches.map(({ last }) => last), [...batches.slice(1).map(() => false), true])
  assert.deepEqual(heard.at(-1), [3, 3])
})

test('a save that comes too late carries the whole material as it is now', async () => {
  answers['PUT '] = { status: 409, error: 'management_conflict', current: summary }
  reads({ title: 'Theirs' })
  await assert.rejects(save({ title: 'Mine' }), error => error.code === 'management_conflict' && error.details.current.title === 'Theirs' && error.details.current.sections.length === 1)
})

test('a save whose answer was lost is found saved when it is tried again', async () => {
  answers['PUT '] = { status: 409, error: 'management_conflict', current: summary }
  reads({ title: 'Mine' })
  assert.equal((await save({ title: 'Mine' })).revision, 4)
})
