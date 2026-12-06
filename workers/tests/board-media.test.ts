import { env } from 'cloudflare:workers'
import { boardImageLimits, lectureImageLimits, newId } from '@testready/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeUnusedBoardImages } from '../src/learning/board-images'
import { seedModelProfile } from './helpers/ai'
import { api, call, expectStatus, json, upload } from './helpers/api'
import { toolCall, toolResults } from './helpers/completion'
import { signedIn, sql } from './helpers/fixtures'
import { author, drawnBox, learningFixture, sendTurn } from './helpers/learning'
import { modelProvider } from './helpers/model-provider'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))
const imageItem = { kind: 'image', x: 0, y: 0, width: 200, height: 150, color: 'ink', text: 'Transformer core' }

beforeEach(() => seedModelProfile())
afterEach(() => { vi.useRealTimers() })

async function lectureBoard() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  const images = `${fixture.lecturePath}/canvas/images`
  const put = (cookie: string, id: string, bytes: Uint8Array = png) => upload(`${images}/${id}`, cookie, 'image/png', bytes, 'PUT')
  const saveBoard = (items: object[], revision: number | null = null) =>
    call(`${fixture.lecturePath}/canvas`, { cookie: fixture.reader.cookie, method: 'PUT', body: { revision, items } })
  return { ...fixture, images, put, saveBoard }
}

