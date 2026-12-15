import equal from 'fast-deep-equal'
import { z } from 'zod'
import { materialReference, type CitationPlace, type CitationSource, type CitedSection } from '@testready/shared'
import { LearningBoardRepository } from '../learning/boards'
import { LearningRepository } from '../learning/repository'
import { citedSection as citedRow, type CitationScope } from '../catalog/materials'
import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { idField } from '../platform/request'
import { PracticeRepository } from '../practice/repository'
import { tutorScope } from '../tutor/materials'

const citationPlace = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('search') }),
  z.strictObject({ kind: z.literal('practice'), attemptId: idField, questionId: idField }),
  z.strictObject({ kind: z.literal('learning'), learningId: idField, lectureId: idField.nullable() }),
  z.strictObject({ kind: z.literal('lesson'), learningId: idField, lectureId: idField }),
  z.strictObject({ kind: z.literal('board'), learningId: idField, boardId: idField }),
]) satisfies z.ZodType<CitationPlace>

/** The body of `POST /tools/citations`: a cited section and the place it is opened from (`CitationSource`). */
export const citationSourceBody = materialReference.extend({ place: citationPlace }).strict() satisfies z.ZodType<CitationSource>

/**
 * What the place may cite, resolved now: a tutor conversation's as the tutor scoped it (Search, the learner's reviewed
 * practice question, or a learning or lecture with the learner's own materials in the learning), the sections a lecture's
 * published lesson cites, or for an item of the learner's board any material they read in the board's learning. Null when
 * the place is out of the learner's reach.
 */
async function placeScope(c: RequestContext, place: CitationPlace): Promise<CitationScope | null> {
  const learning = new LearningRepository(c)
  switch (place.kind) {
    case 'search': return tutorScope({ kind: 'search' })
    case 'learning': {
      const teaching = place.lectureId === null
        ? await learning.learningTeaching(place.learningId)
        : await learning.lectureReferences(place.learningId, place.lectureId).then(references => references && { references })
      return teaching && tutorScope({ kind: 'learning', learningId: place.learningId, lectureId: place.lectureId, references: teaching.references })
    }
    case 'practice': {
      const reviewed = await new PracticeRepository(c).reviewedQuestion(place.attemptId, place.questionId)
      if (!reviewed) return null
      const references = await learning.practiceReferences({ slug: reviewed.bankSlug, version: reviewed.bankVersion }, place.questionId, reviewed.lectureId)
      return tutorScope({ ...place, bankSlug: reviewed.bankSlug, references })
    }
    case 'lesson': {
      const references = await learning.lessonCitations(place.learningId, place.lectureId)
      return references && { operation: 'learning.read', reach: 'preview', references, bank: null, learningId: null }
    }
    case 'board': {
      const board = await new LearningBoardRepository(c).boardDetails({ learningId: place.learningId, id: place.boardId })
      return board && { operation: 'learning.read', reach: 'preview', references: null, bank: null, learningId: place.learningId }
    }
  }
}

/**
 * The cited section, when the learner may still read it where it was cited: the exact revision of a material within the
 * place's scope (`placeScope`), which is resolved again after the section is read so a scope that changed meanwhile
 * answers nothing. The one citation rule (`citableMaterial`) decides access in SQL for both scopes of material.
 */
export async function citedSection(c: RequestContext, { place, ...reference }: CitationSource): Promise<CitedSection | null> {
  const scope = await placeScope(c, place)
  if (!scope) return null
  const row = await citedRow(c.env.DB, c.get('actor').id, await sessionDigest(c), scope, reference)
  if (!row || (place.kind !== 'search' && !equal(scope, await placeScope(c, place)))) return null
  return { ...row, own: row.own === 1 }
}
