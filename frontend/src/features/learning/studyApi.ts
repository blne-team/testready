import type { ItemPage, ItemResponse, LearnerLessonPages, LearnerHome, LearningCollection, LearningLecture, LearningMistake, LearningOverview, LectureFeedbackInput, LecturePicture, LectureRead, LessonAnswer, LessonPosition } from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest, orgUrl } from '@/app/organization'
import { readLesson } from './lesson/lessonPages'

const learningPath = (id: string) => `/learnings/${encodeURIComponent(id)}`
const lecturePath = (learning: string, id: string) => `${learningPath(learning)}/lectures/${encodeURIComponent(id)}`
/** A lecture's files have one address, which serves its draft's to its authors and its publication's to learners. */
const lectureFile = (lecture: string, kind: 'media' | 'narration', file: string) => orgUrl(`/authoring/lectures/${encodeURIComponent(lecture)}/${kind}/${encodeURIComponent(file)}`)
export const lectureMedia = (lecture: string, media: string) => lectureFile(lecture, 'media', media)
export const lectureNarrationClip = (lecture: string, clip: string) => lectureFile(lecture, 'narration', clip)

/** A published lecture with its whole lesson, and where the learner left it; null when they have not started. */
export interface StudiedLecture { lecture: LearningLecture; position: LessonPosition | null }

/** What someone studying a learning reads and saves. */
export const studyApi = {
  /** Home, with the learner's week up to the day that began at `today` where they are. */
  home: (today: number, signal: AbortSignal) => orgRequest<LearnerHome>(withQuery('/home', { today }), signal),
  /** The collections the member can make a learning of their own from. */
  places: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<LearningCollection>>(withQuery('/learning-places', { cursor }), signal),
  overview: (id: string, signal: AbortSignal) => orgRequest<{ learning: LearningOverview }>(learningPath(id), signal),
  /** The boards of a module's lectures, a page at a time. */
  pictures: (id: string, module: string, cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<LecturePicture>>(withQuery(`${learningPath(id)}/pictures`, { module, cursor }), signal),
  mistakes: (id: string, cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<LearningMistake>>(withQuery(`${learningPath(id)}/mistakes`, { cursor }), signal),
  /** The lecture with its lesson read whole, a page of its pages at a time, at one revision (`readLesson`). */
  lecture: async (learning: string, id: string, signal: AbortSignal): Promise<StudiedLecture> => {
    const { read: { lecture, step }, parts, pages, narration } = await readLesson(
      abort => orgRequest<LectureRead>(lecturePath(learning, id), abort),
      (cursor, abort) => orgRequest<LearnerLessonPages>(withQuery(`${lecturePath(learning, id)}/lesson`, { cursor }), abort), signal)
    const answers = Object.assign({}, ...parts.map(part => part.answers)) as LessonPosition['answers']
    return { lecture: { ...lecture, lesson: { ...lecture.lesson, pages }, narration }, position: step === null && !Object.keys(answers).length ? null : { step: step ?? 0, answers } }
  },
  /** Saves how far the learner is, at the published revision they read. `leaving` sends it as the page goes away. */
  savePlace: (learning: string, id: string, revision: number, step: number, leaving: boolean, signal: AbortSignal) =>
    orgRequest<void>(`${lecturePath(learning, id)}/progress`, signal, 'PUT', { revision, step }, { keepalive: leaving }),
  answer: (learning: string, id: string, revision: number, questionId: string, response: ItemResponse, signal: AbortSignal) =>
    orgRequest<{ answer: LessonAnswer }>(`${lecturePath(learning, id)}/answers`, signal, 'POST', { revision, questionId, response }),
  /** Sends feedback under the draft's id, so sending it again after a lost answer keeps it once. */
  feedback: (learning: string, id: string, draft: string, input: LectureFeedbackInput, signal: AbortSignal) =>
    orgRequest<void>(`${lecturePath(learning, id)}/feedback`, signal, 'POST', { id: draft, ...input }),
}
