import { Hono } from 'hono'
import { StreamableHTTPTransport } from '@hono/mcp'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { OAuthResourceContext } from '@cloudflare/workers-oauth-provider'
import { z } from 'zod'
import {
  agentRequestLimits, boardColors, boardComponents, boardObjectKinds, boxedKind, lottieMediaType, rasterImageTypes, boardMarks, boardObjectLimits, itemLimits, learningLimits, lectureImageLimits, materialDraftInput, materialLimits, materialReference,
  kibibyte, materialSectionBatch, materialSectionLimits, minuteMs, narrationLimits, newId, ownMaterialInput, pageLimits, plotFunctions, plotLimits, requestBodyLimits,
  storedFileLimits, type AgentAccess, type HostedErrorCode,
} from '@testready/shared'
import { fail, requestBodyLimit, type Bindings } from '../platform/http'
import { idField } from '../platform/request'
import { digest, fromBase64 } from '../platform/digest'
import { rasterImageContentType } from '../platform/stored-objects'
import { agentMay } from '../platform/authorization'
import { AGENT_SESSION_HEADER, agentEndpoints } from '../platform/agent-endpoints'
import { IdentityRepository } from '../platform/identity'
import { apiBase } from '../platform/auth-endpoints'
import {
  inlineLessonAnimation, inlineLessonImage, learningCreateBody, lectureCreateBody, lectureSaveBody, lessonBody, moduleBody, lectureImageBody, syllabusBody,
} from '../learning/authoring-input'
import { motionInstructions } from '../tutor/lesson-instructions'
import type { AgentProps } from './consent'

/** The application Worker's own API, which every tool calls in-process with the agent's session. */
type AppFetch = (request: Request, env: Bindings, ctx: ExecutionContext) => Response | Promise<Response>
/**
 * An API request a tool makes: with a JSON `body`, or with a `file`'s bytes and media type as the browser uploads them.
 * `answer` shapes what a request that succeeded answers, such as naming the id the tool chose for what it made.
 */
type ApiCall = {
  method: 'GET' | 'POST' | 'PUT'; path: string; body?: unknown; file?: { bytes: Uint8Array<ArrayBuffer>; type: string }
  answer?: (body: unknown) => unknown
}
/** A request a tool refuses to make, answered as the API answers an error. */
type ToolRefusal = { refused: { error: HostedErrorCode } & Record<string, unknown> }
/**
 * The upload of a file an agent sent inline, as file `media` of lecture `lectureId`, as the editor uploads one: refused past
 * `maxBytes`, its kind's bound in `agentRequestLimits`.
 */
const inlineUpload = (lectureId: string, media: string, bytes: Uint8Array<ArrayBuffer>, type: string, maxBytes: number): ApiCall | ToolRefusal =>
  bytes.byteLength > maxBytes
    ? { refused: { error: 'agent_file_too_large', maxBytes } }
    : { method: 'PUT', path: `/learning/authoring/lectures/${lectureId}/media/${media}`, file: { bytes, type }, answer: () => ({ id: media }) }

const id = idField
const learning = { learningId: id.describe('The learning') }
/** A list's page cursor: the `nextCursor` of the page before, or none for the first page. */
const cursor = z.string().max(pageLimits.cursorChars).optional().describe('The nextCursor of the page before; omit for the first page')

interface AgentTool {
  name: string
  access: AgentAccess
  description: string
  input: z.ZodObject
  readOnly?: boolean
  /** The tool replaces something the agent may not have read, such as a lecture's whole lesson or a material's draft. */
  destructive?: boolean
  /** `created` is a new id the request may use for what it creates. */
  request: (args: Record<string, unknown>, created: string) => ApiCall | ToolRefusal
}

/** A tool whose request is typed by its input, which the MCP server has validated before the request is made. */
function tool<Input extends z.ZodObject>(definition: Omit<AgentTool, 'input' | 'request'> & {
  input: Input; request: (args: z.output<Input>, created: string) => ApiCall | ToolRefusal
}): AgentTool {
  return { ...definition, request: (args, created) => definition.request(args as z.output<Input>, created) }
}

/** The request that begins saving material `materialId` at `path` with `body`, answering the material's id with the save. */
const materialSave = (path: string, materialId: string, body: unknown): ApiCall =>
  ({ method: 'PUT', path, body, answer: save => ({ materialId, ...save as object }) })

