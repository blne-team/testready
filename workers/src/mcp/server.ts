import { Hono } from 'hono'
import { StreamableHTTPTransport } from '@hono/mcp'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { OAuthResourceContext } from '@cloudflare/workers-oauth-provider'
import { z } from 'zod'
import {
  agentRequestLimits, courseLimits, kibibyte, learningLimits, lectureImageLimits, lottieMediaType, materialDraftInput, materialLimits, materialReference, materialSectionBatch,
  materialSectionLimits, minuteMs, narrationLimits, newId, ownMaterialInput, pageLimits, rasterImageTypes, requestBodyLimits, searchLimits, storedFileLimits,
  storyboardLimits, type MaterialPassage, type Permission,
} from '@testready/shared'
import { heldSomewhere } from '../access/access'
import { AgentConnections } from '../access/agents'
import { fail, requestBodyLimit, type Bindings } from '../platform/http'
import { idField, trimmedField } from '../platform/request'
import { digest, fromBase64, toBase64 } from '../platform/digest'
import { rasterImageContentType } from '../platform/stored-objects'
import { agentEndpoints } from '../platform/agent-endpoints'
import {
  inlineLessonAnimation, inlineLessonImage, learningCreateBody, lectureCreateBody, lectureSaveBody, lessonBody, moduleBody, lectureImageBody, syllabusBody,
} from '../learning/authoring-input'
import { agentCalls, type AgentCalls, type AgentPlace, type ApiCall, type AppFetch, type Refusal } from './app-call'
import type { AgentProps } from './consent'
import { lessonGuide, lessonGuideIndex, lessonGuideTopics } from './lesson-guide'
import { viewLessonPage } from './lesson-view'

/** A tool's API request; `answer` shapes what one that succeeded answers, such as naming the id the tool chose for what it made. */
type ToolRequest = ApiCall & { answer?: (body: unknown) => unknown }
/** A request a tool refuses to make, answered as the API answers an error. */
type ToolRefusal = { refused: Refusal }
/** What a tool answers: a body, sent as JSON unless it is text already, and a picture it may come with. */
type ToolAnswer = { status: number; body: unknown; image?: { bytes: Uint8Array<ArrayBuffer>; type: string } }
/** What a tool acts with: the deployment, the agent's place in it and the API there, and the address of the organization's pages. */
interface ToolContext { env: Bindings; calls: AgentCalls; place: AgentPlace; pages: string }
/**
 * The upload of a file an agent sent inline, as file `media` of lecture `lectureId`, as the editor uploads one: refused past
 * `maxBytes`, its kind's bound in `agentRequestLimits`.
 */
const inlineUpload = (lectureId: string, media: string, bytes: Uint8Array<ArrayBuffer>, type: string, maxBytes: number): ToolRequest | ToolRefusal =>
  bytes.byteLength > maxBytes
    ? { refused: { error: 'agent_file_too_large', maxBytes } }
    : { method: 'PUT', path: `/authoring/lectures/${lectureId}/media/${media}`, file: { bytes, type }, answer: () => ({ id: media }) }

const id = idField
const learning = { learningId: id.describe('The learning') }
/** A list's page cursor: the `nextCursor` of the page before, or none for the first page. */
const cursor = z.string().max(pageLimits.cursorChars).optional().describe('The nextCursor of the page before; omit for the first page')

const courseId = id.optional().describe('Only this course; omit for every course the person can reach')
/** `path` with the values of `query` that are given. */
function withQuery(path: string, query: Record<string, string | undefined>) {
  const given = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined)
  return given.length ? `${path}?${new URLSearchParams(given)}` : path
}

interface AgentTool {
  name: string
  /** Listed for an agent that holds any of these somewhere; left out for a tool anyone's agent may use. The API decides each use. */
  needs?: readonly Permission[]
  description: string
  input: z.ZodObject
  readOnly?: boolean
  /** The tool replaces something the agent may not have read, such as a lecture's whole lesson or a material's draft. */
  destructive?: boolean
  run: (args: Record<string, unknown>, context: ToolContext) => Promise<ToolAnswer>
}

