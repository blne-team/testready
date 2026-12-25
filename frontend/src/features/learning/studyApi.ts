import type { ItemResponse, LearnerLessonPages, LearnerHome, LearningLecture, LearningMistake, LearningOverview, LectureFeedbackInput, LectureRead, LessonAnswer, LessonPosition } from '@testready/shared'
import { about } from '@/app/requests/data'
import { withQuery } from '@/app/requests/http'
import { orgRead, orgUrl } from '@/app/access/organization'
import { lecturePicture } from './lectures/lecturePictures'
import { readLesson } from '@/lesson/player/lessonPages'

const learningPath = (id: string) => `/learnings/${encodeURIComponent(id)}`
const lecturePath = (learning: string, id: string) => `${learningPath(learning)}/lectures/${encodeURIComponent(id)}`
/** A lecture's files have one address, which serves its draft's to its authors and its publication's to learners. */
const lectureFile = (lecture: string, kind: 'media' | 'narration', file: string) => orgUrl(`/authoring/lectures/${encodeURIComponent(lecture)}/${kind}/${encodeURIComponent(file)}`)
export const lectureMedia = (lecture: string, media: string) => lectureFile(lecture, 'media', media)
export const lectureNarrationClip = (lecture: string, clip: string) => lectureFile(lecture, 'narration', clip)

/** A published lecture with its whole lesson, and where the learner left it; null when they have not started. */
export interface StudiedLecture { lecture: LearningLecture; position: LessonPosition | null }

const courses = about('courses')
/** What someone studying a learning reads and saves. */
export const studyApi = {
  /** Home, with the learner's week up to the day that began at `today` where they are. */
  home: (today: number) => about('progress').one<LearnerHome>(withQuery('/home', { today })),
  overview: (id: string) => courses.one<{ learning: LearningOverview }>(learningPath(id)),
  /** A lecture's board as a picture, null when it has none. Those asked for together are read together. */
  picture: (lecture: string) => courses.one(`/lecture-pictures/${lecture}`, () => lecturePicture(lecture)),
  mistakes: (id: string) => courses.list<LearningMistake>(`${learningPath(id)}/mistakes`),
  /** The lecture with its lesson read whole, a page of its pages at a time, at one revision (`readLesson`). */
  lecture: async (learning: string, id: string, signal: AbortSignal): Promise<StudiedLecture> => {
    const { read: { lecture, step }, parts, pages, narration } = await readLesson(
      abort => orgRead<LectureRead>(lecturePath(learning, id), abort),
      (cursor, abort) => orgRead<LearnerLessonPages>(withQuery(`${lecturePath(learning, id)}/lesson`, { cursor }), abort), signal)
    const answers = Object.assign({}, ...parts.map(part => part.answers)) as LessonPosition['answers']
    return { lecture: { ...lecture, lesson: { ...lecture.lesson, pages }, narration }, position: step === null && !Object.keys(answers).length ? null : { step: step ?? 0, answers } }
  },
  /** Saves how far the learner is, at the published revision they read. `leaving` sends it as the page goes away. */
  savePlace: (learning: string, id: string, revision: number, step: number, leaving: boolean, signal: AbortSignal) =>
    courses.send<void>(`${lecturePath(learning, id)}/progress`, signal, 'PUT', { revision, step }, { keepalive: leaving }),
  answer: (learning: string, id: string, revision: number, questionId: string, response: ItemResponse, signal: AbortSignal) =>
    courses.send<{ answer: LessonAnswer }>(`${lecturePath(learning, id)}/answers`, signal, 'POST', { revision, questionId, response }),
  /** Sends feedback under the draft's id, so sending it again after a lost answer keeps it once. */
  feedback: (learning: string, id: string, draft: string, input: LectureFeedbackInput, signal: AbortSignal) =>
    courses.send<void>(`${lecturePath(learning, id)}/feedback`, signal, 'POST', { id: draft, ...input }),
}
