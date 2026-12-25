import { http } from 'msw'
import { env } from 'cloudflare:workers'
import { hostedAiProviders, learnerQuotaDefaults, materialFileLimits, newId, speechClipFormat, storedFileLimits, type LearnerQuotas, type MaterialSection } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { Materials } from '../src/catalog/materials/materials'
import { removeUnusedFiles } from '../src/learning/storage/stored-file-uses'
import { call, expectStatus, json, streamStatus } from './helpers/api'
import { count, sql } from './helpers/fixtures'
import { addOwnMaterial, afterWindow, audioFile, docxFile, largePdf, longSections, partRequests, pdfFile, readAll, uploadInParts, uploadOriginal } from './helpers/materials'
import { organization, type TestMember } from './helpers/organizations'
import { transcriptionProbe } from '../src/ai/media/transcription-probe'
import { fishAudioKey } from './helpers/fish-audio'
import { network } from './helpers/network'
import { storeCredential, usedTokens } from './helpers/organization-ai'

const section = (text: string): MaterialSection => ({ id: newId(), locator: 'Note', text, format: 'plain' })

/** An open collection with a published learning, and learners who keep work of their own in it. */
async function place() {
  const org = await organization()
  const collection = await org.collection()
  await org.open(collection)
  const learning = await org.learning(collection)
  const [alice, bob] = [await org.member('alice', 'learner'), await org.member('bob', 'learner')]
  const file = (key: string, at = learning) => org.path(`/learnings/${at}/material-files/${key}`)
  const read = (who: TestMember, id: string, revision = 0) => org.call(who, `/materials/${id}/revisions/${revision}`)
  const quota = (who: TestMember, quotas: Partial<LearnerQuotas>) =>
    expectStatus(org.call(org.owner, `/quotas/members/${who.id}`, 'PUT', { quotas: { ...learnerQuotaDefaults, ...quotas }, expected: null }), 204)
  return { org, collection, learning, alice, bob, file, read, quota }
}