/** A tool whose `run` is typed by its input, which the MCP server has validated before it runs. */
function acting<Input extends z.ZodObject>({ run, ...definition }: Omit<AgentTool, 'input' | 'run'> & {
  input: Input; run: (args: z.output<Input>, context: ToolContext) => Promise<ToolAnswer>
}): AgentTool {
  return { ...definition, run: (args, context) => run(args as z.output<Input>, context) }
}

/** What tools need: to see content as those who write it do, one's own learnings too, to write it, or to keep materials of one's own. */
const seesDrafts = ['content.read', 'learning.create'] as const satisfies readonly Permission[]
const writes = ['content.write', 'learning.create'] as const satisfies readonly Permission[]
const keepsMaterials = ['content.write', 'learning.view'] as const satisfies readonly Permission[]

/** A tool that makes one API request; `created` is a new id the request may use for what it creates, and `pages` where the organization's pages are. */
const tool = <Input extends z.ZodObject>({ request, ...definition }: Omit<AgentTool, 'input' | 'run'> & {
  input: Input; request: (args: z.output<Input>, created: string, pages: string) => ToolRequest | ToolRefusal
}) => acting<Input>({
  ...definition,
  async run(args, { calls, pages }) {
    const made = request(args, newId(), pages)
    if ('refused' in made) return { status: 400, body: made.refused }
    const { answer = body => body, ...call } = made
    const { status, body } = await calls.json(call)
    return { status, body: status < 400 ? answer(body) : body }
  },
} as Parameters<typeof acting<Input>>[0])

/** The request that begins saving material `materialId` at `path` with `body`, answering the material's id with the save. */
const materialSave = (path: string, materialId: string, body: unknown): ToolRequest =>
  ({ method: 'PUT', path, body, answer: save => ({ materialId, ...save as object }) })

/**
 * Each tool, whom it is for and what it does, for most one API request. Write tools send the authoring routes' own bodies, so
 * their schemas are the routes' contracts. An agent works through these alone, so what has no tool stays with people whatever
 * roles the agent holds: deleting a member, secrets and sign-in, and answering questions (design/platform/agents.md).
 */
