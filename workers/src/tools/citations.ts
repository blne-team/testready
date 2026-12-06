import { uuidPattern, type MaterialReference } from '@testready/shared'
import { LearningRepository } from '../learning/repository'
import { citedPassage } from '../catalog/materials'
import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { PracticeRepository } from '../practice/repository'
import { tutorOperations } from '../tutor/materials'

// Opening a citation reauthorizes the tutor scope that produced it, the exact passage revision and its collection audience.
export async function citedMaterial(c: RequestContext, id: string, revision: number, position: number) {
  const scope = c.req.query('scope') ?? 'search'
  if (!Object.hasOwn(tutorOperations, scope)) return null
  const kind = scope as keyof typeof tutorOperations
  const scopeId = c.req.query('id') ?? ''
  const questionId = c.req.query('question') ?? ''
  const learning = new LearningRepository(c)
  const lectureId = c.req.query('lecture')
  async function resolve(): Promise<{ references?: MaterialReference[]; bank?: string } | null> {
    if (kind === 'search') return {}
    if (!uuidPattern.test(scopeId)) return null
    if (kind === 'learning') {
      if (lectureId === undefined) return await learning.learningTeaching(scopeId).then(teaching => teaching && { references: teaching.references })
      if (!uuidPattern.test(lectureId)) return null
      const lecture = await learning.lectureTeaching(scopeId, lectureId)
      return lecture && { references: lecture.publication.references }
    }
    if (!uuidPattern.test(questionId)) return null
    const reviewed = await new PracticeRepository(c).reviewedQuestion(scopeId, questionId)
    if (!reviewed) return null
    const { references } = await learning.practiceTeaching({ slug: reviewed.bankSlug, version: reviewed.bankVersion }, questionId, reviewed.lectureId)
    return references.length ? { references } : { bank: reviewed.bankSlug }
  }
  const authorization = await resolve()
  if (!authorization) return null
  const result = await citedPassage(c.env.DB, c.get('actor').id, await sessionDigest(c), {
    operation: tutorOperations[kind], references: authorization.references ?? null, bank: authorization.bank ?? null,
  }, { id, revision, position })
  if (result && kind !== 'search' && JSON.stringify(authorization) !== JSON.stringify(await resolve())) return null
  return result
}
