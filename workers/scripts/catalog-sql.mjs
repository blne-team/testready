import { constructionElectrician } from '@testready/shared/catalog'
import { electricianQuestions } from './catalog/construction-electrician.ts'
import { checkpointBank, exampleLearnings, slideDeck, studyGuide } from './catalog/electrical-fundamentals.ts'
import { slideDeckPdf } from './catalog/slide-deck-pdf.ts'
import { materialPassages } from '../src/catalog/material-text.ts'
import { lectureCanvas } from '../src/learning/card-layout.ts'

const quote = (value) => `'${value.replaceAll("'", "''")}'`
const json = (value) => quote(JSON.stringify(value))
const { slug, version, name } = constructionElectrician
/** The seeded collection, a fixed UUIDv7 so a reseeded preview keeps its links. */
const collection = quote('01a23f7f-1d4c-7c00-8a00-000000000001')
/** The id of the question with `key` in a seeded practice set. */
const questionId = (questions, key) => questions.find(question => question.key === key).id

/** A published practice set: its release, questions and answer keys. */
function practiceSet(set, title, questions) {
  const key = `${quote(set)}, ${version}`
  const release = `(SELECT id FROM catalog_releases WHERE (slug, version) = (${key}))`
  console.log(`INSERT INTO catalog_releases (collection_id, slug, version, title) VALUES (${collection}, ${key}, ${quote(title)});`)
  for (const [position, question] of questions.entries()) {
    const id = quote(question.id)
    console.log(`INSERT INTO catalog_questions VALUES (${release}, ${id}, ${position}, ${quote(question.type)}, ${quote(question.stem)}, ${json(question.options)});`)
    console.log(`INSERT INTO catalog_answer_keys VALUES (${release}, ${id}, ${quote(question.answer)}, ${quote(question.analysis)});`)
  }
}

console.log(`INSERT INTO collections (id, title, audience, published_at) VALUES (${collection}, ${quote(name)}, 'signed_in', 0);`)
practiceSet(slug, name, electricianQuestions)

if (process.argv.includes('--preview-learning')) {
  practiceSet(checkpointBank.slug, checkpointBank.title, checkpointBank.questions)

  const material = {
    title: studyGuide.title, edition: studyGuide.edition, sourceUrl: '', bankSlugs: [slug, checkpointBank.slug],
    sections: studyGuide.sections.map(({ id, locator, text }) => ({ id, locator, text })), document: null,
  }
  console.log(`INSERT INTO study_materials (id, collection_id, draft, published_revision, publication) VALUES (${quote(studyGuide.id)}, ${collection}, ${json(material)}, 0, ${json(material)});`)
  for (const [position, passage] of materialPassages(material).entries()) {
    const fields = [passage.sectionId, passage.locator, passage.body, passage.terms].map(quote).join(', ')
    console.log(`INSERT INTO study_material_passages (material_id, revision, position, section_id, locator, body, terms) VALUES (${quote(studyGuide.id)}, 0, ${position}, ${fields});`)
  }

  const sourceName = (key) => `${studyGuide.title} — ${studyGuide.sections.find(section => section.key === key).locator}`
  // The slide deck: a material whose sections are its slides, page by page, keeping its PDF as the original document.
  const deck = {
    title: slideDeck.title, edition: studyGuide.edition, sourceUrl: '', bankSlugs: [slug, checkpointBank.slug],
    sections: slideDeck.slides.map(({ id, title, lines }, index) => ({ id, locator: `Slide ${index + 1}`, text: `${title}: ${lines.join(' ')}`, page: index + 1 })),
    document: { id: slideDeck.documentId, contentType: 'application/pdf', pages: slideDeck.slides.length, bytes: slideDeckPdf(slideDeck.slides).length },
  }
  console.log(`INSERT INTO study_materials (id, collection_id, draft, published_revision, publication) VALUES (${quote(slideDeck.id)}, ${collection}, ${json(deck)}, 0, ${json(deck)});`)
  for (const [position, passage] of materialPassages(deck).entries()) {
    const fields = [passage.sectionId, passage.locator, passage.body, passage.terms].map(quote).join(', ')
    console.log(`INSERT INTO study_material_passages (material_id, revision, position, section_id, locator, body, terms) VALUES (${quote(slideDeck.id)}, 0, ${position}, ${fields});`)
  }
  const slideOf = (key) => {
    const index = slideDeck.slides.findIndex(entry => entry.key === key)
    return { materialId: slideDeck.id, revision: 0, sectionId: slideDeck.slides[index].id, page: index + 1 }
  }

  const references = (keys) => keys.map(key => ({ materialId: studyGuide.id, revision: 0, sectionId: studyGuide.sections.find(section => section.key === key).id }))
  /** A published row: its draft and its publication are the same snapshot. */
  const published = (table, columns, values, snapshot) => console.log(`INSERT INTO ${table} (${columns.join(', ')}, draft, published_revision, publication) VALUES (${values.join(', ')}, ${json(snapshot)}, 0, ${json(snapshot)});`)

  for (const learning of exampleLearnings) {
    published('learnings', ['id', 'collection_id'], [quote(learning.id), collection],
      { title: learning.title, description: learning.description, references: references(learning.sources) })
    console.log(`INSERT INTO learning_guides (learning_id, instructions, published_revision, publication) VALUES (${quote(learning.id)}, ${quote(learning.guide)}, 0, ${quote(learning.guide)});`)
    for (const [modulePosition, module] of learning.modules.entries()) {
      published('learning_modules', ['id', 'learning_id'], [quote(module.id), quote(learning.id)],
        { title: module.title, position: modulePosition + 1, description: module.description })
      for (const [position, lecture] of module.lectures.entries()) {
        const bank = lecture.checkpoint?.bank === 'original' ? { slug, questions: electricianQuestions } : checkpointBank
        const checkpoint = lecture.checkpoint && {
          slug: bank.slug, version, questionIds: lecture.checkpoint.questions.map(key => questionId(bank.questions, key)),
        }
        // A lecture cites the slides its steps show, so its tutor can answer about them.
        const slides = lecture.steps.flatMap(step => step.slide ? [slideOf(step.slide)] : [])
        published('learning_lectures', ['id', 'learning_id', 'module_id', 'published_module_id'], [quote(lecture.id), quote(learning.id), quote(module.id), quote(module.id)], {
          title: lecture.title, position: position + 1, objectives: lecture.objectives,
          references: [...references(lecture.sources), ...slides.map(({ page: _page, ...reference }) => reference)],
          links: lecture.links, media: null, practice: checkpoint,
          items: lectureCanvas(lecture.title, lecture.objectives, lecture.steps.map(step => ({
            ...step, sources: step.sources.map(sourceName),
            slides: step.slide && { ...slideOf(step.slide), caption: `${slideDeck.title} — Slide ${slideOf(step.slide).page}` },
            quiz: step.quiz && { slug: checkpointBank.slug, version, id: questionId(checkpointBank.questions, step.quiz), stem: checkpointBank.questions.find(question => question.key === step.quiz).stem },
          }))),
        })
      }
    }
  }
}
