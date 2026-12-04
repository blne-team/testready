import { getCookie } from 'hono/cookie'
import type { LessonReference } from '../../../packages/shared/src/learning'
import { LearningRepository } from '../learning/repository'
import { PersonalLearningRepository } from '../learning/personal-repository'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'
import { digest } from '../platform/digest'
import { identifier, uuid, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { PracticeRepository } from '../practice/repository'
import { passageFields, passageJoin, publicationFrom, published, referenceMatch, sectionMatch, tutorOperations, type Passage } from '../tutor/materials'

// Opening a citation reauthorizes the tutor scope that produced it, the exact passage revision and its collection audience.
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