const tools: AgentTool[] = [
  tool({
    name: 'search_materials', readOnly: true,
    description: `Searches the study materials of the person's courses for passages that answer a question: the ${searchLimits.materialPassages} that match its words best, each with its text, the material and course it is from, its section (\`locator\`, and \`position\`, the \`from\` that read_material goes on reading at) and \`url\`, the page that opens it there. It finds words, not meanings: name the topic in the words the material would use, in its language, and try others when nothing fits. Answer from what it finds, cite the title and locator with the url, and say so when the materials do not answer the question. It searches only what the person can open.`,
    input: z.object({ question: trimmedField(searchLimits.materialQueryChars).describe('The words to look for'), courseId }),
    request: ({ question, courseId: course }, _created, pages) => ({
      method: 'GET', path: withQuery('/material-passages', { question, course }),
      answer: body => ({ passages: (body as { passages: MaterialPassage[] }).passages.map(passage => ({ ...passage, url: `${pages}/materials/${passage.material.id}?section=${passage.section.id}` })) }),
    }),
  }),
  tool({
    name: 'list_materials', readOnly: true,
    description: 'The published study materials of the person\'s courses, a page at a time: each with its id and `revision`, which read_material takes, title, edition, kind (`view`), and the course it is from (`collection`, whose id is the courseId of other tools). One with `locked` is there and does not open for them. Pass a page\'s nextCursor as cursor for the next.',
    input: z.object({ courseId, title: trimmedField(courseLimits.queryChars).optional().describe('Words in the title'), cursor }),
    request: ({ courseId: course, title: q, cursor: after }) => ({ method: 'GET', path: withQuery('/materials', { course, q, cursor: after }) }),
  }),
  tool({
    name: 'list_learnings', readOnly: true,
    description: 'The learnings the person can study, their own and published ones, a page at a time. Pass a page\'s nextCursor as cursor for the next.',
    input: z.object({ courseId, cursor }),
    request: ({ courseId: course, cursor: after }) => ({ method: 'GET', path: withQuery('/learnings', { course, cursor: after }) }),
  }),
  tool({
    name: 'list_learning_places', needs: ['learning.create'], readOnly: true,
    description: 'The courses the person can make a learning of their own in, whose ids create_learning takes as collectionId, a page at a time.',
    input: z.object({ cursor }),
    request: ({ cursor: after }) => ({ method: 'GET', path: withQuery('/learning-places', { cursor: after }) }),
  }),
  tool({
    name: 'list_collections', needs: seesDrafts, readOnly: true,
    description: 'For staff: the collections (courses) whose content the person works on, published or not, a page at a time.',
    input: z.object({ cursor }),
    request: ({ cursor: after }) => ({ method: 'GET', path: withQuery('/collections', { cursor: after }) }),
  }),
  tool({
    name: 'list_collection_learnings', needs: seesDrafts, readOnly: true,
    description: 'For staff: the learnings of a collection whose content the person manages, published or not, a page at a time. Pass a page\'s nextCursor as cursor for the next.',
    input: z.object({ collectionId: id, cursor }),
    request: ({ collectionId, cursor: after }) => ({ method: 'GET', path: withQuery(`/collections/${collectionId}/learnings`, { cursor: after }) }),
  }),
  tool({
    name: 'get_learning', needs: seesDrafts, readOnly: true,
    description: 'A learning the account can author: its details, syllabus of modules and lectures, the published materials of its collection (documents and media) at their published revision, whose sections read_material reads, the sections its drafts cite (`cited`, with their locators), its practice sets and its tutor guide.',
    input: z.object(learning), request: ({ learningId }) => ({ method: 'GET', path: `/authoring/learnings/${learningId}` }),
  }),
  tool({
    name: 'read_sections', needs: seesDrafts, readOnly: true,
    description: `The text of material sections, to ground lecture content in them, each with its locator and the text's format (\`markdown\` or \`plain\`): up to ${learningLimits.sectionReads} a call. Name each by materialId, revision and sectionId from get_learning.`,
    input: z.object({ ...learning, sections: z.array(materialReference).min(1).max(learningLimits.sectionReads) }),
    request: ({ learningId, sections }) => ({ method: 'GET', path: `/authoring/learnings/${learningId}/sections?${new URLSearchParams(
      sections.map(section => ['section', `${section.materialId}:${section.revision}:${section.sectionId}`]))}` }),
  }),
  tool({
    name: 'list_questions', needs: seesDrafts, readOnly: true,
    description: `A page of the questions of one of the learning\'s practice sets, in order, for lecture checkpoints: at most ${pageLimits.releaseQuestions}. \`nextCursor\` is the \`cursor\` of the next page, null on the last.`,
    input: z.object({ ...learning, setId: id, version: z.number().int().min(1), cursor }),
    request: ({ learningId, setId, version, cursor: after }) => ({ method: 'GET', path: withQuery(`/authoring/learnings/${learningId}/questions`, { set: setId, version: String(version), cursor: after }) }),
  }),
  tool({
    name: 'get_lecture', needs: seesDrafts, readOnly: true,
    description: `A lecture draft, a page of its lesson\'s pages at a time. Without a cursor: the lecture (its details, checkpoint, revision and its lesson\'s header: \`lang\` and \`macros\`, null until a lesson is written) and \`lesson\`, the first page of its pages (at most ${pageLimits.lessonPages}) with their narration (the prepared audio clips of each step that has them). \`lesson.nextCursor\` is the \`cursor\` of the next page of pages, null on the last; each page names the draft \`revision\` it was read at, and a page of another revision means the lesson changed: read it again from the start.`,
    input: z.object({ lectureId: id, cursor }),
    request: ({ lectureId, cursor: after }) => ({
      method: 'GET', path: after ? withQuery(`/authoring/lectures/${lectureId}/lesson`, { cursor: after }) : `/authoring/lectures/${lectureId}`,
    }),
  }),
  tool({
    name: 'list_collection_materials', needs: seesDrafts, readOnly: true,
    description: 'For staff: the materials of a collection whose content the person manages, each as its draft (id, title, the draft\'s `revision` and the `publishedRevision`, null until people publish it), a page at a time. Pass a page\'s nextCursor as cursor for the next.',
    input: z.object({ collectionId: id, cursor }),
    request: ({ collectionId, cursor: after }) => ({ method: 'GET', path: withQuery(`/collections/${collectionId}/materials`, { cursor: after }) }),
  }),
  tool({
    name: 'list_collection_practice_sets', needs: seesDrafts, readOnly: true,
    description: 'For staff: the practice sets of a collection whose content the person manages, whose ids a material\'s practiceSetIds may name, a page at a time.',
    input: z.object({ collectionId: id, cursor }),
    request: ({ collectionId, cursor: after }) => ({ method: 'GET', path: withQuery(`/collections/${collectionId}/practice-sets`, { cursor: after }) }),
  }),
  tool({
    name: 'read_material', readOnly: true,
    description: `A material at a revision: its details (title, edition, sourceUrl, practiceSetIds and its original \`file\`, or null) and a page of its sections in order, each with its id, locator, text and the text's format (\`markdown\` or \`plain\`), up to ${pageLimits.materialSections} sections within ${pageLimits.materialBytes} bytes of UTF-8 text and locators (at least one section when available). \`next\` is the \`from\` of the next page, null on the last. It reads a published study material at the revision search_materials, list_materials or get_learning gave, a collection material's draft for its staff at the revision list_collection_materials gave, and a material of the account's own at revision 0.`,
    input: z.object({ materialId: id, revision: z.int().min(0), from: z.int().min(0).optional().describe('The `next` of the page before; omit for the first page') }),
    request: ({ materialId, revision, from }) => ({
      method: 'GET', path: withQuery(`/materials/${materialId}/revisions/${revision}`, { from: from?.toString() }),
    }),
  }),
  tool({
    name: 'create_learning', needs: writes,
    description: 'Proposes a new learning on a collection. `owned` true makes it the account\'s own private learning, live to it as saved; false makes a draft for the collection\'s staff to review and publish, which needs content rights on the collection. Returns the learning.',
    input: learningCreateBody.omit({ revision: true }),
    request: (input, created) => ({ method: 'PUT', path: `/authoring/learnings/${created}`, body: { ...input, revision: null } }),
  }),
  tool({
    name: 'save_module', needs: writes,
    description: 'Creates a module, last in a learning\'s syllabus (revision null and no moduleId), or saves one\'s title and description at the revision get_learning gave. Returns the module.',
    input: moduleBody.extend({ moduleId: id.optional() }),
    request: ({ moduleId, ...module }, created) => ({ method: 'PUT', path: `/authoring/modules/${moduleId ?? created}`, body: module }),
  }),
  tool({
    name: 'create_lecture', needs: writes,
    description: 'Creates a lecture, last in a module of the learning: title, objectives as observable actions, cited sections and a checkpoint of questions from one practice set. Returns the lecture.',
    input: lectureCreateBody.omit({ revision: true }),
    request: (lecture, created) => ({ method: 'PUT', path: `/authoring/lectures/${created}`, body: { ...lecture, revision: null } }),
  }),
  tool({
    name: 'save_lecture', needs: writes,
    description: 'Saves a lecture\'s details at the revision get_lecture or get_learning gave: title, objectives as observable actions, cited sections and a checkpoint of questions from one practice set. It stays in its module and place (order_syllabus moves it) and keeps its lesson. Returns the lecture with its new revision.',
    input: lectureSaveBody.extend({ lectureId: id }),
    request: ({ lectureId, ...lecture }) => ({ method: 'PUT', path: `/authoring/lectures/${lectureId}`, body: lecture }),
  }),
  tool({
    name: 'order_syllabus', needs: writes,
    description: 'Orders a learning\'s syllabus: every module in order, each with every lecture that is to sit in it in order, at the revisions get_learning gave. Moves lectures between modules. Leaving out or adding an item, or a stale revision, changes nothing. Returns the modules and lectures with their new places and revisions.',
    input: z.strictObject({ ...learning, ...syllabusBody.shape }),
    request: ({ learningId, modules }) => ({ method: 'PUT', path: `/authoring/learnings/${learningId}/syllabus`, body: { modules } }),
  }),
  tool({
    name: 'write_lesson', needs: writes, destructive: true,
    description: `Saves the lecture's draft lesson at the revision from get_lecture, a batch of pages at a time. Read lesson_guide before you write: it says how to work, what makes a lesson teach, and the format. Send the lesson's \`lang\` and optional \`macros\`, \`order\` (the id of every page the lesson holds after this save, in order; a page left out is deleted) and \`pages\` (the pages this save writes, each named in \`order\`, new or replacing the page of its id; pages saved before and still in \`order\` are kept). The lesson teaches under the lecture's title and has none of its own. One call carries at most ${Math.floor(requestBodyLimits.lesson / kibibyte)} KiB of JSON (larger is refused as lesson_too_large with maxBytes), so write a page or a few in a call, each with the revision the previous one returned and an \`order\` of the pages written so far. In a learning of the account's own, its pages count toward the account's text quota (refused past it as text_storage_limit with the limit and the bytes used). A page the schema refuses comes back with the path of each problem, and nothing is saved. A save returns the lecture's new revision and \`problems\`, what the checks find in the pages it wrote: fix them, then look at the page with view_page.`,
    input: lessonBody.extend({ lectureId: id }),
    request: ({ lectureId, ...lesson }) => ({ method: 'PUT', path: `/authoring/lectures/${lectureId}/lesson`, body: lesson }),
  }),
  acting({
    name: 'lesson_guide', needs: writes, readOnly: true,
    description: `How to write a lesson that teaches and looks right, a topic at a time. Topics: ${lessonGuideIndex}.`,
    input: z.object({ topic: z.enum(lessonGuideTopics).optional().describe('start when omitted') }),
    run: async ({ topic = 'start' }) => ({ status: 200, body: lessonGuide(topic) }),
  }),
  tool({
    name: 'check_lesson', needs: seesDrafts, readOnly: true,
    description: 'What the checks find in a lecture\'s draft lesson, each problem with its page, step and objects and what to do about it, a page of the lesson\'s pages at a time: pass a page\'s nextCursor as cursor for the next. They are advice, and none stops a publication.',
    input: z.object({ lectureId: id, cursor }),
    request: ({ lectureId, cursor: after }) => ({
      method: 'GET', path: withQuery(`/authoring/lectures/${lectureId}/checks`, { cursor: after }),
    }),
  }),
  acting({
    name: 'view_page', needs: seesDrafts, readOnly: true,
    description: `A picture of one page of a lecture's draft lesson as learners see it: up to ${storyboardLimits.frames} frames, each step as it ends and one that moves something also halfway through, each under its number and with its narration. A frame outlined in red has words cut off. It answers what each frame shows, \`next\` (the \`from\` of the frames after these, null after the last) and the page's \`problems\`. Look at every page you write. The site can take only one picture every few seconds: on rate_limited, wait ten seconds. A site without a browser refuses it as lesson_view_unavailable; then a person looks at the storyboard in the lecture editor.`,
    input: z.object({
      lectureId: id, page: z.int().min(1).describe('The page\'s number in the lesson, from 1'),
      from: z.int().min(0).optional().describe('The `next` of the picture before; omit for the page\'s first frames'),
    }),
    async run({ lectureId, page, from = 0 }, { env, calls, place }) {
      const viewed = await viewLessonPage(env, calls, place, { lectureId, page, from })
      return 'refused' in viewed ? { status: 400, body: viewed.refused } : { status: 200, ...viewed }
    },
  }),
  tool({
    name: 'save_material', needs: writes, destructive: true,
    description: `Begins saving a collection's material as a draft for the collection's staff to review and publish, which needs content rights on the collection; its sections follow with write_material_sections. A new material has no materialId and revision null; an existing draft is saved at the revision list_collection_materials gave (a stale one changes nothing and is refused as management_conflict), and its save replaces the draft's details and all its sections. Details: \`title\` (up to ${materialLimits.title} characters), \`edition\` (up to ${materialLimits.edition}, or empty), \`sourceUrl\` (the https address the source is published at, up to ${materialLimits.url} characters, or empty), \`practiceSetIds\` (distinct practice sets from list_collection_practice_sets the material supports, which their questions' tutor then draws on) and \`file\`: null for a material of text alone, or the id of an existing draft's original from read_material to keep it (people upload originals in the editor). Answers materialId, the \`revision\` being saved and the \`save\` token. The draft changes only when the last batch is written; until then it reads as before, and beginning again replaces an unfinished save. To change only an existing draft's details, send \`keepSections\` true with its title and edition unchanged (they are part of every section's search terms): its sections stay as they are, and the save completes at once, answering the material.`,
    input: materialDraftInput.extend({ materialId: id.optional() }),
    request: ({ materialId, ...draft }, created) => materialSave(`/materials/${materialId ?? created}`, materialId ?? created, draft),
  }),
  tool({
    name: 'add_own_material', needs: keepsMaterials,
    description: `Begins adding a material of the account's own to a learning it studies, private to it, which its tutor reads and cites there: its \`title\` (up to ${materialLimits.title} characters); its sections follow with write_material_sections and the learningId. Answers materialId, its \`revision\` (0) and the \`save\` token. An own material is added once, when its last batch is written, and never changes; beginning again with its materialId before then starts the save over. An own material's text counts toward the account's text quota; a batch past it is refused as text_storage_limit with the limit and the bytes used.`,
    input: z.object({ ...learning, materialId: id.optional(), title: ownMaterialInput.shape.title }),
    request: ({ learningId, materialId, title }, created) =>
      materialSave(`/learnings/${learningId}/materials/${materialId ?? created}`, materialId ?? created, { title, file: null }),
  }),
  tool({
    name: 'write_material_sections', needs: keepsMaterials,
    description: `Writes a batch of the sections of a save that save_material or add_own_material began (with the learningId for an own material). Send every section of the material in order, in batches of at most ${materialSectionLimits.batchSections} sections and ${materialSectionLimits.batchChars} characters of text: \`save\` the save token, \`from\` the number of sections written so far (0 first, then each answer's \`written\`), the \`sections\`, and \`last\` true on the final batch, which completes the save and answers the material. Each section has an \`id\` (a new UUID, unique in the material, which citations name), a \`locator\` saying where it is in the source, such as "Chapter 2, §3" or "p. 14" (up to ${materialLimits.locator} characters), its \`text\` (at most one batch of text: split a longer section at paragraph ends into parts that keep its locator) and the text's \`format\`: \`markdown\` when it is Markdown, with tables as Markdown tables and equations as $…$ or $$…$$ LaTeX, which readers see rendered, or \`plain\` for text shown as written; only a material with an original names a section's PDF \`page\` or its \`start\` in a recording, in milliseconds. During an unfinished save, an identical non-final batch can be sent again and returns the number of sections written. A replay with changed boundaries or section fields, a batch out of order, or a batch for a replaced or completed save is refused as material_save_changed. Begin the save again if needed. Sections past the limits are refused as material_section_too_long or material_batch_too_large. A save not completed within ${storedFileLimits.claimMs / minuteMs} minutes is dropped.`,
    input: materialSectionBatch.extend({ materialId: id, learningId: id.optional().describe('The learning of an own material; omit for a collection\'s') }),
    request: ({ materialId, learningId, ...batch }) => ({
      method: 'PUT', path: `${learningId ? `/learnings/${learningId}/materials` : '/materials'}/${materialId}/sections`, body: batch,
    }),
  }),
  tool({
    name: 'upload_lesson_image', needs: writes,
    description: `Uploads an image the author has, such as a diagram or a figure they may use, to a lecture's lesson: the image file's bytes in base64, a ${rasterImageTypes.map(type => type.toUpperCase()).join(', ')} image of at most ${agentRequestLimits.imageBytes} bytes (a larger one is refused as agent_file_too_large; people upload larger images in the lecture editor). Use the returned id as the media of an image object, with alt text describing it, and write it into the lesson within ${storedFileLimits.claimMs / minuteMs} minutes, or it is dropped. Bytes of another format are refused as invalid_request, and an image in a learning of the account's own counts toward its file quota, refused past it as file_storage_limit with the limit and the bytes used.`,
    input: inlineLessonImage,
    request: ({ lectureId, image }, created) => {
      const bytes = fromBase64(image)
      const type = rasterImageContentType(bytes)
      return type ? inlineUpload(lectureId, created, bytes, type, agentRequestLimits.imageBytes) : { refused: { error: 'invalid_request' } }
    },
  }),
  tool({
    name: 'upload_lesson_animation', needs: writes,
    description: `Uploads a Lottie animation the author has (Bodymovin JSON, as After Effects, Figma plugins and LottieFiles export it) to a lecture's lesson, its JSON as an object of at most ${agentRequestLimits.animationBytes} bytes serialized (a larger one is refused as agent_file_too_large; people upload larger animations in the lecture editor). Its images must be embedded as data URIs and its fonts must name no file. Use the returned id as the media of an animation object in a figure region, with alt text describing what it shows, and write it into the lesson within ${storedFileLimits.claimMs / minuteMs} minutes, or it is dropped. A cue or a control binding on the object's \`value\` track (0 its first frame, 1 its last) plays or scrubs it with the lesson; without one it plays at its own speed, once, or again and again with \`loop: true\`. An animation in a learning of the account's own counts toward its file quota, refused past it as file_storage_limit with the limit and the bytes used.`,
    input: inlineLessonAnimation,
    request: ({ lectureId, animation }, created) =>
      inlineUpload(lectureId, created, new TextEncoder().encode(JSON.stringify(animation)) as Uint8Array<ArrayBuffer>, lottieMediaType, agentRequestLimits.animationBytes),
  }),
  tool({
    name: 'generate_lesson_image', needs: writes,
    description: `Generates an image for the lecture\'s lesson from a drawing prompt of at most ${lectureImageLimits.promptChars} characters, with the site\'s image provider, for an account granted image generation. Use the returned id as the media of an image object, with meaningful alt text, and write it into the lesson within ${storedFileLimits.claimMs / minuteMs} minutes, or it is dropped. An image in a learning of the account\'s own counts toward its file quota, refused past it as file_storage_limit with the limit and the bytes used.`,
    input: lectureImageBody.extend({ lectureId: id }),
    request: ({ lectureId, ...image }) => ({ method: 'POST', path: `/authoring/lectures/${lectureId}/media`, body: image }),
  }),
  tool({
    name: 'prepare_narration', needs: writes,
    description: `Prepares the spoken narration of a lecture\'s draft lesson with the site\'s speech provider, one round at a time: each call synthesizes at most ${narrationLimits.clipsPerRequest} of the clips not yet voiced, once, in the lesson\'s language (a long narration is said in several clips), and returns the draft revision, the narration map from step id to its clips in order, and \`remaining\`, the clips still to prepare. Call it after the lesson is final, and again until remaining is 0; a lecture is published only with every clip prepared.`,
    input: z.object({ lectureId: id }),
    request: ({ lectureId }) => ({ method: 'POST', path: `/authoring/lectures/${lectureId}/narration` }),
  }),
]

