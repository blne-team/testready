import { env } from 'cloudflare:workers'
import { newId, storedFileLimits } from '@testready/shared'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { removeUnusedFiles } from '../src/learning/storage/stored-file-uses'
import { StoredFiles, sweepStoredFiles, type StoredFileKind } from '../src/platform/storage/stored-objects'
import { lectureFixture } from './helpers/authoring'
import { rowsRead, sql } from './helpers/fixtures'
import { afterWindow } from './helpers/materials'
import { organization } from './helpers/organizations'

let [org, files]: [string, StoredFiles] = ['', new StoredFiles(env, '')]
beforeAll(async () => {
  org = (await organization()).id
  files = new StoredFiles(env, org)
})
afterEach(() => { vi.useRealTimers() })

/** Every kind's use, for these tests alone: claims are used while `used` holds. */
const uses = (used: string): Record<StoredFileKind, string> =>
  ({ question_image: used, material_file: used, lecture_media: used, narration_clip: used, conversation_picture: used })
const bytes = (text: string) => new TextEncoder().encode(text)
const claimOf = (key: string) => env.DB.prepare('SELECT kind, bytes, created_at AS uploaded FROM stored_files WHERE organization_id = ? AND key = ?').bind(org, key).first()

describe('stored files', () => {
  it('are each organization\'s own, under the same key too', async () => {
    const other = new StoredFiles(env, (await organization()).id)
    const key = newId()
    const mine = await files.store(key, bytes('mine'), 'image/png')
    expect(await other.stored(key)).toBeNull()
    await other.store(key, bytes('theirs'), 'image/png')
    await env.DB.batch([files.claim('question_image', [{ key, ...mine }])])
    expect(await (await env.FILES.get(`${org}/${key}`))!.text()).toBe('mine')
    // The sweep tells them apart: only the one nobody claimed goes.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await sweepStoredFiles(env, uses('1'))
    expect(await files.stored(key)).toEqual(mine)
    expect(await other.stored(key)).toBeNull()
  })

  it('fix the bytes the Worker makes under a key: a second store keeps the bytes the key holds', async () => {
    const key = newId()
    const stored = await files.store(key, bytes('first'), 'image/png')
    expect(stored).toEqual({ uploaded: expect.any(Number), bytes: 5, metadata: {} })
    expect(await files.store(key, bytes('first'), 'image/png')).toEqual(stored)
    expect(await files.store(key, bytes('other!'), 'image/png')).toEqual(stored)
    const object = await env.FILES.get(`${org}/${key}`)
    expect([await object!.text(), object!.httpMetadata?.contentType]).toEqual(['first', 'image/png'])
  })

  it('claim bytes once, with their kind, size and upload time, and only within their claim window', async () => {
    const [key, late] = [newId(), newId()]
    const stored = await files.store(key, bytes('claimed'), 'image/png')
    await env.DB.batch([files.claim('lecture_media', [{ key, ...stored }])])
    // A retry keeps the claim as it was.
    await env.DB.batch([files.claim('question_image', [{ key, uploaded: stored.uploaded + 1, bytes: 1 }])])
    expect(await claimOf(key)).toEqual({ kind: 'lecture_media', uploaded: stored.uploaded, bytes: stored.bytes })

    await files.store(late, bytes('late'), 'image/png')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await env.DB.batch([files.claim('lecture_media', [{ key: late, uploaded: Date.now() - storedFileLimits.claimMs - 1, bytes: 4 }])])
    expect(await claimOf(late)).toBeNull()
  })

  it('replace expired bytes, stored and never claimed within their claim window, and keep claimed ones', async () => {
    const [expired, retried, claimed] = [newId(), newId(), newId()]
    await files.store(expired, bytes('crashed'), 'image/png')
    await files.store(retried, bytes('same'), 'image/png')
    const stored = await files.store(claimed, bytes('claimed'), 'image/png')
    await env.DB.batch([files.claim('narration_clip', [{ key: claimed, ...stored }])])
    expect(await files.stored(expired)).toEqual({ uploaded: expect.any(Number), bytes: 7, metadata: {} })

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    // Expired bytes no longer count as stored, and the key takes new bytes, or the same bytes again, in a new claim window.
    expect(await files.stored(expired)).toBeNull()
    const replaced = await files.store(expired, bytes('new take'), 'audio/mpeg')
    expect(await (await env.FILES.get(`${org}/${expired}`))!.text()).toBe('new take')
    await env.DB.batch([files.claim('narration_clip', [{ key: expired, ...replaced }])])
    expect(await claimOf(expired)).toEqual({ kind: 'narration_clip', uploaded: replaced.uploaded, bytes: replaced.bytes })
    const again = await files.store(retried, bytes('same'), 'image/png')
    await env.DB.batch([files.claim('lecture_media', [{ key: retried, ...again }])])
    expect(await claimOf(retried)).toEqual({ kind: 'lecture_media', uploaded: again.uploaded, bytes: again.bytes })

    // Claimed bytes never expire or change: another store keeps them with their upload time.
    expect(await files.stored(claimed)).toEqual(stored)
    expect(await files.store(claimed, bytes('other'), 'image/png')).toEqual(stored)
    expect(await (await env.FILES.get(`${org}/${claimed}`))!.text()).toBe('claimed')
  })

  it('sweep the objects no claim names once their claim window has passed, and not before', async () => {
    const [claimed, unclaimed] = [newId(), newId()]
    const stored = await files.store(claimed, bytes('claimed'), 'image/png')
    await env.DB.batch([files.claim('question_image', [{ key: claimed, ...stored }])])
    await files.store(unclaimed, bytes('unclaimed'), 'image/png')

    await sweepStoredFiles(env, uses('1'))
    expect(await env.FILES.head(`${org}/${claimed}`)).not.toBeNull()
    expect(await env.FILES.head(`${org}/${unclaimed}`)).not.toBeNull()

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await sweepStoredFiles(env, uses('1'))
    expect(await env.FILES.head(`${org}/${claimed}`)).not.toBeNull()
    expect(await env.FILES.head(`${org}/${unclaimed}`)).toBeNull()
  })

  it('list a bounded part of the objects each run, going on from the key the last run stopped at', async () => {
    const unclaimed = Array.from({ length: storedFileLimits.sweptListings + 2 }, () => newId())
    for (const key of unclaimed) await files.store(key, bytes('unclaimed'), 'image/png')
    const position = () => env.DB.prepare('SELECT after FROM stored_file_sweep').first<string | null>('after')
    // A listing of one object a page stands in for R2's pages of a thousand.
    const list = env.FILES.list.bind(env.FILES)
    const listed = vi.spyOn(env.FILES, 'list').mockImplementation(options => list({ ...options, limit: 1 }))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    const keys = (await list()).objects.map(object => object.key)
    await sweepStoredFiles(env, uses('1'))
    expect(listed).toHaveBeenCalledTimes(storedFileLimits.sweptListings)
    // The run judged the first keys in key order, and only those: the unclaimed among them are gone, the rest wait.
    const judged = keys.slice(0, storedFileLimits.sweptListings)
    expect(await position()).toBe(judged.at(-1))
    for (const key of unclaimed) expect(await env.FILES.head(`${org}/${key}`) === null).toBe(judged.includes(`${org}/${key}`))
    const objects = keys.length
    // Later runs go on from there until a listing ends, and the run after starts again from the first key.
    for (let runs = 0; await position() !== null && runs < objects; runs++) await sweepStoredFiles(env, uses('1'))
    expect(await position()).toBeNull()
    for (const key of unclaimed) expect(await env.FILES.head(`${org}/${key}`)).toBeNull()
    listed.mockRestore()
  })

  it('drop the claims nothing uses once their claim window has passed, then their objects', async () => {
    const key = newId()
    const stored = await files.store(key, bytes('unused'), 'image/png')
    await env.DB.batch([files.claim('material_file', [{ key, ...stored }])])

    await sweepStoredFiles(env, uses('0'))
    expect(await claimOf(key)).not.toBeNull()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await sweepStoredFiles(env, uses('0'))
    expect(await claimOf(key)).toBeNull()
    expect(await env.FILES.head(`${org}/${key}`)).toBeNull()
  })

  it('are swept for a few rows each, however many there are', async () => {
    // Clips are the most of a site's files by far: one for each thing its lessons say. The Free plan has 5 million rows a day.
    const { org: { id: school }, lecture } = await lectureFixture()
    const clips = 400
    const names = JSON.stringify(Array.from({ length: clips }, (_, index) => ({ clip: index.toString(16).padStart(64, '0'), said: index < clips - 1 ? 'one' : 'something else' })))
    await sql(`UPDATE lecture_pages SET page = json_set(page, '$.steps', json_array(json_object('id', 's1', 'say', 'This is one.', 'ops', json_array()))) WHERE lecture_id = ? AND copy = 'draft'`, lecture)
    await sql(`INSERT INTO stored_files (organization_id, key, kind, bytes, created_at) SELECT ?, value ->> 'clip', 'narration_clip', 1, 0 FROM json_each(?)`, school, names)
    await sql(`INSERT INTO lecture_narration (organization_id, lecture_id, clip, said) SELECT ?, ?, value ->> 'clip', value ->> 'said' FROM json_each(?)`, school, lecture, names)
    const sweep = () => afterWindow(() => rowsRead(db => removeUnusedFiles({ ...env, DB: db })))
    const read = await sweep()
    const left = await env.DB.prepare('SELECT COUNT(*) AS count FROM lecture_narration WHERE organization_id = ?').bind(school).first('count')
    expect(left).toBe(clips - 1)
    expect(read).toBeLessThan(clips * 25)
    // What its lectures say is not read again while nobody changes it.
    expect(await sweep()).toBeLessThan(clips * 6)
  })
})
