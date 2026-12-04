import { getCookie } from 'hono/cookie'
import type { TutorCitation } from '../../../packages/shared/src/study-material'
import type { LessonReference } from '../../../packages/shared/src/learning'
import type { TutorReply } from '../../../packages/shared/src/tutor-media'
import { learningAccess, liveAccount } from './access-sql'
import { collectionAccess } from './catalog'
import { digest } from './digest'
import { identifier, uuid, type RequestContext } from './http'
import { SESSION_COOKIE } from './identity'
import { LearningRepository } from './learning-repository'
import { materialQuery } from './material-text'
import { PersonalLearningRepository } from './personal-learning-repository'
import { PracticeRepository } from './practice-repository'

export type TutorSource =
  | { kind: 'search' }
  | { kind: 'practice'; attemptId: string; questionId: string; bankSlug: string; references: LessonReference[] }
  | { kind: 'lesson' | 'space'; id: string; references: LessonReference[] }
  | { kind: 'personal'; spaceId: string; privateIds: string[]; references: LessonReference[] }

export const tutorOperations = { search: 'ai.explain', practice: 'ai.practice_explain', lesson: 'ai.lesson_explain', space: 'ai.lesson_explain', personal: 'ai.personal_explain' } as const
export type TutorOperation = typeof tutorOperations[keyof typeof tutorOperations]

export interface MaterialVersion {
  id: string
  revision: number
  personal?: string
  sectionId?: string
}

type Passage = Omit<MaterialVersion, 'personal'> & {
  privateSource?: string
  position: number
  sectionId: string
  title: string
  edition: string
  locator: string
  body: string
}

export type TutorMediaPassage = Passage & { href: string; media: NonNullable<TutorCitation['media']> }

const maxPassages = 8
const publicationFrom = 'FROM study_materials m JOIN collections c ON c.id = m.collection_id'
const passageJoin = 'JOIN study_material_search s ON s.material_id = m.id AND s.revision = m.published_revision'
const published = "m.published_revision IS NOT NULL AND c.archived_at IS NULL"
const bankMatch = "(?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(m.publication, '$.bankSlugs') bank WHERE bank.value = ?3))"
const referenceMatch = (table: string) => `json_extract(${table}.value, '$.materialId') = m.id
  AND json_extract(${table}.value, '$.revision') = m.published_revision`
const sectionMatch = (table: string) => `json_extract(${table}.value, '$.sectionId') = s.section_id`
const passageFields = `m.id, m.published_revision AS revision, s.position, s.section_id AS sectionId, s.locator, s.body,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition`

function citationScope(source: TutorSource) {
  if (source.kind === 'search') return ''
  const id = source.kind === 'practice' ? source.attemptId : source.kind === 'personal' ? source.spaceId : source.id
  const scope = new URLSearchParams({ scope: source.kind, id })
  if (source.kind === 'practice') scope.set('question', source.questionId)
  return `?${scope}`
}

function weave<T>(first: T[], second: T[]) {
  return Array.from({ length: Math.max(first.length, second.length) }, (_, i) => [...first.slice(i, i + 1), ...second.slice(i, i + 1)]).flat()
}

export function uniqueVersions(versions: MaterialVersion[]) {
  return [...new Map(versions.map(version => [JSON.stringify(version), version])).values()]
}