/**
 * Each tool, the access it needs and the API request it makes. Write tools send the authoring routes' own bodies, so their
 * schemas are the routes' contracts. Agents read what the account can read and write drafts; nothing here publishes or
 * deletes, because only people do.
 */
const tools: AgentTool[] = [
  tool({
    name: 'list_learnings', access: 'learning:read', readOnly: true,
    description: 'The learnings the account can study (its own and published ones), a page at a time, and the first page of the collections it may create a learning of its own from. Pass a page\'s nextCursor as cursor for the next page of learnings.',
    input: z.object({ cursor }),
    request: ({ cursor: after }) => ({ method: 'GET', path: after ? `/learning/learnings?cursor=${encodeURIComponent(after)}` : '/learning' }),
  }),
  tool({
    name: 'list_collection_learnings', access: 'learning:read', readOnly: true,
    description: 'For staff: the learnings of a collection whose content the account manages, published or not, a page at a time. Pass a page\'s nextCursor as cursor for the next.',
    input: z.object({ collectionId: id, cursor }),
    request: ({ collectionId, cursor: after }) => ({
      method: 'GET', path: `/learning/authoring/collections/${collectionId}/learnings${after ? `?cursor=${encodeURIComponent(after)}` : ''}`,
    }),
  }),
  tool({
    name: 'get_learning', access: 'learning:read', readOnly: true,
    description: 'A learning the account can author: its details, syllabus of modules and lectures, the published materials of its collection (documents and media) at their published revision, whose sections read_material reads, the sections its drafts cite (`cited`, with their locators), its practice sets and its tutor guide.',
    input: z.object(learning), request: ({ learningId }) => ({ method: 'GET', path: `/learning/authoring/learnings/${learningId}` }),
  }),
  tool({
    name: 'read_sections', access: 'learning:read', readOnly: true,
    description: `The text of material sections, to ground lecture content in them, each with its locator and the text's format (\`markdown\` or \`plain\`): up to ${learningLimits.sectionReads} a call. Name each by materialId, revision and sectionId from get_learning.`,
    input: z.object({ ...learning, sections: z.array(materialReference).min(1).max(learningLimits.sectionReads) }),
    request: ({ learningId, sections }) => ({ method: 'GET', path: `/learning/authoring/learnings/${learningId}/sections?${new URLSearchParams(
      sections.map(section => ['section', `${section.materialId}:${section.revision}:${section.sectionId}`]))}` }),
  }),
  tool({
    name: 'list_questions', access: 'learning:read', readOnly: true,
    description: `A page of the questions of one of the learning\'s practice sets, in order, for lecture checkpoints: at most ${pageLimits.releaseQuestions}. \`nextCursor\` is the \`cursor\` of the next page, null on the last.`,
    input: z.object({ ...learning, slug: id, version: z.number().int().min(1), cursor: z.string().optional().describe('The `nextCursor` of the page before; omit for the first page') }),
    request: ({ learningId, slug, version, cursor }) => ({ method: 'GET', path: `/learning/authoring/learnings/${learningId}/questions?${new URLSearchParams({ slug, version: String(version), ...cursor !== undefined && { cursor } })}` }),
  }),
  tool({
    name: 'get_lecture', access: 'learning:read', readOnly: true,
    description: `A lecture draft, a page of its lesson\'s pages at a time. Without a cursor: the lecture (its details, checkpoint, revision and its lesson\'s header: \`lang\` and \`macros\`, null until a lesson is written) and \`lesson\`, the first page of its pages (at most ${pageLimits.lessonPages}) with their narration (the prepared audio clips of each step that has them). \`lesson.nextCursor\` is the \`cursor\` of the next page of pages, null on the last; each page names the draft \`revision\` it was read at, and a page of another revision means the lesson changed: read it again from the start.`,
    input: z.object({ lectureId: id, cursor }),
    request: ({ lectureId, cursor: after }) => ({
      method: 'GET', path: `/learning/authoring/lectures/${lectureId}${after ? `/lesson?cursor=${encodeURIComponent(after)}` : ''}`,
    }),
  }),
  tool({
    name: 'list_collection_materials', access: 'learning:read', readOnly: true,
    description: 'For staff: the materials of a collection whose content the account manages, each as its draft (id, title, the draft\'s `revision` and the `publishedRevision`, null until people publish it), and the practice sets in reach (slug and title) a material\'s bankSlugs may name.',
    input: z.object({ collectionId: id }),
    request: ({ collectionId }) => ({ method: 'GET', path: `/manager/collections/${collectionId}/materials` }),
  }),
  tool({
    name: 'read_material', access: 'learning:read', readOnly: true,
    description: `A material at a revision: its details (title, edition, sourceUrl, bankSlugs and its original \`file\`, or null) and a page of its sections in order, each with its id, locator, text and the text's format (\`markdown\` or \`plain\`), up to ${pageLimits.materialSections} sections within ${pageLimits.materialBytes} bytes of UTF-8 text and locators (at least one section when available). \`next\` is the \`from\` of the next page, null on the last. It reads a published material of a learning's collection at the revision get_learning gave, a collection material's draft for its staff at the revision list_collection_materials gave, and a material of the account's own at revision 0.`,
    input: z.object({ materialId: id, revision: z.int().min(0), from: z.int().min(0).optional().describe('The `next` of the page before; omit for the first page') }),
    request: ({ materialId, revision, from }) => ({
      method: 'GET', path: `/catalog/materials/${materialId}/revisions/${revision}${from === undefined ? '' : `?from=${from}`}`,
    }),
  }),
  tool({
    name: 'create_learning', access: 'learning:author',
    description: 'Proposes a new learning on a collection. `owned` true makes it the account\'s own private learning, live to it as saved; false makes a draft for the collection\'s staff to review and publish, which needs content rights on the collection. Returns the learning.',
    input: learningCreateBody.omit({ revision: true }),
    request: (input, created) => ({ method: 'PUT', path: `/learning/authoring/learnings/${created}`, body: { ...input, revision: null } }),
  }),
  tool({
    name: 'save_module', access: 'learning:author',
    description: 'Creates a module, last in a learning\'s syllabus (revision null and no moduleId), or saves one\'s title and description at the revision get_learning gave. Returns the module.',
    input: moduleBody.extend({ moduleId: id.optional() }),
    request: ({ moduleId, ...module }, created) => ({ method: 'PUT', path: `/learning/authoring/modules/${moduleId ?? created}`, body: module }),
  }),
  tool({
    name: 'create_lecture', access: 'learning:author',
    description: 'Creates a lecture, last in a module of the learning: title, objectives as observable actions, cited sections and a checkpoint of questions from one practice set. Returns the lecture.',
    input: lectureCreateBody.omit({ revision: true }),
    request: (lecture, created) => ({ method: 'PUT', path: `/learning/authoring/lectures/${created}`, body: { ...lecture, revision: null } }),
  }),
  tool({
    name: 'save_lecture', access: 'learning:author',
    description: 'Saves a lecture\'s details at the revision get_lecture or get_learning gave: title, objectives as observable actions, cited sections and a checkpoint of questions from one practice set. It stays in its module and place (order_syllabus moves it) and keeps its lesson. Returns the lecture with its new revision.',
    input: lectureSaveBody.extend({ lectureId: id }),
    request: ({ lectureId, ...lecture }) => ({ method: 'PUT', path: `/learning/authoring/lectures/${lectureId}`, body: lecture }),
  }),
  tool({
    name: 'order_syllabus', access: 'learning:author',
    description: 'Orders a learning\'s syllabus: every module in order, each with every lecture that is to sit in it in order, at the revisions get_learning gave. Moves lectures between modules. Leaving out or adding an item, or a stale revision, changes nothing. Returns the modules and lectures with their new places and revisions.',
    input: z.strictObject({ ...learning, ...syllabusBody.shape }),
    request: ({ learningId, modules }) => ({ method: 'PUT', path: `/learning/authoring/learnings/${learningId}/syllabus`, body: { modules } }),
  }),
  tool({
    name: 'write_lesson', access: 'learning:author', destructive: true,
    description: `Saves the lecture's draft lesson at the revision from get_lecture, a batch of pages at a time. A lesson is a board built up page by page. It teaches under the lecture's title and has no title of its own. Send its \`lang\` and optional \`macros\`, \`order\` (the id of every page the lesson holds after this save, in order; a page left out is deleted) and \`pages\` (the pages this save writes, each named in \`order\`, new or replacing the page of its id; pages saved before and still in \`order\` are kept). One call carries at most ${Math.floor(requestBodyLimits.lesson / kibibyte)} KiB of JSON (larger is refused as lesson_too_large with maxBytes), so write a long lesson in several calls, each with the revision the previous one returned and an \`order\` of the pages written so far; in a learning of the account's own, its pages count toward the account's text quota, a save past it refused as text_storage_limit with the limit and the bytes used. A lesson has any number of pages, shown side by side in a row; each page is one board-sized panel with its own regions (each with a \`box\` {x, y, width, height} in percent of the page), objects and steps. Objects are board objects placed on the page: each has an id unique in the whole lesson (a repeated id is refused as lesson_id_taken), a kind, and the \`region\` of its page it sits in. In a \`figure\` region every object has a \`box\` in percent of the region, so a diagram stays exact; in a \`flow\` region objects stack in order and have no box, and a region scrolls what outgrows it. Kinds: heading, text (Markdown with $math$, up to ${boardObjectLimits.textChars} characters), label (a few words), callout (Markdown with a tone), rectangle, ellipse, line and arrow (\`points\`: x, y pairs in percent of the box), path (\`d\` in the box's own 0–100 coordinates, up to ${boardObjectLimits.pathChars} characters), plot, image (\`media\`, and \`alt\` describing it, or \`decorative: true\` for an image that only decorates), animation (a Lottie file's \`media\` from upload_lesson_animation, described the same way; optional \`loop: true\`; in a figure region, where a cue or a control binding on its \`value\` track, 0 its first frame and 1 its last, plays or scrubs it, and without one it plays at its own speed) and question. A plot draws graphs on axes: \`x\` is the [from, to] range it shows and \`y\` optionally fixes the other axis, \`xLabel\` and \`yLabel\` name them, \`grid\` draws a grid, and \`graphs\` (up to ${plotLimits.graphs}) are functions \`{fn, color}\` of x (such as "x^2 - 1" or "sin(2 pi x)": numbers, x, pi, e, + - * / ^, brackets and ${plotFunctions.join(', ')}; up to ${plotLimits.expressionChars} characters) or point sets \`{points: [[x, y], ...], color, joined}\` (up to ${plotLimits.points} points); a page's functions, and one call's, hold at most ${plotLimits.saveExpressionChars} characters together (more is refused as plot_expressions_too_long). ${boardObjectKinds.filter(kind => boardComponents[kind].page && boxedKind(kind)).join(', ')} objects belong in figure regions. Colours are ${boardColors.join(', ')}. Any object may carry \`lang\` (when it differs from the lesson's), \`alt\` (up to ${boardObjectLimits.altChars} characters), and \`cites\`: up to ${boardObjectLimits.cites} sections it draws on, each {materialId, revision, sectionId} of a published material of the learning's collection from get_learning, which learners open beside the object. Steps say their narration (\`say\`, read aloud; a long narration is voiced in several clips) while their ops \`add\`, \`emphasize\` (${boardMarks.join(', ')}) or \`erase\` objects of their page by id, at a moment of what the step says when they carry \`at\`; an object is added before it is emphasized or erased. A figure can also contain an illustration with alt and svg: a viewBox with shapes, groups, text, use, and in defs the gradients, patterns, clip paths, masks, filters, markers and symbols they refer to by local url(#id) or href="#id"; no style attributes, style sheets, external or embedded files, scripts or SVG animations. ${motionInstructions('authored')} On an illustration, a step can emphasize a part by its SVG id (group, shape or text) with \`part\`, and a visual cue or binding can move it. Trace only a line, polyline or path inside it. An image on a page can name \`parts\` of what it shows (a photographed component, a detail of a slide), each {id, text naming it, shape: rectangle or ellipse, box in percent of the image itself}, which stay on their feature however the image is fitted: a part shows while a step emphasizes it (\`emphasize\` with \`part\`) or a cue or binding presents it (x, y, rotate, scale, opacity with \`part\`). Learners step through a page at their own pace, so make each step one move. Math is TeX in $…$ or $$…$$ (KaTeX, with \\ce{} for chemistry); the lesson's optional \`macros\` map defines commands for all its formulas. To point at one term of a formula, wrap it as \\htmlData{part=name}{…} and emphasize it with \`part: "name"\`; emphasize an image part the same way. A question holds one \`item\`: a \`prompt\` (Markdown), an \`interaction\`, an optional \`hint\` and an optional \`explanation\` shown once it is answered correctly. Interactions: \`{kind: "choice", multiple, options: [{id, text, correct, feedback}]}\` (${itemLimits.options.min}–${itemLimits.options.max} options; with \`multiple\` false any correct option is right, with true exactly the correct ones; true or false is a choice of two), \`{kind: "textEntry", blanks: [{accepted: [...]}]}\` (one entry per blank of the prompt, each listing the answers it accepts, matched ignoring case, width and trailing punctuation) and \`{kind: "extendedText", reference}\` (a written answer the learner's tutor judges against the reference). A step with \`ask\` naming a question of its page already on the board asks it: the lesson waits until the learner answers it correctly, and the site grades each answer; give each option its own feedback. An image object's media is an id from generate_lesson_image or upload_lesson_image, or of an image people uploaded to the lecture. Validation problems come back with the path of each; the save returns the lecture's new revision with layout warnings naming overlapping regions or objects of the pages it wrote by id, which you should fix.`,
    input: lessonBody.extend({ lectureId: id }),
    request: ({ lectureId, ...lesson }) => ({ method: 'PUT', path: `/learning/authoring/lectures/${lectureId}/lesson`, body: lesson }),
  }),
  tool({
    name: 'save_material', access: 'learning:author', destructive: true,
    description: `Begins saving a collection's material as a draft for the collection's staff to review and publish, which needs content rights on the collection; its sections follow with write_material_sections. A new material has no materialId and revision null; an existing draft is saved at the revision list_collection_materials gave (a stale one changes nothing and is refused as management_conflict), and its save replaces the draft's details and all its sections. Details: \`title\` (up to ${materialLimits.title} characters), \`edition\` (up to ${materialLimits.edition}, or empty), \`sourceUrl\` (the https address the source is published at, up to ${materialLimits.url} characters, or empty), \`bankSlugs\` (distinct practice sets from list_collection_materials the material supports, which their questions' tutor then draws on) and \`file\`: null for a material of text alone, or the id of an existing draft's original from read_material to keep it (people upload originals in the editor). Answers materialId, the \`revision\` being saved and the \`save\` token. The draft changes only when the last batch is written; until then it reads as before, and beginning again replaces an unfinished save. To change only an existing draft's details, send \`keepSections\` true with its title and edition unchanged (they are part of every section's search terms): its sections stay as they are, and the save completes at once, answering the material.`,
    input: materialDraftInput.extend({ materialId: id.optional() }),
    request: ({ materialId, ...draft }, created) => materialSave(`/manager/materials/${materialId ?? created}`, materialId ?? created, draft),
  }),
  tool({
    name: 'add_own_material', access: 'learning:author',
    description: `Begins adding a material of the account's own to a learning it studies, private to it, which its tutor reads and cites there: its \`title\` (up to ${materialLimits.title} characters); its sections follow with write_material_sections and the learningId. Answers materialId, its \`revision\` (0) and the \`save\` token. An own material is added once, when its last batch is written, and never changes; beginning again with its materialId before then starts the save over. An own material's text counts toward the account's text quota; a batch past it is refused as text_storage_limit with the limit and the bytes used.`,
    input: z.object({ ...learning, materialId: id.optional(), title: ownMaterialInput.shape.title }),
    request: ({ learningId, materialId, title }, created) =>
      materialSave(`/learning/learnings/${learningId}/materials/${materialId ?? created}`, materialId ?? created, { title, file: null }),
  }),
  tool({
    name: 'write_material_sections', access: 'learning:author',
    description: `Writes a batch of the sections of a save that save_material or add_own_material began (with the learningId for an own material). Send every section of the material in order, in batches of at most ${materialSectionLimits.batchSections} sections and ${materialSectionLimits.batchChars} characters of text: \`save\` the save token, \`from\` the number of sections written so far (0 first, then each answer's \`written\`), the \`sections\`, and \`last\` true on the final batch, which completes the save and answers the material. Each section has an \`id\` (a new UUID, unique in the material, which citations name), a \`locator\` saying where it is in the source, such as "Chapter 2, §3" or "p. 14" (up to ${materialLimits.locator} characters), its \`text\` (at most one batch of text: split a longer section at paragraph ends into parts that keep its locator) and the text's \`format\`: \`markdown\` when it is Markdown, with tables as Markdown tables and equations as $…$ or $$…$$ LaTeX, which readers see rendered, or \`plain\` for text shown as written; only a material with an original names a section's PDF \`page\` or its \`start\` in a recording, in milliseconds. During an unfinished save, an identical non-final batch can be sent again and returns the number of sections written. A replay with changed boundaries or section fields, a batch out of order, or a batch for a replaced or completed save is refused as material_save_changed. Begin the save again if needed. Sections past the limits are refused as material_section_too_long or material_batch_too_large. A save not completed within ${storedFileLimits.claimMs / minuteMs} minutes is dropped.`,
    input: materialSectionBatch.extend({ materialId: id, learningId: id.optional().describe('The learning of an own material; omit for a collection\'s') }),
    request: ({ materialId, learningId, ...batch }) => ({
      method: 'PUT', path: `${learningId ? `/learning/learnings/${learningId}/materials` : '/manager/materials'}/${materialId}/sections`, body: batch,
    }),
  }),
  tool({
    name: 'upload_lesson_image', access: 'learning:author',
    description: `Uploads an image the author has, such as a diagram or a figure they may use, to a lecture's lesson: the image file's bytes in base64, a ${rasterImageTypes.map(type => type.toUpperCase()).join(', ')} image of at most ${agentRequestLimits.imageBytes} bytes (a larger one is refused as agent_file_too_large; people upload larger images in the lecture editor). Use the returned id as the media of an image object, with alt text describing it, and write it into the lesson within ${storedFileLimits.claimMs / minuteMs} minutes, or it is dropped. Bytes of another format are refused as invalid_request, and an image in a learning of the account's own counts toward its file quota, refused past it as file_storage_limit with the limit and the bytes used.`,
    input: inlineLessonImage,
    request: ({ lectureId, image }, created) => {
      const bytes = fromBase64(image)
      const type = rasterImageContentType(bytes)
      return type ? inlineUpload(lectureId, created, bytes, type, agentRequestLimits.imageBytes) : { refused: { error: 'invalid_request' } }
    },
  }),
  tool({
    name: 'upload_lesson_animation', access: 'learning:author',
    description: `Uploads a Lottie animation the author has (Bodymovin JSON, as After Effects, Figma plugins and LottieFiles export it) to a lecture's lesson, its JSON as an object of at most ${agentRequestLimits.animationBytes} bytes serialized (a larger one is refused as agent_file_too_large; people upload larger animations in the lecture editor). Its images must be embedded as data URIs and its fonts must name no file. Use the returned id as the media of an animation object in a figure region, with alt text describing what it shows, and write it into the lesson within ${storedFileLimits.claimMs / minuteMs} minutes, or it is dropped. A cue or a control binding on the object's \`value\` track (0 its first frame, 1 its last) plays or scrubs it with the lesson; without one it plays at its own speed, once, or again and again with \`loop: true\`. An animation in a learning of the account's own counts toward its file quota, refused past it as file_storage_limit with the limit and the bytes used.`,
    input: inlineLessonAnimation,
    request: ({ lectureId, animation }, created) =>
      inlineUpload(lectureId, created, new TextEncoder().encode(JSON.stringify(animation)) as Uint8Array<ArrayBuffer>, lottieMediaType, agentRequestLimits.animationBytes),
  }),
  tool({
    name: 'generate_lesson_image', access: 'learning:author',
    description: `Generates an image for the lecture\'s lesson from a drawing prompt of at most ${lectureImageLimits.promptChars} characters, with the site\'s image provider, for an account granted image generation. Use the returned id as the media of an image object, with meaningful alt text, and write it into the lesson within ${storedFileLimits.claimMs / minuteMs} minutes, or it is dropped. An image in a learning of the account\'s own counts toward its file quota, refused past it as file_storage_limit with the limit and the bytes used.`,
    input: lectureImageBody.extend({ lectureId: id }),
    request: ({ lectureId, ...image }) => ({ method: 'POST', path: `/learning/authoring/lectures/${lectureId}/media`, body: image }),
  }),
  tool({
    name: 'prepare_narration', access: 'learning:author',
    description: `Prepares the spoken narration of a lecture\'s draft lesson with the site\'s speech provider, one round at a time: each call synthesizes at most ${narrationLimits.clipsPerRequest} of the clips not yet voiced, once, in the lesson\'s language (a long narration is said in several clips), and returns the draft revision, the narration map from step id to its clips in order, and \`remaining\`, the clips still to prepare. Call it after the lesson is final, and again until remaining is 0; a lecture is published only with every clip prepared.`,
    input: z.object({ lectureId: id }),
    request: ({ lectureId }) => ({ method: 'POST', path: `/learning/authoring/lectures/${lectureId}/narration` }),
  }),
]