/** One MCP server per request: the tools an agent that holds the permissions `held` can use. */
function agentServer(context: ToolContext, held: readonly Permission[]) {
  const server = new McpServer({ name: 'TestReady', version: '1.0.0' }, {
    instructions: 'TestReady is a place to learn any subject. A course (a collection) holds study materials and question banks; its learnings turn them into a syllabus of modules and lectures, each taught by a lesson: a board its author builds up in steps with narration. You act for one person in one organization, in the roles they gave you there, and reach nothing they cannot. What is refused as not_allowed or not_found may be outside your roles: say so, and they can change them in Settings. The study materials are the source to answer and write from: find passages with search_materials, read on with read_material, and cite where each answer comes from. While the person has a timed exam running every tool answers agents_paused: tell them, and wait. To write a lesson, start with lesson_guide, look at each page with view_page, and leave publishing to people.',
  })
  for (const tool of tools) {
    if (tool.needs && !tool.needs.some(permission => held.includes(permission))) continue
    server.registerTool(tool.name, {
      description: tool.description, inputSchema: tool.input,
      annotations: { readOnlyHint: !!tool.readOnly, destructiveHint: !!tool.destructive, openWorldHint: false },
    }, async (args: Record<string, unknown>) => {
      const { status, body, image } = await tool.run(args, context)
      return {
        isError: status >= 400,
        content: [
          { type: 'text' as const, text: typeof body === 'string' ? body : JSON.stringify(body) },
          ...image ? [{ type: 'image' as const, data: toBase64(image.bytes), mimeType: image.type }] : [],
        ],
      }
    })
  }
  return server
}

