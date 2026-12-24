import { lessonSaves, newId, practiceSetRequests, sectionBatches, type ExamInput, type ItemInput, type LectureInput, type LessonDocument, type MaterialContent, type MaterialReference, type OrganizationSettings, type Question } from '@testready/shared'

/**
 * A course pack: one collection's content, for local development and for the tests. Packs live outside the repository but
 * for the sample; a deployment starts empty and gets its content through the app.
 *
 * `<dir>/index.ts` exports `coursePack`, and `<dir>/learning.json` holds the collection's learning (`CourseLearning`).
 */
export interface CoursePack {
  /** `subject` is the name of one of the organization's subjects, which it is given if it has none of that name. */
  collection: { title: string; summary?: string; subject?: string }
  practiceSets: { id: string; title: string; questions: { id: string; item: ItemInput }[] }[]
  materials: ({ id: string } & Omit<MaterialContent, 'file'>)[]
  exams: ({ id: string } & ExamInput)[]
}
export interface CourseLearning {
  id: string
  title: string
  description: string
  references: MaterialReference[]
  /** How the tutor teaches it; null for none. */
  guide: string | null
  modules: { id: string; title: string; description: string; lectures: ({ id: string; lesson: LessonDocument } & LectureInput)[] }[]
}

/** Makes a call to the organization the course is loaded into, as a person who may publish there, and answers its body. */
export type CourseCall = <T>(path: string, method: string, body?: unknown) => Promise<T>
type Revised<Name extends string> = Record<Name, { revision: number }>

/** The organization's subject of this name, made if it has none. */
async function subjectOf(call: CourseCall, name: string) {
  const { subjects } = await call<OrganizationSettings>('/settings', 'GET')
  const known = subjects.find(subject => subject.name === name)
  if (known) return known.id
  const made = { id: newId(), name }
  await call('/settings/subjects', 'PUT', { value: [...subjects, made], expected: subjects })
  return made.id
}

/**
 * Loads a course as its authors would, through the calls the site itself makes, so everything in it passes the checks
 * they do: writes and publishes its practice sets, materials, exams and learning, then opens the collection. Answers the
 * collection's id.
 */
export async function loadCourse(call: CourseCall, pack: CoursePack, learning: CourseLearning) {
  const publish = (path: string, revision: number) => call(`${path}/publication`, 'PUT', { revision })
  const { subject, ...described } = pack.collection
  const { collection: { id: collectionId } } = await call<{ collection: { id: string } }>('/collections', 'POST', { ...described, ...subject && { subjectId: await subjectOf(call, subject) } })

  for (const { id, title, questions } of pack.practiceSets) {
    let revision: number | null = null
    // The Worker reads each item as an import's, so a pack may write it as briefly as a file does.
    const positioned = questions.map((question, position) => ({ ...question as Question, position }))
    for (const request of practiceSetRequests({ collectionId, title, examOnly: false }, { questions: positioned, moved: [], removed: [] })) {
      revision = (await call<Revised<'practiceSet'>>(`/practice-sets/${id}`, 'PUT', { ...request, revision })).practiceSet.revision
    }
    await publish(`/practice-sets/${id}`, revision!)
  }
  for (const { id, sections, ...details } of pack.materials) {
    const { save } = await call<{ save: string }>(`/materials/${id}`, 'PUT', { ...details, collectionId, file: null, revision: null })
    const batches = sectionBatches(sections)
    let from = 0
    for (const [index, batch] of batches.entries()) {
      await call(`/materials/${id}/sections`, 'PUT', { save, from, sections: batch, last: index === batches.length - 1 })
      from += batch.length
    }
    await publish(`/materials/${id}`, 0)
  }
  for (const { id, ...exam } of pack.exams) await publish(`/exams/${id}`, (await call<Revised<'exam'>>(`/exams/${id}`, 'PUT', { ...exam, collectionId, revision: null })).exam.revision)

  const { id: learningId, guide, modules, ...details } = learning
  const parts = [{ kind: 'learning', id: learningId, revision: 0 }]
  await call(`/authoring/learnings/${learningId}`, 'PUT', { ...details, collectionId, owned: false, revision: null })
  if (guide !== null) {
    await call(`/authoring/learnings/${learningId}/guide`, 'PUT', { instructions: guide, revision: null })
    parts.push({ kind: 'guide', id: learningId, revision: 0 })
  }
  for (const { id: moduleId, lectures, ...module } of modules) {
    await call(`/authoring/modules/${moduleId}`, 'PUT', { ...module, learningId, revision: null })
    parts.push({ kind: 'module', id: moduleId, revision: 0 })
    for (const { id, lesson, ...lecture } of lectures) {
      let revision = (await call<Revised<'lecture'>>(`/authoring/lectures/${id}`, 'PUT', { ...lecture, learningId, moduleId, revision: null })).lecture.revision
      for (const save of lessonSaves(lesson)) revision = (await call<{ revision: number }>(`/authoring/lectures/${id}/lesson`, 'PUT', { ...save, revision })).revision
      parts.push({ kind: 'lecture', id, revision })
    }
  }
  await call(`/authoring/learnings/${learningId}/publication`, 'PUT', { items: parts })
  await call(`/collections/${collectionId}/publication`, 'PUT', {})
  return collectionId
}