/** One MCP server per request: the agent's tools within the access it was granted. */
function agentServer(call: (request: ApiCall) => Promise<{ status: number; body: unknown }>, access: AgentAccess) {
  const server = new McpServer({ name: 'TestReady', version: '1.0.0' }, {
    instructions: 'TestReady prepares learners for exams. Collections hold materials and question banks; learnings turn them into a syllabus of modules and lectures, each taught by a lesson: a board its author builds up in steps with narration. You act for one signed-in account with its own permissions. Read the materials before writing, cite them, and leave publishing to people.',
  })
  for (const tool of tools) {
    if (!agentMay(access, tool.access)) continue
    server.registerTool(tool.name, {
      description: tool.description, inputSchema: tool.input,
      annotations: { readOnlyHint: !!tool.readOnly, destructiveHint: !!tool.destructive, openWorldHint: false },
    }, async (args: Record<string, unknown>) => {
      const request = tool.request(args, newId())
      const { status, body } = 'refused' in request ? { status: 400, body: request.refused } : await call(request)
      const answer = status < 400 && 'answer' in request && request.answer ? request.answer(body) : body
      return { isError: status >= 400, content: [{ type: 'text' as const, text: JSON.stringify(answer) }] }
    })
  }
  return server
}

/**
 * The MCP endpoint, behind the OAuth library: each request carries a verified token whose props name the agent's session.
 * A token outlives a session that ended, so the session is checked first and an ended one is refused as an invalid token,
 * the OAuth answer that makes the client connect again. Tools reach the app in-process with that session, so they meet
 * exactly the authorization, validation and audit of the web app, and each route admits agents only at its own level.
 */
