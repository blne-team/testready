import { z } from 'zod'
import type { Course, GivenCourse, LearningPlace, SubjectCourses } from './course.ts'
import type { Authoring, ItemPage } from './authored.ts'
import type { BoardItemsPage } from './board.ts'
import type { LearnerLesson, LessonAnswer, LessonDocument, LessonHeader, LessonNarration } from './lesson.ts'
import type { LessonProblem } from './lesson-checks.ts'
import type { Item, ItemResponse } from './item.ts'
import type { SetRelease } from './practice.ts'
import type { PaidContent } from './collection-preview.ts'
import type { LearnerQuestion } from './question.ts'
import type { MaterialFile, MaterialReference, MaterialSection, OwnMaterial } from './material.ts'

/**
 * Learning bounds. A syllabus has two levels: modules, each holding lectures. `modules` and `lectures` cap one learning,
 * and `checkpointAttempts` the learner's most recent checkpoint attempts a learning's overview lists, of which its front
 * page shows the latest `recentCheckpoints` completed ones, and its path opened out whole up to `pathWhole` lectures. A learning or lecture cites at most `references` sections,
 * whose text an author or agent reads `sectionReads` at a time. How many learnings and boards an account keeps, and how
 * much it stores, are its quotas (`LearnerQuotas`).
 */
export const learningLimits = {
  title: 150, description: 4000, objectives: 2000, goal: 2000, references: 300, sectionReads: 16, questions: 200, guide: 4000,
  modules: 200, lectures: 2000, checkpointAttempts: 100, recentCheckpoints: 3, pathWhole: 12,
} as const

/**
 * The largest `PUT …/authoring/learnings/:id/syllabus` body: every module and lecture of the largest learning, each
 * an id and a revision of at most `syllabusEntryBytes` with the list around it.
 */
const syllabusEntryBytes = 96
export const syllabusBodyBytes = (learningLimits.modules + learningLimits.lectures) * syllabusEntryBytes

/**
 * A cited section as a learning's overview lists it, without its text, which its reader and document viewer read with
 * the material: a learning cites up to `learningLimits.references` sections.
 */
export interface LearningMaterial extends Omit<MaterialSection, 'text' | 'format'> {
  materialId: string
  revision: number
  title: string
  edition: string
  sourceUrl: string
  /** The material's original, which a document viewer shows at the section's page (`viewerPage`). */
  file: MaterialFile | null
  viewerPage: number
}

export interface LearningInput {
  title: string
  description: string
  /** The sections the whole learning draws on; chats about the learning or a learner's board use them. */
  references: MaterialReference[]
}

export interface LearningSummary {
  id: string
  collectionId: string
  collectionTitle: string
  title: string
  description: string
  /** Whether the signed-in account created this learning for itself. */
  owned: boolean
}

/** A learning as a member's list shows it, with how many lectures open for them and how many they finished. */
export interface StudiedLearning extends LearningSummary {
  lectures: number
  completed: number
}

/** A module's editable details. Its place in the syllabus is the server's: a new module comes last (see `SyllabusOrder`). */
export interface ModuleInput {
  title: string
  description: string
}

export interface ModuleSummary {
  id: string
  learningId: string
  title: string
  /** Its place among the learning's modules, from 1. */
  position: number
  revision: number
}

/** A lecture's editable details. Its module and place are the server's: a new lecture comes last in its module. */
export interface LectureInput {
  title: string
  objectives: string
  references: MaterialReference[]
  /** Questions of one release of the collection's practice sets that check the lecture; the lecture keeps that release. */
  practice: (SetRelease & { questionIds: string[] }) | null
  /**
   * Whether a staff learning lists the lecture before it is published: learners who see its module find its title in the
   * syllabus as coming soon and cannot open it. Absent means not listed; a save of the details replaces it like the rest.
   */
  announced?: boolean
}

export interface LectureSummary {
  id: string
  learningId: string
  moduleId: string
  title: string
  /** Its place among its module's lectures, from 1. */
  position: number
  revision: number
}

/** A learner's board inside a learning. */
export interface LearningBoardSummary {
  id: string
  title: string
  goal: string
  detailsRevision: number
}

/**
 * A learner's board with the learning it belongs to. A lecture's board (`lectureId`) takes the lecture's title and has no
 * goal; it is not renamed or deleted on its own, and goes with its lecture. A Mistake board (`mistakes`) is one of the
 * learner's own, laid out from their open mistakes in the learning when they made it.
 */
