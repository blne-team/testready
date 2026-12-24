import type { CourseList, ItemPage, LearnerExam, LearnerMaterial, LearnerSet, LearningOverview } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { loadCourse, type CourseLearning } from '../scripts/course-pack.ts'
import { json } from './helpers/api'
import { coursePack } from './fixtures/course-pack/index.ts'
import learning from './fixtures/course-pack/learning.json'
import { organization } from './helpers/organizations'

const course = learning as CourseLearning

describe('a course pack', () => {
  it('loads as its authors would write it, and is all there for a learner', async () => {
    const org = await organization()
    const collection = await loadCourse(async (path, method, body) => {
      const response = await org.call(org.owner, path, method, body)
      expect(response.ok, `${method} ${path}: ${response.status}`).toBe(true)
      return response.json()
    }, coursePack, course)
    const learner = await org.member('Learner')
    await org.give(learner.id, 'learner', collection)

    expect((await json(await org.call(learner, '/courses')) as CourseList).items).toMatchObject([{ id: collection, summary: coursePack.collection.summary, subject: { name: coursePack.collection.subject }, opens: 'whole' }])
    const sets = (await json(await org.call(learner, '/practice/sets')) as ItemPage<LearnerSet>).items
    expect(new Map(sets.map(set => [set.title, set.questionCount]))).toEqual(new Map(coursePack.practiceSets.map(set => [set.title, set.questions.length])))
    expect((await json(await org.call(learner, '/practice/exams')) as ItemPage<LearnerExam>).items.map(exam => [exam.id, exam.title])).toEqual(coursePack.exams.map(exam => [exam.id, exam.title]))
    expect((await json(await org.call(learner, '/materials')) as ItemPage<LearnerMaterial>).items.map(({ id, title, view, locked }) => ({ id, title, view, locked }))).toEqual(coursePack.materials.map(({ id, title }) => ({ id, title, view: null, locked: null })))
    const overview: LearningOverview = (await json(await org.call(learner, `/learnings/${course.id}`))).learning
    const lectures = course.modules.flatMap(module => module.lectures)
    expect(overview.lectures.map(lecture => lecture.id)).toEqual(lectures.map(lecture => lecture.id))
    for (const { id, lesson, practice } of lectures) {
      const read = await json(await org.call(learner, `/learnings/${course.id}/lectures/${id}`))
      expect(read.lesson.pages.map((page: { id: string }) => page.id), id).toEqual(lesson.pages.map(page => page.id))
      expect(read.lecture.practice?.setId ?? null).toBe(practice?.setId ?? null)
    }
  })
})