export function mcpHandler(app: AppFetch) {
  const mcp = new Hono<{ Bindings: Bindings }>()
  mcp.all(agentEndpoints.mcp, requestBodyLimit(agentRequestLimits.requestBytes, 'agent_request_too_large'), async c => {
    const ctx = c.executionCtx as OAuthResourceContext<AgentProps>
    const agent = await new IdentityRepository(c.env.DB).actor(ctx.props.sessionToken, true)
    if (!agent?.agentAccess) {
      const metadata = `${c.env.APP_ORIGIN}${agentEndpoints.discovery.protectedResource}${agentEndpoints.mcp}`
      // RFC 6750's error vocabulary, as the library answers other invalid tokens.
      c.header('WWW-Authenticate', `Bearer realm="OAuth", error="invalid_token", error_description="The agent's session ended", resource_metadata="${metadata}"`)
      return fail(c, 'invalid_token', 401, { error_description: 'The agent was disconnected or its session ended.' })
    }
    const call = async ({ method, path, body, file }: ApiCall) => {
      // A file goes as the browser uploads one: its bytes with their type, length and SHA-256.
      const content: Record<string, string> = file
        ? { 'Content-Type': file.type, 'Content-Length': String(file.bytes.byteLength), 'X-Content-SHA256': await digest(file.bytes) }
        : { 'Content-Type': 'application/json' }
      const response = await app(new Request(`${c.env.APP_ORIGIN}${apiBase}${path}`, {
        method, headers: { Origin: c.env.APP_ORIGIN, ...content, [AGENT_SESSION_HEADER]: ctx.props.sessionToken },
        body: file?.bytes ?? (body === undefined ? undefined : JSON.stringify(body)),
      }), c.env, ctx)
      return { status: response.status, body: response.status === 204 ? null : await response.json() }
    }
    const transport = new StreamableHTTPTransport()
    await agentServer(call, agent.agentAccess).connect(transport)
    return transport.handleRequest(c)
  })
  return { fetch: mcp.fetch }
}
