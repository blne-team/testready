import { env } from 'cloudflare:workers'
import { learnerLesson, newId, storedFileLimits } from '@testready/shared'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { removeUnusedFiles } from '../src/learning/stored-file-uses'
import { seedModelProfile } from './helpers/ai'
import { api, call, expectStatus, json, manage, streamStatus, upload } from './helpers/api'
import { toolCall, toolResults } from './helpers/completion'
import { count, grant, ownQuotas, signedIn } from './helpers/fixtures'
import { author, learningFixture, prepareNarration } from './helpers/learning'
import { lessonImage, sampleLesson, lessonSave } from './helpers/lessons'
import { modelProvider } from './helpers/model-provider'
import { askTutor, tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))
const imageItem = { kind: 'image', box: { x: 0, y: 0, width: 200, height: 150 }, alt: 'Transformer core' }

beforeAll(() => seedModelProfile())
afterEach(() => { vi.useRealTimers() })

/** The published fixture with one board of the reader's own, which they may keep boards in. */
async function learnerBoard() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  await grant(fixture.reader.id, 'learning.boards')
  await grant(fixture.peer.id, 'learning.boards')
  const boardId = newId()
  const boardPath = `${fixture.learningPath}/boards/${boardId}`
  await expectStatus(call(boardPath, { cookie: fixture.reader.cookie, method: 'PUT', body: { title: 'Windings' } }), 200)
  const images = `${boardPath}/images`
  const put = (cookie: string, id: string, bytes: Uint8Array = png) => upload(`${images}/${id}`, cookie, 'image/png', bytes, 'PUT')
  let revision = 0
  const saveBoard = async (put: object[]) => {
    const response = await call(`${boardPath}/items`, { cookie: fixture.reader.cookie, method: 'PUT', body: { revision, put, remove: [] } })
    if (response.ok) revision += 1
    return response
  }
  return { ...fixture, boardId, boardPath, images, put, saveBoard }
}

