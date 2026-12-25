/**
 * Limits that cross domains: time units, stored files, request bodies, pages and the text a learning tool takes. This file
 * imports nothing, so every contract can build its own limits from these.
 */

/** Milliseconds in a second and a minute, for limits and terms stated in them. */
export const secondMs = 1000
export const minuteMs = 60 * secondMs
export const hourMs = 60 * minuteMs
/** Milliseconds in a day, for day-based limits and retention. */
export const dayMs = 86_400_000
/** Bytes in a kibibyte, a mebibyte and a gibibyte, for limits stated in them. */
export const kibibyte = 1024
export const mebibyte = 1024 * kibibyte
export const gibibyte = 1024 * mebibyte
/**
 * How long a learner's place in a lesson waits after their last change before it is
 * saved, so a run of changes is one request; leaving the page or the tab saves at once.
 */
export const autosaveDelayMs = 2000
/**
 * Stored files, which every kind (images, documents, narration clips) stores, claims, serves and sweeps the same way. Bytes
 * are stored first and claimed by a D1 row within `claimMs` of their upload; a claimed file nothing uses yet is kept that
 * long too, so its editor can save the record that uses it, and only then may the daily sweep remove it. A file never
 * changes under its key, so a browser may keep it privately for `cacheSeconds`. A file uploaded in one request (a
 * question's, a lesson's or a board's image, a lesson's animation) is at most the site's upload limit (`wholeUploadBytes`);
 * the browser stores an image as it is when it fits
 * and otherwise scales it down to at most `imageSide` pixels on its longest side, and renders an SVG drawing at that size.
 * The daily sweep runs within one run's subrequests (`workerLimits.subrequests`), beside the run's other cleanup: it aborts
 * at most `sweptUploads` unfinished multipart uploads, oldest first, each abort one subrequest, and lists at most
 * `sweptListings` pages of R2's objects (up to 1,000 keys each), each page three subrequests (the listing, the check of
 * its keys' claims and the delete of the unclaimed); the rest wait for the next run, which goes on from the key it stopped at.
 */
export const storedFileLimits = {
  imageSide: 4096, claimMs: 60 * minuteMs, cacheSeconds: 7 * dayMs / 1000, sweptUploads: 20, sweptListings: 4,
} as const

/**
 * The range of a learner group's priority, the one order of every setting groups give an account in several of them (its
 * AI assignment and its quotas): the lowest applies first, ties broken by the lowest group id.
 */
export const groupPriority = { min: 0, max: 1000 } as const

/** The pace a language's voice may take, as a multiple of the voice's own: the range every provider that takes a pace accepts. */
export const speechLimits = { speed: { min: 0.5, max: 2, step: 0.05, normal: 1 } } as const
/**
 * A clip of lesson narration: at most `chars` characters, so that a Worker can read speech of it with its word times, two
 * minutes in Mandarin, within the Free plan's CPU time, and the times fit the metadata of its stored file (R2's 8,192 bytes
 * an object; a word of one Han character takes about seven). A step names a phrase of its narration in at
 * most `phraseChars`. Word times are `trusted` while no gap of more than `gapSeconds` falls between two words with only a
 * space between them, and fewer than `together` words begin at one moment (design/lesson-timing.md). A movement a phrase
 * times takes at least `moveMs`.
 */
export const narrationClipLimits = { chars: 600, phraseChars: 200, trusted: { gapSeconds: 0.5, together: 3 }, moveMs: 300 } as const

/**
 * A Worker request's bounds on the Free plan, which production runs on (Cloudflare's published limits): at most
 * `subrequests` calls out of the Worker, each D1, R2, KV or provider call counting, and a body of at most `requestBytes`.
 */
export const workerLimits = { subrequests: 50, requestBytes: 100_000_000 } as const

/** The largest D1 database (Cloudflare's published limit, on a paid plan; 500 MB on the Free plan). */
export const d1DatabaseBytes = 10_000_000_000

/**
 * A practice set's draft holds its questions as rows, so a set holds any number of them. Its editor and importer save them
 * in batches of at most `batchBytes` of JSON, which holds the largest question, and at most `batchQuestions` questions
 * each: one request, whose reading takes at most about 7 ms of CPU on a new isolate (`tests/cpu-budget.test.ts`) within
 * the Free plan's 10 ms. The editor lists `editorPage` questions a page.
 */