describe('own materials', () => {
  it('count what was transcribed of a recording, also when the round breaks off', async () => {
    const { org, learning, alice, file } = await place()
    await sql("INSERT INTO ai_media_settings (organization_id, capability, provider, credential_id, model) VALUES (?, 'transcription', 'fish-audio', ?, 'transcribe-1')", org.id, await storeCredential(org, fishAudioKey, hostedAiProviders['fish-audio'].baseURL))
    const key = newId()
    await json(await uploadOriginal(file(key), alice.cookie, audioFile), 201)
    const transcribe = (clips: number) => {
      const form = new FormData()
      for (let clip = 0; clip < clips; clip++) {
        form.append('clip', new File([transcriptionProbe()], 'clip.ogg', { type: speechClipFormat.type }))
        form.append('start', String(clip * 1000))
      }
      return call(org.path(`/learnings/${learning}/material-files/${key}/transcript`), { method: 'POST', cookie: alice.cookie, form })
    }
    expect((await json(await transcribe(1))).sections).toHaveLength(1)
    const one = (await usedTokens(org, alice.id))!
    // The first is written down, and the provider refuses the other.
    let asked = 0
    network.use(http.post(`${hostedAiProviders['fish-audio'].baseURL}/asr`, () => asked++ ? new Response(null, { status: 503 }) : undefined))
    expect(await json(await transcribe(2), 502)).toEqual({ error: 'ai_completion_failed' })
    expect(await usedTokens(org, alice.id)).toBe(2 * one)
  })

  it('are private to their member, with an original the browser never keeps', async () => {
    const { org, learning, alice, bob, file, read } = await place()
    const key = newId()
    const { file: original } = await json(await uploadOriginal(file(key), alice.cookie, docxFile), 201)
    expect(original).toEqual({ id: key, name: 'Workbook.docx', type: docxFile.type, bytes: docxFile.bytes.byteLength })
    // Another learner of the learning cannot take the key, nor name it in a material of their own.
    expect((await uploadOriginal(file(key), bob.cookie, docxFile)).status).toBe(404)
    expect((await org.call(bob, `/learnings/${learning}/materials/${newId()}`, 'PUT', { title: 'Taken', file: key })).status).toBe(404)

    const id = newId()
    const sections = [section('My workbook.'), section('Second part.')]
    expect((await json(await addOwnMaterial(org, alice, learning, id, { title: 'Workbook', sections, file: key }))).material).toEqual({ id, title: 'Workbook', file: original })
    expect(await json(await read(alice, id))).toEqual({
      material: { title: 'Workbook', id, revision: 0, own: true, edition: '', sourceUrl: '', practiceSetIds: [], file: original }, sections, next: null })
    // Once added it never changes, and it has the one revision.
    expect(await json(await org.call(alice, `/learnings/${learning}/materials/${id}`, 'PUT', { title: 'Changed', file: null }), 409)).toEqual({ error: 'material_save_changed' })
    expect((await read(alice, id, 1)).status).toBe(404)
    const served = await call(org.path(`/materials/${id}/revisions/0/file`), { cookie: alice.cookie })
    expect([served.headers.get('Cache-Control'), served.headers.get('Content-Disposition')]).toEqual(['private, no-store', `attachment; filename*=UTF-8''Workbook.docx`])
    await served.arrayBuffer()
    // Not another learner, nor the organization's owner, reads, replaces or removes it.
    for (const who of [bob, org.owner]) {
      expect((await read(who, id)).status).toBe(404)
      expect(await streamStatus(org.call(who, `/materials/${id}/revisions/0/file`))).toBe(404)
      expect((await org.call(who, `/learnings/${learning}/materials/${id}`, 'PUT', { title: 'Theirs', file: null })).status).toBe(404)
      expect((await org.call(who, `/learnings/${learning}/materials/${id}`, 'DELETE')).status).toBe(404)
    }

    await expectStatus(org.call(alice, `/learnings/${learning}/materials/${id}`, 'DELETE'), 204)
    expect((await read(alice, id)).status).toBe(404)
    for (const table of ['sections', 'passages']) expect(await count(`SELECT COUNT(*) AS count FROM material_${table} WHERE material_id = ?`, id)).toBe(0)
    await afterWindow(() => removeUnusedFiles(env))
    expect(await env.FILES.head(`${org.id}/${key}`)).toBeNull()
  })

  it('need a learning that is open to the member, who removes them even once it closes', async () => {
    const { org, collection, learning, alice, read, file } = await place()
    const add = (who: TestMember, at: string, id = newId()) => addOwnMaterial(org, who, at, id, { title: 'Notes', sections: [section('Text.')], file: null })
    const visitor = await org.member('visitor')
    // Reading a learning is not enough to keep work in it.
    await org.letIn(visitor.id, learning)
    expect((await add(visitor, learning)).status).toBe(404)
    expect((await uploadOriginal(file(newId()), visitor.cookie, pdfFile())).status).toBe(404)
    // A learning they made themself takes their work; one someone else made does not.
    await expectStatus(add(alice, await org.learning(collection, alice.id)), 200)
    expect((await add(alice, await org.learning(collection, visitor.id))).status).toBe(404)
    expect((await add(alice, newId())).status).toBe(404)
    const id = newId()
    await expectStatus(add(alice, learning, id), 200)
    await org.open(collection, false)
    expect((await read(alice, id)).status).toBe(404)
    expect((await add(alice, learning)).status).toBe(404)
    await expectStatus(org.call(alice, `/learnings/${learning}/materials/${id}`, 'DELETE'), 204)
  })

  it('are added by the member\'s agent too, once they let it write in their space', async () => {
    const { org, learning, alice } = await place()
    const agent = new Materials({ db: env.DB, organization: org.id, session: await org.agent(alice) })
    expect(await agent.beginOwn(learning, newId(), 'Notes', null)).toBeNull()
    const id = (await env.DB.prepare('SELECT id FROM agent_connections WHERE member_id = ?').bind(alice.id).first<string>('id'))!
    await org.give(id, 'personal', alice.id)
    expect(await agent.beginOwn(learning, newId(), 'Notes', null)).toMatchObject({ revision: 0 })
  })

  it('stay out of the learning until their last batch adds them', async () => {
    const { org, learning, alice, read } = await place()
    const id = newId()
    const { save, revision } = await json(await org.call(alice, `/learnings/${learning}/materials/${id}`, 'PUT', { title: 'Half added', file: null }))
    expect(revision).toBe(0)
    const batch = (from: number, last: boolean) => org.call(alice, `/learnings/${learning}/materials/${id}/sections`, 'PUT', { save, from, sections: longSections(1, 200), last })
    expect(await json(await batch(0, false))).toEqual({ written: 1 })
    expect((await read(alice, id)).status).toBe(404)
    expect((await json(await batch(1, true))).material).toEqual({ id, title: 'Half added', file: null })
    expect((await readAll(org, alice, id, 0)).sections).toHaveLength(2)
  })

  it('count toward the member\'s quotas: their originals as files, their text as text', async () => {
    const { org, learning, alice, bob, file, quota } = await place()
    await quota(alice, { fileBytes: 1_000_000, textBytes: 20 })
    // An original uploaded and not yet named by a material counts while it is within its claim window.
    const [filler, kept] = [newId(), 1_000_000 - 10]
    await sql(`INSERT INTO stored_files (organization_id, key, kind, bytes, created_at) VALUES (?, ?, 'material_file', ?, ?)`, org.id, filler, kept, Date.now())
    await sql(`INSERT INTO material_files (organization_id, id, owner_id, learning_id, name, type) VALUES (?, ?, ?, ?, 'Filler.txt', 'text/plain')`, org.id, filler, alice.id, learning)
    const [key, full] = [newId(), { error: 'file_storage_limit', limit: 1_000_000, used: kept }]
    expect(await json(await uploadOriginal(file(key), alice.cookie, docxFile), 409)).toEqual(full)
    expect(await json(await partRequests(file(key), alice.cookie).begin(largePdf(materialFileLimits.partBytes + 1)), 409)).toEqual(full)
    expect(await env.FILES.head(`${org.id}/${key}`)).toBeNull()
    await expectStatus(uploadOriginal(file(newId()), bob.cookie, docxFile), 201)

    // Text counts by its size in UTF-8: a batch that fits is written, one past the quota writes nothing.
    const id = newId()
    const { save } = await json(await org.call(alice, `/learnings/${learning}/materials/${id}`, 'PUT', { title: 'Notes', file: null }))
    const batch = (from: number, text: string, last: boolean) => org.call(alice, `/learnings/${learning}/materials/${id}/sections`, 'PUT', { save, from, sections: [section(text)], last })
    expect(await json(await batch(0, '界'.repeat(6), false))).toEqual({ written: 1 })
    expect(await json(await batch(1, 'xxx', true), 409)).toEqual({ error: 'text_storage_limit', limit: 20, used: 18 })
    expect((await json(await batch(1, 'xx', true))).material).toEqual({ id, title: 'Notes', file: null })

    // Once its claim window has passed, an original no material names stops counting.
    await sql('UPDATE stored_files SET created_at = ? WHERE key = ?', Date.now() - storedFileLimits.claimMs - 1, filler)
    await expectStatus(uploadOriginal(file(key), alice.cookie, docxFile), 201)
  })

  it('may have an original sent in parts, by their member alone', async () => {
    const { org, learning, alice, bob, file } = await place()
    const large = largePdf(materialFileLimits.partBytes + 1)
    const key = newId()
    await expectStatus(partRequests(file(key), alice.cookie).begin(large), 201)
    const theirs = partRequests(file(key), bob.cookie)
    expect((await theirs.begin(large)).status).toBe(404)
    expect(await streamStatus(theirs.part(large, 1))).toBe(404)
    expect((await theirs.abort()).status).toBe(404)
    const { file: stored } = await uploadInParts(file(key), alice.cookie, large)
    expect((await json(await addOwnMaterial(org, alice, learning, newId(), { title: 'Large notes', sections: [section('Text.')], file: stored.id }))).material.file).toEqual(stored)
  })
})