/**
 * The MCP endpoint, behind the OAuth library: each request carries a verified token whose props name the agent's session.
 * A token outlives a session that ended, so the session is checked first and an ended one is refused as an invalid token,
 * the OAuth answer that makes the client connect again. Tools reach the app in-process with that session, so they meet
 * exactly the authorization, validation and audit of the web app: the agent's roles limit what it may do there.
 */
export function mcpHandler(app: AppFetch) {
  const mcp = new Hono<{ Bindings: Bindings }>()
  mcp.all(agentEndpoints.mcp, requestBodyLimit(agentRequestLimits.requestBytes, 'agent_request_too_large'), async c => {
    const ctx = c.executionCtx as OAuthResourceContext<AgentProps>
    const session = ctx.props.sessionToken
    const acting = await digest(session)
    const agent = await new AgentConnections(c.env.DB).acting(acting)
    if (!agent) {
      const metadata = `${c.env.APP_ORIGIN}${agentEndpoints.discovery.protectedResource}${agentEndpoints.mcp}`
      // RFC 6750's error vocabulary, as the library answers other invalid tokens.
      c.header('WWW-Authenticate', `Bearer realm="OAuth", error="invalid_token", error_description="The agent's session ended", resource_metadata="${metadata}"`)
      return fail(c, 'invalid_token', 401, { error_description: 'The agent was disconnected or its session ended.' })
    }
    const place = { organization: agent.organization, session }
    const held = await heldSomewhere({ db: c.env.DB, organization: agent.organization, session: acting })
    const transport = new StreamableHTTPTransport()
    await agentServer({ env: c.env, calls: agentCalls(app, c.env, ctx, place), place, pages: `${c.env.APP_ORIGIN}/#/o/${agent.slug}` }, held).connect(transport)
    return transport.handleRequest(c)
  })
  return { fetch: mcp.fetch }
}