describe('board images', () => {
  it('keeps uploaded images with the learner’s own board, within its limit', async () => {
    const { reader, peer, images, put } = await lectureBoard()
    const id = newId()
    await expectStatus(put(reader.cookie, id), 204)
    const served = await call(`${images}/${id}`, { cookie: reader.cookie })
    expect(served.headers.get('Content-Type')).toBe('image/png')
    expect(served.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png)
    // Board images are served like every stored object, with byte ranges and HEAD.
    const part = await call(`${images}/${id}`, { cookie: reader.cookie, headers: { Range: 'bytes=0-3' } })
    expect([part.status, part.headers.get('Content-Range')]).toEqual([206, `bytes 0-3/${png.byteLength}`])
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(png.subarray(0, 4))
    const head = await call(`${images}/${id}`, { cookie: reader.cookie, method: 'HEAD' })
    expect([head.status, head.headers.get('Content-Length')]).toEqual([200, String(png.byteLength)])

    // Another learner can neither read the image nor reuse its id to replace it.
    expect((await call(`${images}/${id}`, { cookie: peer.cookie })).status).toBe(404)
    expect((await put(peer.cookie, id, new Uint8Array([...png].reverse()))).status).toBe(400)
    expect((await put(peer.cookie, id)).status).toBe(404)
    expect((await put(reader.cookie, newId(), new TextEncoder().encode('not an image at all'))).status).toBe(400)

    for (let count = 1; count < boardImageLimits.perBoard; count++) await expectStatus(put(reader.cookie, newId()), 204)
    expect(await json(await put(reader.cookie, newId()), 409)).toEqual({ error: 'image_limit' })
    await expectStatus(put(reader.cookie, id), 204)

    // Once their claim window has passed, images that were never placed on the board stop counting.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + boardImageLimits.claimMs + 1)
    await expectStatus(put(reader.cookie, newId()), 204)
  })

  it('requires media on image and clip items, and a start on clips', async () => {
    const { saveBoard } = await lectureBoard()
    expect((await saveBoard([{ ...imageItem, id: newId() }])).status).toBe(400)
    expect((await saveBoard([{ ...imageItem, id: newId(), kind: 'clip', media: newId() }])).status).toBe(400)
    expect((await saveBoard([{ ...drawnBox, id: newId(), media: newId() }])).status).toBe(400)
    await expectStatus(saveBoard([{ ...imageItem, id: newId(), media: newId() }, { ...imageItem, id: newId(), kind: 'clip', media: newId(), startMs: 0 }]), 200)
  })

  it('lets the tutor place a generated image and a clip of the lecture recording', async () => {
    const { lectureId, lecturePath, sessions, readers, images } = await lectureBoard()
    const artist = await signedIn('board-artist', { permissions: ['learning.view', 'learning.explain', 'images.generate'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, artist.id)
    const recording = { id: newId(), contentType: 'video/mp4', durationMs: 40_000,
      cues: [{ startMs: 0, endMs: 3000, text: 'The primary winding is on the left.', chapter: 'Windings' }] }
    await sql("UPDATE learning_lectures SET publication = json_set(publication, '$.media', json(?)) WHERE id = ?", JSON.stringify(recording), lectureId)

    let context = ''
    modelProvider.script(request => {
      context = JSON.stringify(request.messages)
      const results = toolResults(request.messages)
      if (!results.has('picture')) return { tool_calls: [toolCall('picture', 'generate_image', { prompt: 'A transformer core' })] }
      if (!results.has('stray')) {
        return { tool_calls: [toolCall('stray', 'add_items', { items: [{ ...imageItem, media: newId() }] })] }
      }
      const clip = { ...imageItem, kind: 'clip', x: 240, media: recording.id, startMs: 21_000 }
      if (!results.has('late')) return { tool_calls: [toolCall('late', 'add_items', { items: [{ ...clip, startMs: 41_000 }] })] }
      if (!results.has('place')) {
        return { tool_calls: [toolCall('place', 'add_items', { items: [{ ...imageItem, media: results.get('picture').image }, clip] })] }
      }
      return { content: 'Here is the core, and the part of the recording that explains it.' }
    })
    const { turn } = await json(await sendTurn(`${sessions}/${newId()}`, artist.cookie, 'Show me the core.',
      { session: { lectureId }, items: [] }))

    // The context block is JSON inside a message's text, so it appears escaped in the serialized request.
    const offered = JSON.stringify({ id: recording.id, durationMs: recording.durationMs, chapters: [{ title: 'Windings', startMs: 0 }] })
    expect(context).toContain(JSON.stringify(offered).slice(1, -1))
    const results = toolResults(modelProvider.lastChat().body.messages)
    expect(results.get('stray').error).toMatch(/generate_image/)
    expect(results.get('late').error).toMatch(/within its length/)
    const [image, clip] = turn.reply.canvas.shapes
    expect([image.kind, clip]).toEqual(['image', expect.objectContaining({ kind: 'clip', media: recording.id, startMs: 21_000 })])
    expect((await call(`${images}/${image.media}`, { cookie: artist.cookie })).headers.get('Content-Type')).toBe('image/png')

    await expectStatus(call(`${lecturePath}/canvas/tutor/${turn.reply.canvasOutputId}/drawing`, {
      cookie: artist.cookie, method: 'PUT', body: { revision: null },
    }), 200)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + boardImageLimits.claimMs + 1)
    await removeUnusedBoardImages(env)
    expect((await call(`${images}/${image.media}`, { cookie: artist.cookie })).status).toBe(200)

    // Like the drawing it belongs to, the image is no longer served once the lecture it was made for has changed.
    await sql('UPDATE learning_lectures SET revision = revision + 1, published_revision = revision + 1 WHERE id = ?', lectureId)
    expect((await call(`${images}/${image.media}`, { cookie: artist.cookie })).status).toBe(404)
  })

  it('removes images that no board or tutor drawing uses once their claim window has passed', async () => {
    const { reader, images, put, saveBoard } = await lectureBoard()
    const [placed, unused] = [newId(), newId()]
    await expectStatus(put(reader.cookie, placed), 204)
    await expectStatus(put(reader.cookie, unused), 204)
    await expectStatus(saveBoard([{ ...imageItem, id: newId(), media: placed }]), 200)

    await removeUnusedBoardImages(env)
    expect((await call(`${images}/${unused}`, { cookie: reader.cookie })).status).toBe(200)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + boardImageLimits.claimMs + 1)
    await removeUnusedBoardImages(env)
    expect((await call(`${images}/${placed}`, { cookie: reader.cookie })).status).toBe(200)
    expect((await call(`${images}/${unused}`, { cookie: reader.cookie })).status).toBe(404)
    expect(await env.BOARD_MEDIA.head(unused)).toBeNull()
  })

  it('serves an author\'s image on the lecture canvas to its authors, and to learners once it is published', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, lectureId, lecturePath, baseItem } = fixture
    const draftImages = `/lectures/${lectureId}/images`
    const learnerImage = (id: string, cookie = reader.cookie) => call(`${lecturePath}/canvas/images/${id}`, { cookie })
    const [placed, unused] = [newId(), newId()]
    expect((await upload(`${api}/learning/authoring${draftImages}/${placed}`, reader.cookie, 'image/png', png, 'PUT')).status).toBe(403)
    for (const id of [placed, unused]) await expectStatus(upload(`${api}/learning/authoring${draftImages}/${id}`, staff.cookie, 'image/png', png, 'PUT'), 204)
    expect((await author(staff.cookie, `${draftImages}/${placed}`)).headers.get('Content-Type')).toBe('image/png')
    expect((await learnerImage(placed)).status).toBe(404)

    const picture = { ...imageItem, id: newId(), media: placed }
    expect(await json(await fixture.author(`/lectures/${lectureId}/canvas`, 'PUT', { revision: 2, items: [baseItem, picture] }))).toEqual({ canvas: { revision: 3, items: [baseItem, picture] } })
    expect((await learnerImage(placed)).status).toBe(404)
    await expectStatus(fixture.author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 3 }), 200)
    expect((await json(await call(`${lecturePath}/canvas`, { cookie: reader.cookie }))).canvas.base).toEqual([baseItem, picture])
    expect(new Uint8Array(await (await learnerImage(placed)).arrayBuffer())).toEqual(png)
    expect((await learnerImage(placed, (await signedIn('no-learning')).cookie)).status).toBe(403)
    expect((await learnerImage(unused)).status).toBe(404)

    // Cleanup keeps the image the lecture canvas shows and removes the one no canvas uses.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + lectureImageLimits.claimMs + 1)
    await removeUnusedBoardImages(env)
    expect((await learnerImage(placed)).status).toBe(200)
    expect((await author(staff.cookie, `${draftImages}/${unused}`)).status).toBe(404)
  })
})
