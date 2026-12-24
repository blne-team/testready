import { env } from 'cloudflare:workers'
import { newId, type LectureDraft, type LectureDraftRead, type LessonNarration, type MaterialReference, type PublishedPart } from '@testready/shared'
import { expect } from 'vitest'
import { sealCredential } from '../../src/ai/credentials'
import { expectStatus, json } from './api'
import { fishAudioKey } from './fish-audio'
import { imageProviderEndpoint, imageProviderKey } from './image-provider'
import { lessonSave, sampleLesson } from './lessons'
import { saveMaterial } from './materials'
import { organization, type TestMember, type TestOrganization } from './organizations'

/** Stores a key for `endpoint` in the organization directly; its id. */
export async function storeCredential(org: { id: string }, apiKey: string, endpoint: string) {
  const id = newId()
  await env.DB.prepare('INSERT INTO ai_credentials (organization_id, id, endpoint, name, sealed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0)')
    .bind(org.id, id, endpoint, `Key ${id}`, await sealCredential(env, id, endpoint, apiKey)).run()
  return id
}

/** Gives the organization speech, transcription and images: Fish Audio's, and pi-image's. */
export async function offerMedia(org: { id: string }) {
  const [fish, image] = [await storeCredential(org, fishAudioKey, 'https://api.fish.audio/v1'), await storeCredential(org, imageProviderKey, imageProviderEndpoint)]
  await env.DB.prepare(`INSERT INTO ai_media_settings (organization_id, capability, provider, credential_id, model, voice) VALUES
    (?1, 'speech', 'fish-audio', ?2, 's2.1-pro', 'test-voice'), (?1, 'transcription', 'fish-audio', ?2, 'transcribe-2-pro', NULL), (?1, 'image', 'pi-image', ?3, 'test-image', NULL)`)
    .bind(org.id, fish, image).run()
}

/** Calls the authoring API as `who`, the organization's owner by default. */
export const authorOf = (org: TestOrganization, who: TestMember = org.owner) => (path: string, method = 'GET', body?: unknown) => org.call(who, `/authoring${path}`, method, body)
export type Author = ReturnType<typeof authorOf>

/** Prepares a lecture's narration in rounds until no clip remains, as the editor does before publishing; answers the last round. */
export async function prepareNarration(author: Author, lecture: string) {
  for (;;) {
    const prepared = await json(await author(`/lectures/${lecture}/narration`, 'POST'))
    if (!prepared.remaining) return prepared as { revision: number; narration: LessonNarration | null; remaining: number }
  }
}

/** A lecture's draft read whole, as the editor reads it: the lecture with its lesson (null until it has one) and narration. */
export async function draftLecture(author: Author, id: string): Promise<LectureDraft> {
  const { lecture: { lesson: header, ...lecture }, lesson }: LectureDraftRead = await json(await author(`/lectures/${id}`))
  const parts = [lesson]
  for (let cursor = lesson.nextCursor; cursor !== null; cursor = parts.at(-1)!.nextCursor) {
    parts.push(await json(await author(`/lectures/${id}/lesson?cursor=${cursor}`)))
    expect(parts.at(-1)!.revision).toBe(lesson.revision)
  }
  const narrated = parts.flatMap(part => part.narration ? [part.narration] : [])
  return { ...lecture, lesson: header && { ...header, pages: parts.flatMap(part => part.pages) }, narration: narrated.length ? Object.assign({}, ...narrated) : null }
}

/**
 * An organization with an open collection, and in it a staff learning of one module with one lecture that teaches the
 * sample lesson (at revision 1), as its owner makes them. Nothing is published until `publishAll`.
 */
export async function lectureFixture(options: { references?: MaterialReference[] } = {}, org?: TestOrganization, into?: string) {
  org ??= await organization()
  const collection = into ?? await org.collection('Physics')
  if (!into) await org.open(collection)
  const author = authorOf(org)
  const [learning, module, lecture] = [newId(), newId(), newId()]
  const references = options.references ?? []
  const learningDetails = { title: 'Foundations', description: 'Winding methods.', references }
  const moduleDetails = { learningId: learning, title: 'Topic', description: 'The winding topic.' }
  const lectureDetails = { learningId: learning, title: 'Study and practise', objectives: 'Explain the method.', references, practice: null }
  await expectStatus(author(`/learnings/${learning}`, 'PUT', { ...learningDetails, collectionId: collection, owned: false, revision: null }), 200)
  await expectStatus(author(`/modules/${module}`, 'PUT', { ...moduleDetails, revision: null }), 200)
  await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, moduleId: module, revision: null }), 200)
  const lesson = sampleLesson()
  expect((await json(await author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, lesson)))).revision).toBe(1)
  /** Publishes parts of the learning together. */
  const publish = (...items: [PublishedPart['kind'], string, number][]) => author(`/learnings/${learning}/publication`, 'PUT', { items: items.map(([kind, id, revision]) => ({ kind, id, revision })) })
  return {
    org, collection, author, learning, module, lecture, learningDetails, moduleDetails, lectureDetails, lesson, revision: 1, publish,
    /** Adds a lecture without a lesson to the module. */
    async addLecture(title = 'Another', details: object = {}) {
      const id = newId()
      await expectStatus(author(`/lectures/${id}`, 'PUT', { ...lectureDetails, title, moduleId: module, revision: null, ...details }), 200)
      return id
    },
    /** Publishes the learning, its module and its lecture at `revision`, with the narration prepared first where the organization speaks. */
    async publishAll(revision = 1) {
      if ((await env.DB.prepare("SELECT 1 FROM ai_media_settings WHERE organization_id = ? AND capability = 'speech'").bind(org!.id).first())) await prepareNarration(author, lecture)
      await expectStatus(publish(['learning', learning, 0], ['module', module, 0], ['lecture', lecture, revision]), 200)
    },
  }
}
export type LectureFixture = Awaited<ReturnType<typeof lectureFixture>>

/** A published material of a collection with sections of `texts`; the references that cite them. */
export async function citedMaterial(org: TestOrganization, collection: string, ...texts: string[]): Promise<MaterialReference[]> {
  const materialId = newId()
  const sections = texts.map((text, index) => ({ id: newId(), locator: `Page ${index + 1}`, text, format: 'plain' as const }))
  await expectStatus(saveMaterial(org, org.owner, materialId, { collectionId: collection, title: 'Reference', edition: '', sourceUrl: '', practiceSetIds: [], file: null, sections }, null), 200)
  await expectStatus(org.call(org.owner, `/materials/${materialId}/publication`, 'PUT', { revision: 0 }), 200)
  return sections.map(section => ({ materialId, revision: 0, sectionId: section.id }))
}