export interface LearningBoard extends LearningBoardSummary {
  learningId: string
  learningTitle: string
  lectureId: string | null
  mistakes: boolean
}

/** A practice attempt a lecture's checkpoint started. */
export interface LectureAttempt {
  id: string
  lectureId: string
  status: 'in_progress' | 'completed'
  answered: number
  correct: number
  questionCount: number
  updatedAt: number
}

/**
 * One of the learner's open mistakes in a learning (`GET …/learnings/:id/mistakes`), in syllabus order: a question stop
 * of a lecture's lesson or a question of its checkpoint, as the lecture asks it now, with the learner's latest answer to
 * it. A question several checkpoints ask is listed once, at the first. `key` (the item with its key) and the tutor's
 * judgement of a written answer (`aiFeedback`) come only with `practice.answers`.
 */
export interface LearningMistake {
  lecture: { id: string; title: string }
  source: 'lesson' | 'checkpoint'
  question: LearnerQuestion
  response: ItemResponse
  answeredAt: number
  key: Item | null
  aiFeedback?: string
}

/** What a learner sees of one learning: its syllabus and progress, and what they added to it. */
export interface LearningOverview extends LearningSummary {
  /** Whether it is its course's only path, whose page is then the course's. */
  alone: boolean
  revision: number
  modules: (ModuleSummary & { description: string })[]
  /** Each lecture with the learner's progress: `started` once they have a saved place in it, `completed` once they reached its end. */
  lectures: (LectureSummary & { completed: boolean; started: boolean })[]
  /**
   * The learning's paid content, when the learner reads it through its collection's free preview: the published modules
   * the preview leaves out, with their lectures, which the learner sees in the outline but cannot open. Null otherwise.
   */
  paid: (PaidContent & { modules: (ModuleSummary & { description: string })[]; lectures: LectureSummary[] }) | null
  /**
   * The lectures announced but not published yet (`LectureInput.announced`) in the modules the learner sees, free or paid:
   * their titles and places as their drafts have them, listed as coming soon, which the learner cannot open.
   */
  upcoming: LectureSummary[]
  /** The sections the learning cites that the learner can read. */
  sections: LearningMaterial[]
  boards: LearningBoardSummary[]
  /** The learner's own materials in the learning. */
  materials: OwnMaterial[]
  /** How many open mistakes the learner has in the learning. */
  mistakes: number
  /** The learner's checkpoint attempts in the learning, newest first: at most `learningLimits.checkpointAttempts`. */
  attempts: LectureAttempt[]
  /** What the member can do here: open its editor, keep boards and materials of their own in it, and ask its tutor. */
  can: { edit: boolean; keepWork: boolean; ask: boolean }
}

export interface LearningLecture extends Omit<LectureInput, 'references' | 'practice'>, LectureSummary {
  practice: (SetRelease & { title: string }) | null
  /** The published lesson the lecture teaches, as learners get it: its questions without their keys. */
  lesson: LearnerLesson
  /** The published lesson's prepared narration; null when the site has no speech provider or none is prepared. */
  narration: LessonNarration | null
}

export interface TutorGuideDraft extends Standing {
  instructions: string
  revision: number
  publishedRevision: number | null
}

/** Where a part of a learning stands with what learners see, and who changed it last (nobody recorded in a member's own learning). */
type Standing = Pick<Authoring, 'state' | 'changed'>

export interface LearningDraft extends LearningInput, Standing {
  id: string
  collectionId: string
  owned: boolean
  revision: number
  publishedRevision: number | null
  /**
   * Whether the author may delete it now: an own learning at any time; a staff module or lecture while neither it nor any
   * lecture in it is published, and a staff learning while it is not published.
   */
  removable: boolean
}

/** A module in the editor's syllabus with its editable details, as every module write returns it. */
export interface AuthoredModule extends ModuleSummary, ModuleInput, Standing {
  publishedRevision: number | null
  removable: boolean
}

/** A lecture in the editor's syllabus, as every lecture write returns it. */
export interface AuthoredLecture extends LectureSummary, LectureInput, Standing {
  /** How many pages its draft lesson has. */
  pages: number
  publishedRevision: number | null
  removable: boolean
}