export function tutorMaterials(c: RequestContext, locale: string, source: TutorSource) {
  const operation = tutorOperations[source.kind]
  const references = source.kind === 'search' ? [] : source.references
  const personal = source.kind === 'personal' ? source : undefined
  const scoped = personal || source.kind === 'lesson' || source.kind === 'space' || references.length > 0
  const matchesReference = scoped ? `EXISTS (SELECT 1 FROM json_each(?4) ref WHERE ${referenceMatch('ref')})` : '(?4 IS NOT NULL)'
  const matchesSection = scoped ? `AND EXISTS (SELECT 1 FROM json_each(?4) ref WHERE ${referenceMatch('ref')} AND ${sectionMatch('ref')})` : ''
  const access = `${published} AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess(operation), '?2')} AND ${bankMatch} AND ${matchesReference}`
  const actor = c.get('actor').id
  const session = digest(getCookie(c, SESSION_COOKIE)!)
  const bankSlug = !scoped && source.kind === 'practice' ? source.bankSlug : null
  const passages = new Map<string, (Passage | TutorMediaPassage) & { number: number }>()
  const argumentsForSource = async () => [actor, await session, bankSlug, JSON.stringify(references)] as const

  const privateFrom = `FROM personal_learning_sources m JOIN personal_learning_spaces p ON p.id = m.space_id`
  const privateJoin = 'JOIN personal_learning_passages s ON s.source_id = m.id'
  const privateAccess = `p.user_id = ?1 AND ${liveAccount('?1', learningAccess('ai.personal_explain'), '?2')}
    AND p.id = ?3 AND m.id IN (SELECT value FROM json_each(?4))`
  const privateFields = `m.id, 0 AS revision, s.position, s.section_id AS sectionId, s.locator, s.body,
    m.title, '' AS edition, m.version AS privateSource`
  const privateArgs = async (ids = personal!.privateIds) => [actor, await session, personal!.spaceId, JSON.stringify(ids)] as const

  async function available() {
    if (personal?.privateIds.length && await c.env.DB.prepare(`SELECT 1 ${privateFrom} WHERE ${privateAccess} LIMIT 1`)
      .bind(...await privateArgs()).first()) return true
    if (personal && !references.length) return false
    return !!await c.env.DB.prepare(`SELECT 1 ${publicationFrom} WHERE ${access} LIMIT 1`)
      .bind(...await argumentsForSource()).first()
  }

  function register(results: (Passage | TutorMediaPassage)[]) {
    return results.flatMap(passage => {
      const key = JSON.stringify([!!passage.privateSource, passage.id, passage.revision, passage.position])
      const existing = passages.get(key)
      if (!existing && passages.size >= maxPassages) return []
      const found = existing ?? { ...passage, number: passages.size + 1 }
      passages.set(key, found)
      const { number, title, edition, locator, body } = found
      return [{ number, title, edition, locator, text: body,
        ...('media' in found && { kind: 'lesson_media', timeMs: found.media.timeMs }) }]
    })
  }

  async function lookup(query: string, limit: number) {
    const terms = materialQuery(query)
    if (!terms || passages.size >= maxPassages) return []
    const [publishedResults, privateResults] = await Promise.all([
      personal && !references.length ? [] : c.env.DB.prepare(`SELECT ${passageFields} ${publicationFrom} ${passageJoin}
        WHERE ${access} ${matchesSection} AND study_material_search MATCH ?5
        ORDER BY bm25(study_material_search), json_extract(m.publication, '$.locale') = ?6 DESC, m.id, s.position
        LIMIT ?7`).bind(...await argumentsForSource(), terms, locale, limit * 3).all<Passage>().then(result => result.results),
      personal?.privateIds.length ? c.env.DB.prepare(`SELECT ${privateFields} ${privateFrom} ${privateJoin}
        WHERE ${privateAccess} AND personal_learning_passages MATCH ?5
        ORDER BY bm25(personal_learning_passages), m.id, s.position LIMIT ?6`)
        .bind(...await privateArgs(), terms, limit * 3).all<Passage>().then(result => result.results) : [],
    ])
    const results = weave(privateResults, publishedResults)
    const firstPassage = new Map<string, Passage>()
    for (const passage of results) {
      const key = `${!!passage.privateSource}:${passage.id}`
      if (!firstPassage.has(key)) firstPassage.set(key, passage)
    }
    return register([...new Set([...firstPassage.values(), ...results])].slice(0, limit))
  }

  async function assignedPassages() {
    const [publishedResults, privateResults] = await Promise.all([
      references.length ? c.env.DB.prepare(`SELECT ${passageFields} ${publicationFrom} ${passageJoin}
        JOIN json_each(?4) ref ON ${referenceMatch('ref')} AND ${sectionMatch('ref')}
        WHERE ${access} AND s.position = (SELECT MIN(candidate.position) FROM study_material_search candidate
          WHERE candidate.material_id = m.id AND candidate.revision = m.published_revision AND candidate.section_id = s.section_id)
        ORDER BY ref.key LIMIT ?5`).bind(...await argumentsForSource(), source.kind === 'space' || personal ? 4 : 2)
        .all<Passage>().then(result => result.results) : [],
      personal?.privateIds.length ? c.env.DB.prepare(`SELECT ${privateFields} ${privateFrom} ${privateJoin}
        WHERE ${privateAccess} AND s.position = 0 ORDER BY m.id LIMIT 4`)
        .bind(...await privateArgs()).all<Passage>().then(result => result.results) : [],
    ])
    return register(weave(privateResults, publishedResults).slice(0, 4))
  }

  function versions() {
    // Media cues are authorized by the same lesson revision already used by tutor history and canvas output.
    return uniqueVersions([...passages.values()].filter(passage => !('media' in passage)).map(({ id, revision, sectionId, privateSource }) => ({
      id, revision, sectionId, ...(privateSource && { personal: privateSource }),
    })))
  }

  async function stillAccessible(earlier: MaterialVersion[] = []) {
    const unique = uniqueVersions([...earlier, ...versions()])
    if (!unique.length) return true
    if (personal && unique.some(version => version.personal ? !personal.privateIds.includes(version.id) :
      !references.some(ref => ref.materialId === version.id && ref.revision === version.revision && ref.sectionId === version.sectionId))) return false
    const published = uniqueVersions(unique.filter(version => !version.personal).map(({ id, revision }) => ({ id, revision })))
    const privateVersions = uniqueVersions(unique.filter(version => version.personal).map(({ id, personal }) => ({ id, revision: 0, personal })))
    const [publishedCount, privateCount] = await Promise.all([
      published.length ? c.env.DB.prepare(`SELECT COUNT(*) AS count ${publicationFrom}
        JOIN json_each(?5) v ON m.id = json_extract(v.value, '$.id') AND m.published_revision = json_extract(v.value, '$.revision')
        WHERE ${access}`).bind(...await argumentsForSource(), JSON.stringify(published)).first<number>('count') : 0,
      personal && privateVersions.length ? c.env.DB.prepare(`SELECT COUNT(*) AS count ${privateFrom}
        JOIN json_each(?5) evidence ON m.id = json_extract(evidence.value, '$.id') AND m.version = json_extract(evidence.value, '$.personal')
        WHERE ${privateAccess}`).bind(...await privateArgs(privateVersions.map(version => version.id)), JSON.stringify(privateVersions))
        .first<number>('count') : 0,
    ])
    return publishedCount === published.length && privateCount === privateVersions.length
  }

  function cite(reply: TutorReply): TutorReply {
    const candidates = new Map([...passages.values()].map(passage => [passage.number, passage]))
    const cited = new Map<number, TutorCitation>()
    const explanation = reply.explanation.replace(/\[\[source:(\d+)\]\]/gi, (_, raw: string) => {
      const number = Number(raw)
      const passage = candidates.get(number)
      if (!passage) return ''
      const { id, revision, position, title, edition, locator } = passage
      const href = 'media' in passage ? passage.href : passage.privateSource && personal ? `/api/v1/learning/personal/spaces/${personal.spaceId}/sources/${id}/passages/${position}?version=${passage.privateSource}`
        : `/api/v1/tools/materials/${id}/${revision}/${position}${citationScope(source)}`
      cited.set(number, { number, title, edition, locator, href, ...('media' in passage && { media: passage.media }) })
      return `[${number}]`
    })
    const citations = [...cited.values()].sort((a, b) => a.number - b.number)
    return { ...reply, explanation, ...(citations.length ? { citations } : {}) }
  }

  const referencesUsed = () => [...passages.values()].map(({ id, revision, position, sectionId }) => ({ id, revision, position, sectionId }))
  return { available, lookup, assignedPassages, register, versions, stillAccessible, cite, referencesUsed }
}

