import { z } from 'zod'
import { courseLimits, learningLimits, pageLimits, searchLimits, storyboardLimits, type MaterialPassage } from '@testready/shared'
import { idField as id, trimmedField } from '../../platform/web/request'
import { guide, guideIndex, guideTopics } from './guide'
import { viewLessonPage } from '../lesson-view'
import { acting, tool, withQuery, wrong, type AgentTool } from './tool'

const cursor = z.string().max(pageLimits.cursorChars).optional().describe('The nextCursor of the page before; omit for the first page')
const courseId = id.optional().describe('Only this course')

type Lister = (args: { course?: string; q?: string; cursor?: string }) => string | null
/** What there is to study, as whoever studies it sees it. */
const studied: Record<string, Lister> = {
  courses: ({ q, cursor: after }) => withQuery('/courses', { q, cursor: after }),
  learnings: query => withQuery('/learnings', query),
  lectures: query => withQuery('/lectures', query),
  practice_sets: query => withQuery('/practice/sets', query),
  materials: query => withQuery('/materials', query),
  own_places: ({ cursor: after }) => withQuery('/learning-places', { cursor: after }),
}
const inCourse = (kind: string): Lister => ({ course, cursor: after }) => course ? withQuery(`/collections/${course}/${kind}`, { cursor: after }) : null
/** What staff prepare, drafts included. */
const prepared: Record<string, Lister> = {
  courses: ({ cursor: after }) => withQuery('/collections', { cursor: after }),
  learnings: inCourse('learnings'), materials: inCourse('materials'), practice_sets: inCourse('practice-sets'), exams: inCourse('exams'),
}
/** Whom staff manage. */
const managed: Record<string, Lister> = {
  groups: ({ cursor: after }) => withQuery('/groups', { cursor: after }),
  people: ({ q, cursor: after }) => withQuery('/members', { q, cursor: after }),
  roles: () => '/roles',
  settings: () => '/settings',
  requests: ({ cursor: after }) => withQuery('/requests', { cursor: after }),
}
/** What someone studies, how they practise included, is theirs: an agent they connect is not let in there (`organizationRoute`). */
const inPersonAlone = ['courses', 'lectures', 'practice_sets']

const kindsOf = (lists: Record<string, Lister>, person: boolean) => Object.keys(lists).filter(kind => person || lists !== studied || !inPersonAlone.includes(kind))

/** `list`, for the `person` themself or for an agent of theirs. */
function listTool(person: boolean) {
  const lists = { study: studied, prepare: prepared, manage: managed }
  const kinds = [...new Set(Object.values(lists).flatMap(entries => kindsOf(entries, person)))] as [string, ...string[]]
  const line = (to: keyof typeof lists) => `\`${to}\`: ${kindsOf(lists[to], person).join(', ')}`
  return tool({
    name: 'list',
    description: `What there is, a page at a time, each with its id, its title and what may be done with it (\`can\`). \`to\` says for what. ${line('study')}; what the person learns from, published (own_places are the courses they can make a private learning of their own in). ${line('prepare')}; what they write, drafts included, with its \`revision\` and \`state\`; all but courses need the courseId. ${line('manage')}; people, and what they may do.`,
    input: z.strictObject({ to: z.enum(['study', 'prepare', 'manage']), what: z.enum(kinds), courseId, title: trimmedField(courseLimits.queryChars).optional().describe('Words in the title, or a person\'s name. Not for what is prepared'), cursor }),
    request({ to, what, courseId: course, title: q, cursor: after }) {
      const lister = kindsOf(lists[to], person).includes(what) ? lists[to][what] : undefined
      if (!lister) return wrong(`There are no ${what} to ${to}. ${line(to)}`)
      if (q && to === 'prepare') return wrong('What is prepared is listed whole: leave the title out')
      const path = lister({ course, q, cursor: after })
      return path ? { method: 'GET', path } : wrong('Name the courseId')
    },
  })
}

/** One thing as those who prepare or manage it read it. */
export const openers = {
  course: (it: string) => `/collections/${it}`,
  learning: (it: string) => `/authoring/learnings/${it}`,
  lecture: (it: string, after?: string) => after ? withQuery(`/authoring/lectures/${it}/lesson`, { cursor: after }) : `/authoring/lectures/${it}`,
  practice_set: (it: string, after?: string) => withQuery(`/practice-sets/${it}`, { cursor: after }),
  exam: (it: string) => `/exams/${it}`,
  material: (it: string) => `/materials/${it}`,
  group: (it: string) => `/groups/${it}`,
  person: (it: string) => `/members/${it}`,
  access: (it: string, after?: string) => withQuery(`/access/${it}`, { cursor: after }),
}