/** What a lecture save returns: the lecture, and every module of its learning. */
export interface LectureChange {
  lecture: AuthoredLecture
  modules: AuthoredModule[]
}

/**
 * `PUT …/authoring/learnings/:id/syllabus`: every module of the learning in order, each with every lecture that
 * is to sit in it in order, at the revisions the author read. The server numbers them, moves lectures between modules,
 * and answers with the whole syllabus (`SyllabusChange`); a list that leaves out or adds an item, or names a stale
 * revision, changes nothing.
 */
export interface SyllabusOrder {
  modules: { id: string; revision: number; lectures: { id: string; revision: number }[] }[]
}

export interface SyllabusChange {
  modules: AuthoredModule[]
  lectures: AuthoredLecture[]
}

/**
 * A lecture draft as its editor works on it, made from its read (`LectureDraftRead`) and the rest of its lesson's pages
 * (`DraftLessonPages`).
 */
export interface LectureDraft extends AuthoredLecture {
  /** The lesson the lecture teaches; a lecture is published only with one. */
  lesson: LessonDocument | null
  /** The draft lesson's narration prepared so far; null when none is (or the site has no speech provider). */
  narration: LessonNarration | null
}

/**
 * A page of a draft lesson's pages as its author reads them, in order, at the draft revision `revision`: at most
 * `pageLimits.lessonPages` pages, fewer once they hold `pageLimits.lessonBytes` (at least one; none without a lesson),
 * with the prepared narration of their steps (null when none is). `nextCursor` continues the lesson
 * (`GET …/authoring/lectures/:id/lesson?cursor=`), null on its last page.
 */
export interface DraftLessonPages {
  revision: number
  pages: LessonDocument['pages']
  narration: LessonNarration | null
  nextCursor: string | null
}

/**
 * `GET …/authoring/lectures/:id` as it answers: the lecture draft with its lesson's header (null until it has a
 * lesson) and the first page of its pages. The editor reads the rest of the pages and makes the `LectureDraft` it edits.
 */
export interface LectureDraftRead {
  lecture: AuthoredLecture & { lesson: LessonHeader | null }
  lesson: DraftLessonPages
}

/**
 * `PUT …/authoring/learnings/:id/publication`: the parts of a staff learning that go live together or not at all, each by the
 * revision the author read; the guide is named by its learning's id.
 */
export const learningPublicationInput = z.strictObject({
  items: z.array(z.strictObject({ kind: z.enum(['learning', 'module', 'lecture', 'guide']), id: z.uuid(), revision: z.int().min(0) })).min(1)
    .refine(items => new Set(items.map(item => item.kind + item.id)).size === items.length),
})
export type PublishedPart = z.infer<typeof learningPublicationInput>['items'][number]

/** What publishing or withdrawing parts of a learning returns: every part as its editor lists it. */
export type PublishedLearning = Pick<LearningWorkspace, 'learning' | 'modules' | 'lectures' | 'guide'>

/**
 * `PUT …/authoring/lectures/:id/lesson` saves pages of the draft lesson at the revision the author read and answers
 * the lecture's new revision with what the checks find in the pages it wrote.
 */
export interface LessonChange {
  revision: number
  problems: LessonProblem[]
}

/**
 * `GET …/authoring/lectures/:id/checks`: what the checks find in a page of the draft lesson's pages at `revision`.
 * `nextCursor` goes on to the next pages, as the lesson's own read does, null on the last.
 */
export interface LessonChecks {
  revision: number
  problems: LessonProblem[]
  nextCursor: string | null
}

/** `GET /lesson-view`: the page of a draft the site's browser takes a picture of, from storyboard frame `from` (`mcp/lesson-view.ts`). */
export interface LessonViewRead {
  lesson: LessonDocument
  from: number
}

/**
 * `POST …/authoring/lectures/:id/narration`: the narration of the draft lesson at `revision` once one round of the
 * clips it lacked is synthesized (at most `narrationLimits.clipsPerRequest`), and how many clips it still lacks
 * (`remaining`), which the next round prepares. Each clip is served at `…/authoring/lectures/:id/narration/:clip`.
 */
export interface PreparedNarration {
  revision: number
  narration: LessonNarration | null
  remaining: number
}