export async function citedMaterial(c: RequestContext, id: string, revision: number, position: number) {
  const scope = c.req.query('scope') ?? 'search'
  if (!Object.hasOwn(tutorOperations, scope)) return null
  const kind = scope as keyof typeof tutorOperations
  const scopeId = c.req.query('id') ?? ''
  const questionId = c.req.query('question') ?? ''
  const actor = c.get('actor').id
  const cookie = getCookie(c, SESSION_COOKIE)!
  const learning = new LearningRepository(c)
  async function resolve(): Promise<{ references?: LessonReference[]; bank?: string } | null> {
    if (kind === 'search') return {}
    if (!uuid.test(scopeId)) return null
    if (kind === 'lesson') {
      const lesson = await learning.lessonTeaching(scopeId)
      return lesson && { references: lesson.publication.references }
    }
    if (kind === 'space') {
      const space = await learning.spaceTeaching(scopeId)
      return space && { references: space.references }
    }
    if (kind === 'personal') return { references: await new PersonalLearningRepository(c).references(scopeId) }
    if (!identifier.test(questionId)) return null
    const reviewed = await new PracticeRepository(c.env.DB, actor, cookie).reviewedQuestion(scopeId, questionId)
    if (!reviewed) return null
    const { references } = await learning.practiceTeaching(reviewed.collectionId, {
      slug: reviewed.bankSlug, locale: reviewed.bankLocale, version: reviewed.bankVersion,
    }, questionId)
    return references.length ? { references } : { bank: reviewed.bankSlug }
  }
  const authorization = await resolve()
  if (!authorization) return null
  const result = await c.env.DB.prepare(`SELECT ${passageFields}, json_extract(m.publication, '$.sourceUrl') AS sourceUrl,
    json_extract(m.publication, '$.locale') AS locale ${publicationFrom} ${passageJoin}
    WHERE ${published} AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess(tutorOperations[kind]), '?2')}
      AND m.id = ?3 AND m.published_revision = ?4 AND s.position = ?5
      AND (?6 IS NULL OR EXISTS (SELECT 1 FROM json_each(?6) ref WHERE ${referenceMatch('ref')} AND ${sectionMatch('ref')}))
      AND (?7 IS NULL OR EXISTS (SELECT 1 FROM json_each(m.publication, '$.bankSlugs') bank WHERE bank.value = ?7))`)
    .bind(actor, await digest(cookie), id, revision, position, authorization.references ? JSON.stringify(authorization.references) : null, authorization.bank ?? null)
    .first<Passage & { sourceUrl: string; locale: string }>()
  if (result && kind !== 'search' && JSON.stringify(authorization) !== JSON.stringify(await resolve())) return null
  return result
}