/** Finding, reading and checking, which change nothing. */
export const lookTools = (person: boolean): AgentTool[] => [
  listTool(person),
  tool({
    name: 'open', needs: ['content.read', 'learning.create', 'groups.read', 'members.read', 'access.read', 'content.audience.write'],
    description: `One thing as those who prepare or manage it see it, with the \`revision\` a save of it needs and what may be done with it (\`can\`). course: its state and counts. learning: details, syllabus of modules and lectures, the published materials to cite, the sections cited so far, the practice sets with the \`version\` a checkpoint names, and the teaching guide. lecture: its details and \`lesson\`, its pages at most ${pageLimits.lessonPages} at a time. practice_set: its questions with their answers, a page at a time. exam; material (read its text with read_material). group: members, roles, quotas. person: groups, roles, agents. access, with the id of any course, learning, lecture, group or other place: who holds which role there, who can open it, and the roles that may be given.`,
    input: z.strictObject({ kind: z.enum(Object.keys(openers) as [keyof typeof openers]), id, cursor }),
    request: ({ kind, id: it, cursor: after }) => ({ method: 'GET', path: openers[kind](it, after) }),
  }),
  tool({
    name: 'checkpoint_questions', needs: ['content.read', 'learning.create'],
    description: `The questions of a practice set's release that a lecture of the learning can take as its checkpoint, at most ${pageLimits.releaseQuestions} at a time: the setId and version are from open of the learning.`,
    input: z.strictObject({ learningId: id, setId: id, version: z.int().min(1), cursor }),
    request: ({ learningId, setId, version, cursor: after }) => ({ method: 'GET', path: withQuery(`/authoring/learnings/${learningId}/questions`, { set: setId, version: String(version), cursor: after }) }),
  }),
  tool({
    name: 'search_materials',
    description: `Searches the materials the person studies or prepares for passages that answer a question: the ${searchLimits.materialPassages} that match its words best, each with its text, the material and course it is from, its section (\`locator\`, and \`position\`, the \`from\` that read_material goes on reading at) and \`url\`, the page that opens it there, null while it is not open to learners. It finds words, not meanings: name the topic in the words the material would use, in its language, and try others when nothing fits. Answer from what it finds, cite the title and locator with the url, and say so when the materials do not answer the question.`,
    input: z.strictObject({ question: trimmedField(searchLimits.materialQueryChars).describe('The words to look for'), courseId }),
    request: ({ question, courseId: course }, _created, pages) => ({
      method: 'GET', path: withQuery('/material-passages', { question, course }),
      answer: body => ({ passages: (body as { passages: MaterialPassage[] }).passages.map(({ opens, ...passage }) => ({ ...passage, url: opens ? `${pages}/materials/${passage.material.id}?section=${passage.section.id}` : null })) }),
    }),
  }),
  tool({
    name: 'read_material',
    description: `The text of a material at a \`revision\` (from list, open or search_materials; 0 for one of the person's own): its details and its sections in order, each with its id, locator, text and the text's format, up to ${pageLimits.materialSections} sections or ${pageLimits.materialBytes} bytes. \`next\` is the \`from\` of the next page, null on the last. With \`sectionIds\` only those sections, such as the ones a lecture cites.`,
    input: z.strictObject({ materialId: id, revision: z.int().min(0), from: z.int().min(0).optional().describe('Where to read on; omit for the beginning'), sectionIds: z.array(id).min(1).max(learningLimits.sectionReads).optional() }),
    request: ({ materialId, revision, from, sectionIds }) => ({
      method: 'GET', path: withQuery(`/materials/${materialId}/revisions/${revision}`, { from: from?.toString(), sections: sectionIds?.join(',') }),
    }),
  }),
  acting({
    name: 'guide', needs: ['content.write', 'learning.create'],
    description: `How to do something well, a topic at a time. Read the one for your task before you write. Topics: ${guideIndex}.`,
    input: z.strictObject({ topic: z.enum(guideTopics) }),
    run: async ({ topic }) => ({ status: 200, body: guide(topic) }),
  }),
  tool({
    name: 'check_lesson', needs: ['content.read', 'learning.create'],
    description: 'What the checks find in a lecture\'s draft lesson, each problem with its page, step and objects and what to do about it, a page of the lesson\'s pages at a time. They are advice, and none stops a publication.',
    input: z.strictObject({ lectureId: id, cursor }),
    request: ({ lectureId, cursor: after }) => ({ method: 'GET', path: withQuery(`/authoring/lectures/${lectureId}/checks`, { cursor: after }) }),
  }),
  acting({
    name: 'view_page', needs: ['content.read', 'learning.create'], outside: true,
    description: `A picture of one page of a lecture's draft lesson as learners see it: up to ${storyboardLimits.frames} frames, each step as it ends and one that moves something also halfway through, each under its number and with its narration. A frame outlined in red has words cut off. It answers what each frame shows, \`next\` (the \`from\` of the frames after these, null after the last) and the page's \`problems\`. Look at every page you write.`,
    input: z.strictObject({
      lectureId: id, page: z.int().min(1).describe('The page\'s number in the lesson, from 1'),
      from: z.int().min(0).optional().describe('The `next` of the picture before; omit for the page\'s first frames'),
    }),
    async run({ lectureId, page, from = 0 }, { env, calls, place }) {
      const viewed = await viewLessonPage(env, calls, place, { lectureId, page, from })
      return 'refused' in viewed ? { status: 400, body: viewed.refused } : { status: 200, ...viewed }
    },
  }),
]