/**
 * Files authors add to a lecture's lesson, images and animations, each a stored file. A lecture holds any number: files its
 * draft and publication no longer show are swept. Those in a learner's own learning count toward the learner's stored files
 * (`LearnerQuotas.fileBytes`). An image the site generates for its author is drawn from a prompt of at most
 * `promptChars`.
 */
export const lectureImageLimits = { promptChars: 600 } as const

/** A learning in its collection's list of learnings, for staff, with how many lectures it has and how many learners see. */
export interface ManagedLearning extends Authoring {
  id: string
  title: string
  revision: number
  publishedRevision: number | null
  lectures: number
  publishedLectures: number
}

/**
 * Everything the editor of one learning needs. Materials and practice sets are those of the learning's own collection,
 * the pool its lectures draw on; the practice sets are their latest releases.
 */
export interface LearningWorkspace {
  learning: LearningDraft
  modules: AuthoredModule[]
  lectures: AuthoredLecture[]
  /**
   * The published materials of the learning's collection, at their published revision; the editor lists a material's
   * sections in pages (`MaterialSectionPage`) as the author chooses one to cite.
   */
  materials: { id: string; revision: number; title: string; edition: string; file: MaterialFile | null }[]
  /** The sections the learning and its lectures cite in their drafts, each with its locator, while its revision is published. */
  cited: (MaterialReference & { locator: string })[]
  practiceSets: (SetRelease & { title: string })[]
  guide: TutorGuideDraft | null
  /**
   * What the author may do: edit drafts; publish and withdraw (staff with publishing rights; a learner's own learning is
   * live as saved); prepare lecture narration with the site's speech provider (staff editors, or the owner with
   * read-aloud granted); and preview the guide with the tutor.
   */
  can: { edit: boolean; publish: boolean; narrate: boolean; previewGuide: boolean }
}

/**
 * A page of the sections of a published material of a learning's collection, as its editor lists them to cite one
 * (`GET …/authoring/learnings/:id/materials/:materialId/revisions/:revision/sections?cursor=`): their ids and
 * locators in order, `pageLimits.materialSections` at a time; `nextCursor` is null on the last page.
 */
export type MaterialSectionPage = ItemPage<Omit<MaterialSection, 'text' | 'format'>>

/**
 * A page of the questions of a practice set release in a learning's collection, in order, as a lecture's checkpoint picker
 * lists them (`GET …/authoring/learnings/:id/questions?set=&version=&cursor=`): at most
 * `pageLimits.releaseQuestions`, fewer once the page holds `pageLimits.releaseQuestionBytes` of prompts (at least one);
 * `nextCursor` is null on the last page.
 */
export type ReleaseQuestionPage = ItemPage<{ id: string; prompt: string }>

/** A collection the account can create a learning of its own from. */
export interface LearningCollection {
  id: string
  title: string
}

/**
 * `GET …/home?today=`: what a member's home opens with. `resume` is the lecture they were last in and how many of its steps
 * are on their board, the next one when they finished it, or the first of a course of theirs before they start any; null
 * when none is left. `given` are the courses given to them that they have not begun, and `courses` the others on their Home,
 * last used first; `total` counts all of these. `waiting` is what else there is to do: the exam under way, exams not yet
 * taken, and where their most recent open mistakes are, each at most `homeLimits` long.
 */
export interface LearnerHome {
  resume: { learning: LearningPlace; lecture: { id: string; title: string }; step: number; steps: number; picture: LecturePicture | null } | null
  /** The last `homeLimits.days` days, today last. */
  week: StudyDay[]
  given: GivenCourse[]
  courses: Course[]
  total: number
  subjects: SubjectCourses[]
  waiting: {
    exam: { id: string; title: string; attemptId: string; remainingMs: number } | null
    exams: { id: string; title: string; minutes: number; questionCount: number }[]
    /** Learnings and practice sets, by the most recent mistake, with how many practising them would ask. */
    mistakes: { place: { kind: 'learning' | 'set'; id: string; title: string }; count: number }[]
  }
}
/** The most of each kind that Home offers; the rest is on its own page. */
export const homeLimits = { exams: 3, mistakes: 3, days: 7 } as const

/**
 * What a learner did on one day: the lectures they were last in that day, and the questions they practised with a verdict
 * they may see. A lesson's own questions belong to its lecture.
 */
export interface StudyDay { lectures: number; answers: number; correct: number }