export const practiceSetLimits = { title: 150, batchBytes: 192 * kibibyte, batchQuestions: 250, editorPage: 50 } as const
/**
 * Importing a practice set file in the browser: its images upload `uploadConcurrency` at a time, and a file with problems
 * lists the first `shownIssues` of them.
 */
export const practiceSetImportLimits = { uploadConcurrency: 4, shownIssues: 10 } as const

/**
 * Page sizes for hosted lists. A member's export pages at most `exportRecords` records and stops adding records once a page passes
 * `exportBytes` of JSON, as one record (a lecture's lesson) can be large. The catalog lists page too: the learner's
 * `learnings` and the `learningCollections` they may start one in, the `practiceSets` on Practice, the `exams` on Exams
 * and a collection's staff learnings (`collectionLearnings`); a practice set's editor reads its draft's questions
 * `practiceSetQuestions` at a time, fewer once a page holds `practiceSetBytes` of them (at least one). A published
 * lesson's pages are read `lessonPages` at a time, fewer once they hold `lessonBytes`, so reading a page stays within
 * the Free plan's CPU time however large the lesson. A finished attempt's review
 * reads `reviewQuestions` questions at a time, fewer once a page holds `reviewBytes` of them; a learning's editor lists a
 * material's sections (ids and locators) `materialSections` at a time, and a practice set release's questions for a
 * checkpoint `releaseQuestions` at a time, fewer once a page holds `releaseQuestionBytes` of prompts. A list's `cursor`
 * query value is at most `cursorChars`.
 */
export const pageLimits = {
  accounts: 25, groupMembers: 25, assignments: 50, auditEvents: 50, lectureFeedback: 50, practiceAttempts: 20, exportRecords: 100, exportBytes: 1_000_000,
  learnings: 50, learningCollections: 50, practiceSets: 50, exams: 24, collectionLearnings: 50, practiceSetQuestions: 100,
  practiceSetBytes: 256 * kibibyte, lessonPages: 20, lessonBytes: 256 * kibibyte,
  foundLectures: 50, accessRequests: 50, courseMaterials: 50, lecturePictures: 12, lecturePictureBytes: 128 * kibibyte,
  reviewQuestions: 50, reviewBytes: 256 * kibibyte, materialSections: 100, materialBytes: 64 * kibibyte, releaseQuestions: 100, releaseQuestionBytes: 256 * kibibyte,
  managerGroups: 50, aiGroups: 50, managerCollections: 50, managerMaterials: 50, organizations: 50, agentPlaces: 100,
  cursorChars: 2048,
} as const

const defaultBodyBytes = 16 * kibibyte
/**
 * One save of a lesson's pages (`PUT …/lectures/:id/lesson`): its pages' JSON, which the Worker validates with their
 * layout warnings in one request within the Free plan's 10 ms of CPU: at most about 6 ms on a new isolate, 9 ms with a
 * plot of the largest size, whose first parse is mathjs's (`tests/cpu-budget.test.ts`). A lesson saves in as many
 * requests as its pages need, a page whole in one, so a page is at most this.
 */
const lessonBodyBytes = 64 * kibibyte
/**
 * The bytes of a request body or part that carries `bytes` of content, with a kibibyte of room for the rest: field names,
 * small fields and framing.
 */
export const withEnvelope = (bytes: number) => bytes + kibibyte
/**
 * The largest JSON body that carries at most `chars` characters of text, for a route whose body is mostly text: four bytes
 * a character, as any text but control characters takes in UTF-8 and JSON escapes, with room for the rest of the request.
 */
export const textBodyBytes = (chars: number) => withEnvelope(chars * 4)
/**
 * Largest JSON request body, in bytes, by kind of request. Routes without their own limit use `default`; uploads have
 * their own limits next to their file contracts, as a material's section batches do (`materialBatchBodyBytes`). `lesson`
 * is one save of a lesson's pages (an MCP request's own bound is `agentRequestLimits`).
 */
export const requestBodyLimits = {
  default: defaultBodyBytes,
  management: 128 * kibibyte,
  learning: 64 * kibibyte,
  lesson: lessonBodyBytes,
  practiceSet: practiceSetLimits.batchBytes,
  tools: 96 * kibibyte,
} as const
