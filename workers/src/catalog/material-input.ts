import { z } from 'zod'
import { materialDocumentLimits, studyMaterialLimits } from '@testready/shared'
import { idField, idsField, optionalTrimmedField, revisionField, trimmedField } from '../platform/request'

/**
 * The bodies that save a study material: a staff material in a collection, and a learner's own material in a learning.
 * Both follow one sections rule (`materialSections`).
 */

/** A section's locator, such as a page or heading (possibly empty), and its text. */
const sectionText = { locator: optionalTrimmedField(studyMaterialLimits.locator), text: trimmedField(studyMaterialLimits.text) }

/** At least one section and at most `studyMaterialLimits.sections`, with at most `studyMaterialLimits.text` characters of text in all. */
export const materialSections = <T extends z.ZodType<{ text: string }>>(section: T) => z.array(section)
  .min(1).max(studyMaterialLimits.sections)
  .refine(sections => sections.reduce((sum, { text }) => sum + text.length, 0) <= studyMaterialLimits.text)

/** `PUT /learning/learnings/:id/materials/:materialId`: a learner's own material; the server names its sections. */
export const learnerMaterialBody = z.strictObject({
  title: trimmedField(studyMaterialLimits.title),
  sections: materialSections(z.strictObject(sectionText)),
})

/** A staff section has its own id and, when its text was imported from the material's document, the page it comes from. */
const staffSection = z.strictObject({ id: idField, ...sectionText, page: z.int().min(1).max(materialDocumentLimits.pages).optional() })

/** An HTTPS address without credentials, or empty. */
const sourceUrl = optionalTrimmedField(studyMaterialLimits.url).refine(value => {
  if (!value) return true
  const url = URL.parse(value)
  return !!url && url.protocol === 'https:' && !url.username && !url.password
})

const staffMaterial = {
  collectionId: idField,
  title: trimmedField(studyMaterialLimits.title),
  edition: optionalTrimmedField(studyMaterialLimits.edition),
  sourceUrl,
  sections: materialSections(staffSection).refine(sections => new Set(sections.map(({ id }) => id)).size === sections.length),
  bankSlugs: idsField(studyMaterialLimits.banks),
}

/**
 * `PUT /manager/materials/:id`: a new staff material in `collectionId` (`revision` null), or a draft saved at `revision`.
 * The document comes only from its upload; a save keeps the draft's document when `keepDocument` is set and removes it
 * otherwise.
 */
export const staffMaterialBody = z.union([
  z.strictObject({ ...staffMaterial, revision: z.null() }),
  z.strictObject({ ...staffMaterial, revision: revisionField, keepDocument: z.boolean() }),
])