/**
 * A lecture's board as a picture, wherever the lecture is named: one page of its published lesson with what the learner
 * has on it. Under way it is the page they are on; otherwise the first, up to a question they have not answered.
 * `GET …/lecture-pictures?of=` answers those of the lectures it names.
 */
export interface LecturePicture { lecture: string; lesson: LearnerLesson; position: LessonPosition }
/** The pictures of as many of the lectures asked for as one answer holds; `rest` are to be asked for again. One that does not open has none. */
export interface LecturePictures { items: LecturePicture[]; rest: string[] }

/**
 * A published lecture as the browser plays it, made from its read (`LectureRead`) and the rest of its lesson's pages
 * (`LearnerLessonPages`): the lecture with its whole lesson and narration, and the learner's board on it, the board its
 * lesson's pages sit on, once the learner has one. The learner's first change creates it with the board create call
 * naming the lecture; from then on it is read and saved as any of their boards. `content` is a page of its items.
 */
export interface LecturePage {
  lecture: LearningLecture
  board: { id: string; content: BoardItemsPage } | null
  /** Where the learner left the lesson at the lecture's published revision; null when they have not started it. */
  position: LessonPosition | null
}

/**
 * A page of a published lesson's pages as a learner reads them, in order, at the published revision `revision`: at most
 * `pageLimits.lessonPages` pages, fewer once they hold `pageLimits.lessonBytes` (at least one), with the prepared
 * narration of their steps (null when the site has no speech provider or none is prepared) and the learner's answers to
 * their question stops at the revision. `nextCursor` continues the lesson (`GET …/lectures/:lectureId/lesson?cursor=`),
 * null on its last page; a page of another revision means another was published since, and the lecture is read again.
 */
export interface LearnerLessonPages {
  revision: number
  pages: LearnerLesson['pages']
  narration: LessonNarration | null
  answers: LessonPosition['answers']
  nextCursor: string | null
}

/**
 * `GET /learning/learnings/:id/lectures/:lectureId` as it answers: the lecture with its lesson's header and first page of
 * pages (`lesson`), the learner's board on it, and the step they left the lesson at (null when they have not started it).
 * The browser reads the rest of the pages and makes the `LecturePage` it plays.
 */
export interface LectureRead {
  lecture: Omit<LearningLecture, 'lesson' | 'narration'> & { lesson: Omit<LearnerLesson, 'pages'> }
  lesson: LearnerLessonPages
  /** The member's board on the lecture, once they have one. */
  board: string | null
  step: number | null
}

/**
 * Where a learner is in a lecture's lesson: how many of its steps are on their board (`step`, from 0), which
 * `PUT …/lectures/:lectureId/progress` saves with the published revision the learner read, and the question stops they
 * answered correctly at that revision (`answers`, by question id), from the answers the Worker recorded. The lesson
 * resumes there. Reaching the last step, every question stop on the way answered, completes the lecture, which stays
 * completed at that revision whatever the learner does next.
 */
export interface LessonPosition {
  step: number
  answers: Record<string, LessonAnswer>
}

/** What a learner's feedback on a lecture is about: an error in it, something unclear, its audio or captions, or a suggestion. */
export const lectureFeedbackKinds = ['error', 'unclear', 'media', 'suggestion'] as const
export type LectureFeedbackKind = typeof lectureFeedbackKinds[number]

/** Feedback bounds: a message is at most `messageChars`, and an account sends at most `perDay` in a UTC day. */
export const lectureFeedbackLimits = { messageChars: 2000, perDay: 20 } as const

/**
 * What the learner tells the site about a lecture, and where in its lesson they were: the published revision they read,
 * the page (from 1) and the step on that page (from 0, before its first step). `POST …/lectures/:lectureId/feedback`
 * sends it with the id the browser gives the draft, so a retry keeps it once.
 */
export interface LectureFeedbackInput {
  kind: LectureFeedbackKind
  message: string
  revision: number
  page: number
  step: number
}

/**
 * A learner's feedback as the site's owner reads it (`GET /manager/data/lecture-feedback`), newest first, without who
 * sent it: the lecture and its learning by their current titles, and where in the lesson the learner was.
 */
export interface LectureFeedback extends LectureFeedbackInput {
  id: string
  createdAt: number
  learning: { id: string; title: string }
  lecture: { id: string; title: string }
}
