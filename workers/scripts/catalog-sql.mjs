import { constructionElectrician } from '@testready/shared/catalog'
import { electricianQuestions, transformerLesson } from './catalog/construction-electrician.ts'
import { materialPassages } from '../src/catalog/material-text.ts'

const quote = (value) => `'${value.replaceAll("'", "''")}'`
const { slug, version, name } = constructionElectrician
const collection = quote(`sample:${slug}`)
const key = `${quote(slug)}, ${version}`
const release = `(SELECT id FROM catalog_releases WHERE (slug, version) = (${key}))`
console.log(`INSERT INTO collections (id, title, audience, published_at) VALUES (${collection}, ${quote(name)}, 'signed_in', 0);`)
console.log(`INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (${collection}, ${key}, ${quote(name)});`)
for (const [position, question] of electricianQuestions.entries()) {
  const questionId = quote(question.id)
  console.log(`INSERT INTO catalog_questions VALUES (${release}, ${questionId}, ${position}, ${quote(question.type)}, ${quote(question.stem)}, ${quote(JSON.stringify(question.options))});`)
  console.log(`INSERT INTO catalog_answer_keys VALUES (${release}, ${questionId}, ${quote(question.answer)}, ${quote(question.analysis)});`)
}

if (process.argv.includes('--preview-lessons')) {
  // Fixed UUIDv7 ids, so a reseeded preview keeps its links.
  const rootSpace = '01a23f7f-1d4d-760e-9ed1-61c86396eec4'
  const materialId = '01a23f7f-1d4e-7136-9d51-b5a9251612a1'
  const sectionId = '01a23f7f-1d4e-7136-9d51-bbbf186c7c97'
  const spaceId = '01a23f7f-1d4e-7136-9d51-bd4b7850331f'
  const lessonId = '01a23f7f-1d4e-7136-9d51-c20a59f16338'
  const insertSpace = (id, parentId, input) => {
    const snapshot = quote(JSON.stringify(input))
    const parent = parentId ? quote(parentId) : 'NULL'
    console.log(`INSERT INTO learning_spaces (id, collection_id, parent_id, draft, published_revision, publication) VALUES (${quote(id)}, ${collection}, ${parent}, ${snapshot}, 0, ${snapshot});`)
  }
  insertSpace(rootSpace, null, {
    title: 'Electrical fundamentals', position: 1,
    description: 'Explore the transformer lessons and their study sources.', references: [],
  })
  const lesson = transformerLesson
  const material = {
    title: lesson.title, edition: '', sourceUrl: '', bankSlugs: [],
    sections: [{ id: sectionId, locator: lesson.locator, text: lesson.source }],
  }
  const snapshot = quote(JSON.stringify(material))
  console.log(`INSERT INTO study_materials (id, collection_id, draft, published_revision, publication) VALUES (${quote(materialId)}, ${collection}, ${snapshot}, 0, ${snapshot});`)
  for (const [position, passage] of materialPassages(material).entries()) {
    const fields = [passage.sectionId, passage.locator, passage.body, passage.terms].map(quote).join(', ')
    console.log(`INSERT INTO study_material_passages (material_id, revision, position, section_id, locator, body, terms) VALUES (${quote(materialId)}, 0, ${position}, ${fields});`)
  }
  const references = [{ materialId, revision: 0, sectionId }]
  insertSpace(spaceId, rootSpace, { title: lesson.topic, position: 1, description: lesson.objectives, references })
  const publication = quote(JSON.stringify({
    title: lesson.title, position: 1, objectives: lesson.objectives, body: lesson.body, links: [], media: null,
    practice: { slug, version, questionIds: ['transformer-ratio'] },
    references,
  }))
  console.log(`INSERT INTO learning_lessons (id, collection_id, space_id, draft, published_revision, publication) VALUES (${quote(lessonId)}, ${collection}, ${quote(spaceId)}, ${publication}, 0, ${publication});`)
  const guide = quote('Identify the known values and units. Label the primary and secondary sides, justify the ratio direction, and check whether the result makes sense. When reviewing a submitted answer, address the misconception suggested by that answer.')
  console.log(`INSERT INTO learning_guides (collection_id, instructions, published_revision, publication) VALUES (${collection}, ${guide}, 0, ${guide});`)
}
