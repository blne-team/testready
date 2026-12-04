import { constructionElectrician } from '../../packages/shared/src/catalog/construction-electrician.ts'
import { electricianQuestions, transformerLessons } from './catalog/construction-electrician.ts'
import { materialPassages } from '../src/catalog/material-text.ts'

const quote = (value) => `'${value.replaceAll("'", "''")}'`
const { slug, version, translations } = constructionElectrician
const collection = quote(`sample:${slug}`)
console.log(`INSERT INTO collections (id, title, audience, published_at) VALUES (${collection}, ${quote(translations.en.name)}, 'signed_in', 0);`)
for (const [locale, set] of Object.entries(translations)) {
  const key = `${quote(slug)}, ${version}, ${quote(locale)}`
  const release = `(SELECT id FROM catalog_releases WHERE (slug, version, locale) = (${key}))`
  console.log(`INSERT INTO catalog_releases (collection_id, slug, version, locale, title) VALUES (${collection}, ${key}, ${quote(set.name)});`)
  for (const [position, question] of electricianQuestions[locale].entries()) {
    const questionId = quote(question.id)
    console.log(`INSERT INTO catalog_questions VALUES (${release}, ${questionId}, ${position}, ${quote(question.type)}, ${quote(question.stem)}, ${quote(JSON.stringify(question.options))});`)
    console.log(`INSERT INTO catalog_answer_keys VALUES (${release}, ${questionId}, ${quote(question.answer)}, ${quote(question.analysis)});`)
  }
}

if (process.argv.includes('--preview-lessons')) {
  const rootSpace = 'b9c64b0f-18b1-4dad-879b-c065d377e510'
  const insertSpace = (id, parentId, input) => {
    const snapshot = quote(JSON.stringify(input))
    const parent = parentId ? quote(parentId) : 'NULL'
    console.log(`INSERT INTO learning_spaces (id, collection_id, parent_id, draft, published_revision, publication) VALUES (${quote(id)}, ${collection}, ${parent}, ${snapshot}, 0, ${snapshot});`)
  }
  insertSpace(rootSpace, null, {
    title: 'Electrical fundamentals', locale: 'en', position: 1,
    description: 'Explore the transformer lessons and their study sources.', references: [],
  })
  for (const [index, [locale, lesson]] of Object.entries(transformerLessons).entries()) {
    const materialId = `296304fc-6af3-439f-ac64-3d24accf8d0${index}`
    const sectionId = `8af3a31a-c490-45b2-abc7-babe019bb44${index}`
    const spaceId = `a990236a-90bd-4a1d-bd32-bc9029be361${index}`
    const lessonId = `a521f6b4-80b7-4713-a6dd-7b455f0de94${index}`
    const material = {
      title: lesson.title, locale, edition: '', sourceUrl: '', bankSlugs: [],
      sections: [{ id: sectionId, locator: lesson.locator, text: lesson.source }],
    }
    const snapshot = quote(JSON.stringify(material))
    console.log(`INSERT INTO study_materials (id, collection_id, draft, published_revision, publication) VALUES (${quote(materialId)}, ${collection}, ${snapshot}, 0, ${snapshot});`)
    for (const [position, passage] of materialPassages(material).entries()) {
      const fields = [passage.sectionId, passage.locator, passage.body, passage.terms].map(quote).join(', ')
      console.log(`INSERT INTO study_material_search (material_id, revision, position, section_id, locator, body, terms) VALUES (${quote(materialId)}, 0, ${position}, ${fields});`)
    }
    const references = [{ materialId, revision: 0, sectionId }]
    insertSpace(spaceId, rootSpace, {
      title: lesson.topic, locale, position: index + 1, description: lesson.objectives, references,
    })
    const publication = quote(JSON.stringify({
      title: lesson.title, locale, position: 1, objectives: lesson.objectives, body: lesson.body, links: [], media: null,
      practice: { slug, version, locale, questionIds: ['transformer-ratio'] },
      references,
    }))
    console.log(`INSERT INTO learning_lessons (id, collection_id, space_id, draft, published_revision, publication) VALUES (${quote(lessonId)}, ${collection}, ${quote(spaceId)}, ${publication}, 0, ${publication});`)
  }
  const guide = quote('Identify the known values and units. Label the primary and secondary sides, justify the ratio direction, and check whether the result makes sense. When reviewing a submitted answer, address the misconception suggested by that answer.')
  console.log(`INSERT INTO learning_guides (collection_id, instructions, published_revision, publication) VALUES (${collection}, ${guide}, 0, ${guide});`)
}