describe('board images', () => {
  it('keeps uploaded images with the learner’s own board, within their storage quota', async () => {
    const { reader, peer, images, put } = await learnerBoard()
    const quota = png.byteLength * 4
    await ownQuotas(reader.id, { fileBytes: quota })
    const id = newId()
    await expectStatus(put(reader.cookie, id), 204)
    const served = await call(`${images}/${id}`, { cookie: reader.cookie })
    expect(served.headers.get('Content-Type')).toBe('image/png')
    // A board image is the learner's private data: their browser keeps nothing of it.
    expect(served.headers.get('Cache-Control')).toBe('private, no-store')
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png)
    // Board images are served like every stored object, with byte ranges and HEAD.
    const part = await call(`${images}/${id}`, { cookie: reader.cookie, headers: { Range: 'bytes=0-3' } })
    expect([part.status, part.headers.get('Content-Range')]).toEqual([206, `bytes 0-3/${png.byteLength}`])
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(png.subarray(0, 4))
    const head = await call(`${images}/${id}`, { cookie: reader.cookie, method: 'HEAD' })
    expect([head.status, head.headers.get('Content-Length')]).toEqual([200, String(png.byteLength)])

    // Another learner can neither read the image nor reuse its id to replace it.
    expect(await streamStatus(call(`${images}/${id}`, { cookie: peer.cookie }))).toBe(404)
    expect(await streamStatus(put(peer.cookie, id))).toBe(404)
    expect(await streamStatus(put(reader.cookie, newId(), new TextEncoder().encode('not an image at all')))).toBe(400)

    // The first upload of an id fixes its bytes: the same bytes again are a retry, also at the limit; other bytes are refused.
    for (let count = 1; count < 4; count++) await expectStatus(put(reader.cookie, newId()), 204)
    expect(await json(await put(reader.cookie, newId()), 409)).toEqual({ error: 'file_storage_limit', limit: quota, used: quota })
    await expectStatus(put(reader.cookie, id), 204)
    const altered = Uint8Array.from(png).reverse()
    altered.set(png.subarray(0, 12))
    expect(await json(await put(reader.cookie, id, altered), 409)).toEqual({ error: 'stored_file_conflict' })
    expect(new Uint8Array(await (await env.FILES.get(id))!.arrayBuffer())).toEqual(png)

    // Once their claim window has passed, images that were never placed on the board stop counting.
    await env.DB.prepare('UPDATE stored_files SET created_at = created_at - ? WHERE key IN (SELECT id FROM board_images WHERE user_id = ?)').bind(storedFileLimits.claimMs + 1, reader.id).run()
    await expectStatus(put(reader.cookie, newId()), 204)
  })

  it('lets the tutor place an image it generated, and keeps it with the board once kept', async () => {
    const { reader, boardId, boardPath, learningId, images } = await learnerBoard()
    await grant(reader.id, 'images.generate')
    modelProvider.script(request => {
      const results = toolResults(request.messages)
      if (!results.has('picture')) return { tool_calls: [toolCall('picture', 'generate_image', { prompt: 'A transformer core' })] }
      if (!results.has('stray')) {
        return { tool_calls: [toolCall('stray', 'add_items', { items: [{ ...imageItem, media: newId() }] })] }
      }
      if (!results.has('place')) {
        return { tool_calls: [toolCall('place', 'add_items', { items: [{ ...imageItem, media: results.get('picture').image }] })] }
      }
      return { content: 'Here is the core.' }
    })
    const { turn } = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Show me the core.', place: { learningId, boardId } }))
    const results = toolResults(modelProvider.lastChat().body.messages)
    expect(results.get('stray').error).toMatch(/generate_image/)
    const [image] = turn.reply.proposal.shapes
    expect(image.kind).toBe('image')
    expect((await call(`${images}/${image.media}`, { cookie: reader.cookie })).headers.get('Content-Type')).toBe('image/png')

    await expectStatus(call(`${boardPath}/proposals/${turn.reply.proposalId}`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: 0 },
    }), 200)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await removeUnusedFiles(env)
    expect(await streamStatus(call(`${images}/${image.media}`, { cookie: reader.cookie }))).toBe(200)

    // Deleting the board deletes its images, and the sweep their bytes.
    vi.useRealTimers()
    await expectStatus(call(boardPath, { cookie: reader.cookie, method: 'DELETE' }), 204)
    expect(await count('SELECT COUNT(*) AS count FROM board_images WHERE id = ?', image.media)).toBe(0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await removeUnusedFiles(env)
    expect(await env.FILES.head(image.media)).toBeNull()
  })

  it('serves a tutor image only while the sources of the proposal that made it are readable, whichever item names it', async () => {
    const { staff, reader, boardId, boardPath, learningId, images, materialId } = await learnerBoard()
    await grant(reader.id, 'images.generate')
    modelProvider.script(request => {
      const results = toolResults(request.messages)
      if (!results.has('picture')) return { tool_calls: [toolCall('picture', 'generate_image', { prompt: 'A transformer core' })] }
      if (!results.has('place')) {
        return { tool_calls: [toolCall('place', 'add_items', { items: [{ ...imageItem, media: results.get('picture').image }] })] }
      }
      return { content: 'Here is the core from the reference [[source:1]].' }
    })
    const { turn } = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Show me the core.', place: { learningId, boardId } }))
    const [image] = turn.reply.proposal.shapes
    // Staging the proposal gave the image the proposal's evidence.
    const stored = await env.DB.prepare('SELECT origin, evidence FROM board_images WHERE id = ?').bind(image.media).first<{ origin: string; evidence: string }>()
    expect(stored!.origin).toBe('tutor')
    expect(JSON.parse(stored!.evidence)).toEqual(expect.arrayContaining([expect.objectContaining({ materialId })]))
    await expectStatus(call(`${boardPath}/proposals/${turn.reply.proposalId}`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: 0 },
    }), 200)
    const served = () => call(`${images}/${image.media}`, { cookie: reader.cookie })
    await expectStatus(served(), 200)

    // Once the source is withdrawn, the kept image is hidden, and an item of the learner's own naming it gains nothing.
    await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'withdraw' }), 200)
    expect((await json(await call(`${boardPath}/items`, { cookie: reader.cookie }))).content).toEqual({ revision: 1, items: [], nextCursor: null })
    const copy = { ...imageItem, id: newId(), media: image.media }
    await expectStatus(call(`${boardPath}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision: 1, put: [copy], remove: [] } }), 200)
    expect(await streamStatus(served())).toBe(404)
    // When the source is readable again, the image is served again.
    await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'publish' }), 200)
    await expectStatus(served(), 200)
  })

  it('removes images that no board or tutor drawing uses', async () => {
    const { reader, images, put, saveBoard } = await learnerBoard()
    const [placed, unused] = [newId(), newId()]
    await expectStatus(put(reader.cookie, placed), 204)
    await expectStatus(put(reader.cookie, unused), 204)
    await expectStatus(saveBoard([{ ...imageItem, id: newId(), media: placed }]), 200)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await removeUnusedFiles(env)
    expect(await streamStatus(call(`${images}/${placed}`, { cookie: reader.cookie }))).toBe(200)
    expect(await streamStatus(call(`${images}/${unused}`, { cookie: reader.cookie }))).toBe(404)
    expect(await env.FILES.head(unused)).toBeNull()
  })

  it('keeps images a learner places on their board on a lecture, each learner\'s own, within the board limits', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, peer, learningPath, lectureId } = fixture
    await fixture.admit(peer)
    // A lecture's board is a board: its images are board images, on the board routes.
    const boardId = newId()
    const boardPath = `${learningPath}/boards/${boardId}`
    await expectStatus(call(boardPath, { cookie: reader.cookie, method: 'PUT', body: { lectureId } }), 200)
    const images = `${boardPath}/images`
    const put = (cookie: string, id: string) => upload(`${images}/${id}`, cookie, 'image/png', png, 'PUT')
    const [placed, unused] = [newId(), newId()]
    for (const id of [placed, unused]) await expectStatus(put(reader.cookie, id), 204)
    expect(new Uint8Array(await (await call(`${images}/${placed}`, { cookie: reader.cookie })).arrayBuffer())).toEqual(png)
    // Another learner of the lecture can neither read the image nor claim its id.
    expect(await streamStatus(call(`${images}/${placed}`, { cookie: peer.cookie }))).toBe(404)
    expect(await streamStatus(put(peer.cookie, placed))).toBe(404)
    // Someone who cannot read the lecture cannot store images on its boards.
    expect(await streamStatus(put((await signedIn('lecture-image-outsider', { permissions: ['learning.view'] })).cookie, newId()))).toBe(404)
    await expectStatus(call(`${boardPath}/items`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: 0, put: [{ ...imageItem, id: newId(), media: placed }], remove: [] },
    }), 200)
    // Images on the lecture's board count toward the learner's storage quota as on any board.
    const quota = png.byteLength * 4
    await ownQuotas(reader.id, { fileBytes: quota })
    for (let count = 2; count < 4; count++) await expectStatus(put(reader.cookie, newId()), 204)
    expect(await json(await put(reader.cookie, newId()), 409)).toEqual({ error: 'file_storage_limit', limit: quota, used: quota })

    // Once the claim window has passed, the sweep keeps the image on the board and removes the others.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await removeUnusedFiles(env)
    expect(await streamStatus(call(`${images}/${placed}`, { cookie: reader.cookie }))).toBe(200)
    expect(await streamStatus(call(`${images}/${unused}`, { cookie: reader.cookie }))).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM board_images WHERE board_id = ?', boardId)).toBe(1)
  })

  it('serves an author\'s lesson image to its authors, and to learners once the lesson that shows it is published', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, lectureId, revision } = fixture
    const draftImages = `/lectures/${lectureId}/images`
    const image = (id: string, cookie = reader.cookie) => author(cookie, `${draftImages}/${id}`)
    const [placed, unused] = [newId(), newId()]
    expect(await streamStatus(upload(`${api}/learning/authoring${draftImages}/${placed}`, reader.cookie, 'image/png', png, 'PUT'))).toBe(403)
    for (const id of [placed, unused]) await expectStatus(upload(`${api}/learning/authoring${draftImages}/${id}`, staff.cookie, 'image/png', png, 'PUT'), 204)
    expect((await image(placed, staff.cookie)).headers.get('Content-Type')).toBe('image/png')
    expect(await streamStatus(image(placed))).toBe(404)

    const lesson = sampleLesson(lessonImage(placed))
    await expectStatus(fixture.author(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    expect(await streamStatus(image(placed))).toBe(404)
    await prepareNarration(fixture.author, lectureId)
    await expectStatus(fixture.author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: revision + 1 }), 200)
    expect((await json(await call(fixture.lecturePath, { cookie: reader.cookie }))).lesson.pages).toEqual(learnerLesson(lesson).pages)
    const shown = await image(placed)
    expect(new Uint8Array(await shown.arrayBuffer())).toEqual(png)
    // A lesson image is content for the lecture's audience, which the browser may keep.
    expect(shown.headers.get('Cache-Control')).toBe(`private, max-age=${storedFileLimits.cacheSeconds}, immutable`)
    expect(await streamStatus(image(placed, (await signedIn('no-learning')).cookie))).toBe(404)
    expect(await streamStatus(image(unused))).toBe(404)

    // Cleanup keeps the image the lesson shows and removes the one no lesson uses.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
    await removeUnusedFiles(env)
    expect(await streamStatus(image(placed))).toBe(200)
    expect(await streamStatus(image(unused, staff.cookie))).toBe(404)
    expect(await env.FILES.head(unused)).toBeNull()
    expect(await env.FILES.head(placed)).not.toBeNull()
  })
})
