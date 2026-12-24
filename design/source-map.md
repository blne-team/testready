# Source map

Where each part of TestReady lives today, and what it reuses. Search the code first: this page is for finding the one place that already does something before you add another. The [platform redesign](platform-redesign.md) changes it phase by phase, and each phase updates it. [Models](models/README.md#how-the-code-is-organized) shows the modules it leads to.

## Tech stack

- **Frontend:** Vue 3, Vite, Pinia, Vue Router (hash history), vue-i18n (Composition API, messages compiled at run time without `eval`), TypeScript, Tailwind CSS 4, and shadcn-vue components (reka-ui, lucide icons) themed by `ui/theme.css`, whose tokens resolve to the Material You colour roles (`--md-*`, with the dark theme and accent palettes) in `assets/main.css`. Uploads are read in the browser: pdf.js, mammoth and the other importers into sections, tesseract.js for scanned pages, @jvmr/pptx-to-html to draw a presentation's slides (as HTML, sanitized by DOMPurify), SVGO to write an SVG figure in the lesson's illustration vocabulary, lottie-web (its light SVG build, which runs no expressions) to play Lottie animations, mediabunny to decode audio and video into speech clips, and hash-wasm for the SHA-256 of a streamed upload.
- **Workers:** Hono on Cloudflare Workers, D1 (SQLite), one private R2 bucket (`FILES`) for every stored file (lecture narration clips, materials' original files, board and lesson images, practice question images), KV for agent OAuth state (`OAUTH_KV`), rate-limit bindings. TestReady admits people itself: staff-issued one-time links and passkeys through `@simplewebauthn/server` and `@simplewebauthn/browser`, and optional Google, Microsoft or other OpenID Connect sign-in through `openid-client`, with providers the owner manages under Site → Sign-in; it sends no email. `@11ty/gray-matter` parses `SKILL.md`, and `stopword` builds passage search terms.
- **Agents (MCP):** `@modelcontextprotocol/sdk` mounted with `@hono/mcp` serves the MCP server; `@cloudflare/workers-oauth-provider` serves OAuth discovery, client registration, tokens and refresh.
- **AI:** `@earendil-works/pi-ai` and `@earendil-works/pi-agent-core` pinned to 1.8.x. The provider registry uses pi's text adapters and model catalogue. Tutor tools use Zod-derived JSON Schemas. Image generation uses pi-image and voice uses guarded HTTP.
- **Shared contracts:** `packages/shared` (`@testready/shared`) holds browser-visible types, limits and capability predicates.
- **Package management:** one pnpm workspace (`frontend`, `workers`, `packages/shared`) and one lockfile. Both apps import the shared contract as `@testready/shared`.

## Source layout

```text
frontend/src/
  main.ts, App.vue
  app/          router, shell (AppShell, AccessGate: the one gate that admits a page by its route's `meta.access`;
                ManagerLayout: the manager workspace frame), session store, HTTP client (hostedRequest, whose `keepalive` lets a save sent as the page goes away outlive it, hostedStream,
                withQuery, typed error codes), useRequestTask (one request at a time with its outcome message), useDraft (an editor's
                draft, dirty state, discard and conflict reload), sign-in (SignInOptions, ProviderButtons, passkeys.ts,
                providerSignIn.ts, useSignIn.ts, signedInAccount.ts), the practice attempt client and start handoff (attempts.ts,
                practiceHandoff.ts) shared by Practice, lectures and Exams, navigation (manager sections, their access and
                `managerLinks`; pageAccess.ts, useSiteNavigation.ts), paged reads (paging.ts: usePagedList, and readWhole, a record
                read whole a page at a time and again from its first page when it changes), materials of both scopes (materials.ts:
                a material read a page of sections at a time, originals stored in one request or R2 parts, audio and video
                transcribed in rounds and refused before sending while the site does not transcribe, section batches), the
                content API both content editors call (contentApi.ts, catalogFiles.ts, storedImages.ts), agent access labels
                (agentAccess.ts), role labels (roles.ts), media capability labels (mediaLabels.ts), the page a location shows (place.ts), a schema issue in the interface language
                (schemaIssues.ts), and the product's name and logo (product.ts)
  features/     exams, practice, learning, search, generate, manage, ai-settings, tutor-skills, data-privacy, site-settings,
                account (Settings with Sign-in methods and Connected agents, the join page `/join`, the provider sign-in return
                page `/signed-in`, the agent consent page `/connect`, policies)
                Each feature owns its views, composables and api.ts. Features never import other features.
                manage/ holds ManagerView (the collection, user, group and audit sections, nested routes under `/manager` with
                first-page group and collection directories and their cursors. Each directory has scoped page and ID reads
                for continuation and for records opened by path) and GrantChecklist, the one checklist of grants for an
                account, a learner group and a manager's group or collection delegation.
                learning/ keeps its shell at the top (LearningView, the sidebar, overview with SyllabusTable (the syllabus a page at a time:
                open, paid and coming-soon lectures), OutlineTree, api.ts, store.ts,
                routes.ts) and LearningBoard, the one composition of every board (a lecture's, a learner's own, the authors'
                read-only preview): the lesson as an optional layer of pages under the learner's layer, one selection of
                lesson objects and board items, and the bar that acts on it. The rest is grouped by page: library/,
                lectures/, boards/, conversations/ (useLearningConversation: a place's conversations in the address, the
                board's selection sent with each question), materials/ (the reader, and the paged originals the reader and the board share: paged-documents.ts, a PDF's pages or a presentation's slides drawn once and cached, with DocumentPageSurface; originalViews.ts, the one registry of what draws an original of each view, which both use), records/ and authoring/ (LessonStoryboard: every step at once with what the checks find; LessonViewPage, which the site's own browser takes a picture of for an agent; figurePages.ts: figures as lesson pages; figureSources.ts, the one registry of the formats that become them), with board/ (BoardStage
                with useBoardCamera, useBoardGestures, BoardInteractionLayer (Konva) and BoardViewerLayer with BoardViewerHost; BoardEditor with
                useBoardItems, useBoardSelection, useBoardShortcuts, BoardToolbar and BoardSelectionBar; useLearnerBoard, which
                saves `autosaveDelayMs` after a change and at once when the window or tab is left, with `keepalive` as the page goes away, and DiscardChangesGuard,
                which saves before the page is left; history, snapshots), objects/ (BoardObjectView, BoardControl, BoardIllustration, BoardImage with ImageParts (an image's named parts in its own coordinates), BoardAnimation (a Lottie animation whose playhead the lesson's motion drives) and BoardShape, the one view of each
                kind of board object, words fitted by measuring them; boardTone, the palette's mapping to the `--board-*`
                tokens) and lesson/ (useLessonPlayback with useStepClock, local controls and scenarios, pages, the timeline, LessonPicture (a storyboard frame, a page held still at a step), drawn.ts (when a page is drawn and whether its words are cut off), and lessonPages.ts:
                readLesson, the one read of a lesson's pages a page at a time that the lecture and the authors' editor share).
  tutor/        the one conversation view (TutorConversation: switcher, new and delete, the full conversation's "start
                another", an optional first request and suggestions) used by Search, Practice and Learning, inside TutorDock
                (a side panel on wide screens, a bottom sheet otherwise, at `tutorDock` of `useLayoutBreakpoints` in ui/breakpoints.ts; a page makes room
                for the panel with one rule, `has-[.tutor-dock]`, as the shell's framed layouts do); the panel,
                TutorInput, TutorActivity and TutorReply (also used directly on lectures and personal boards by BoardTutor,
                where BoardTranscript lays out the active thread in world coordinates or the phone reading column), exchange rendering and CitationSheet (a cited section beside the conversation and the board, one per page: Search,
                Practice and Learning provide it); the conversation API
                client (conversations.ts: list, open, ask, steer, stop, delete, report, and citations.ts) and the one
                composable for a place's conversations (useConversation: list, open, drafts, streamed text, steer and stop,
                retries, delete, report); TutorTurnReport (sharing a turn with the owner); TutorTrial (the one staff trial form:
                a sample question answered with a draft skill, guide or system prompt)
  ui/           shared presentation: MarkdownText, question rendering, publication actions, domain icons, document text extraction
                (documentText.ts, pdfText.ts, outlineSections.ts, with on-device text recognition of scanned pages in ocr.ts and the
                trained data the build copies in ocrFiles.ts; materialLanguage.ts), an SVG figure written in the illustration vocabulary with SVGO (svgFigure.ts), a presentation's slides drawn and sanitized (slides.ts), a Lottie animation checked before it is stored (animation.ts), Mermaid (mermaid.ts), list order (listOrder.ts), a file saved from the browser (download.ts),
                the speech clips of audio and video (speech.ts, mediabunny), the one speech output (speechOutput.ts: read aloud, a taught page and
                lecture narration play through one audio element in turn, and the microphone silences it), theme, and the one control for each common action: FilePicker (every file chooser, with `storedImageAccept` for
                images, which `storedImage` in image.ts prepares for storing), CopyButton (every copy, on VueUse `useClipboard`), LoadingState, DiscardChangesGuard, ConfirmAction,
                DialogContent and SheetContent (the app's wrappers for generated content, with a translated OverlayClose)
  ui/components/ generated shadcn-vue components, added with `pnpm --dir frontend run ui:add` when a page first uses one and
                deleted when none does; never edited by hand (knip skips them, so `pnpm check:unused` does not report them)
  i18n/         one complete module per locale in vue-i18n message syntax; en.ts is the schema the others (typed Messages) match and
                splits keys into TextKey and CountKey; messages.ts loads bundles on demand and builds plural rules from Intl.PluralRules;
                store.ts negotiates the locale against the site's languages, holds the content locale and passes t, n and d through
packages/shared/src/   API contracts, one file per domain, with no import cycles: limits.ts (time and byte units, the platform's bounds
                       (`workerLimits`, `d1Limits`), the autosave delay, stored files and the daily sweep, speech, boards,
                       practice sets, learning tools, pages (the catalog lists and a lesson's pages among them), request bodies;
                       imports nothing), quotas.ts (the owner's protective limits and quotas: their defaults, ranges and the
                       session's view), batches.ts (`packBatches`: rows sent in batches within a request's bytes),
                       speech-text.ts (`speechParts`: text split between sentences into clips), schema-issues.ts (the reason
                       a shared schema refuses a value), locales.ts (the interface locales), collection-preview.ts (what a
                       free preview offers), tutor-skills.ts, access.ts (roles, permissions, operations, capability predicates), accounts.ts
                       (accounts, sessions, one-time links, passkeys, provider sign-in), agents.ts (agent access and consent), site.ts
                       (site settings, sign-in providers), management.ts (manager workspace responses), audit.ts, errors.ts (every
                       Worker error code), hosted-ai.ts (the provider registry, keys, model profiles, media capabilities, allowances, the system prompt), item.ts (the one item model:
                       interactions, responses, the learner's view, scoring), question.ts, draft-question.ts (practice-set drafts and
                       files, item formats), practice.ts (practice sets, attempts, exams), search.ts, material.ts (the one material model of both scopes:
                       formats, sections, originals, transcripts, `materialReference`, citations), speech-clip.ts (the Ogg Opus speech clips sent for transcription),
                       learning.ts, lesson-moments.ts (when a step says a phrase: the phrase's place in the narration, clips' word times, the estimate), board-object.ts (the board object model's vocabulary: kinds, placements, palette, bounds, ids, an
                       object's words), board-object-schema.ts (`boardObject` and the lesson page a taught page holds), plot.ts (a plot's
                       bounds and functions) and plot-expression.ts (its expressions read by mathjs, ranges; only what validates or draws
                       objects imports it, so mathjs stays out of other pages' scripts; the package is `sideEffects: false`), board.ts (board items and their
                       content, sizes, tutor proposals, board saves), raster-image.ts (the raster image formats and their signatures; imports nothing), lottie.ts (a Lottie animation as a lesson plays it: embedded images only, no font files), lesson-media.ts (the lesson objects that show a lecture file, by media type), illustration.ts (bounded SVG drawing tree, named parts and the local definitions it uses: gradients, patterns, clips, masks, filters, markers, symbols),
                       lesson-checks.ts (what a valid lesson can still do better, found from its data), storyboard.ts (a lesson as pictures),
                       lesson-motion.ts (timed tracks by motion family: transforms, traces, a shown value such as an animation's playhead, scenario states; bindings), lesson-scene.ts (keyframes, active bindings
                       and sampled object and part poses), lesson.ts (the lesson format, its checks and replay, its
                       narration by step), tutor.ts (tutor limits, replies, images, stream events, voice, conversation kinds, places, turns
                       and reports), ...
workers/
  src/site.ts   public Worker: assets, rate limits on passkey sign-in, one-time links, provider sign-in and agent OAuth (`signInLimits`), HSTS, strips the agent
                session header, forwards /api/v1/* and the OAuth discovery paths to the application Worker
  src/app.ts    application Worker: middleware, error mapping, route mounting, the OAuth provider, scheduled cleanup
  src/platform/ http helpers and error mapping (http.ts), request plumbing (request.ts: AccountRepository, idParam,
                numberParam, keysetCursor, parsed), reads batched into one D1 round trip (reads.ts: read, readBatch), audit entries
                (audit.ts), identity and sessions (identity.ts), route authorization (authorization.ts: hostedRoute, agentMay), policy (policy.ts), SQL access predicates and the SQL
                clock (access-sql.ts), manager grants (staff-grants.ts), tokens and the one base64 codec (digest.ts), sealed secrets, site
                settings (site-settings.ts: saveSiteSetting; site-languages.ts, trace-retention.ts), learning visibility (readable
                learnings and lectures, learning-visibility.ts: learningRead and lectureRead with a learner's grants), the stored-file protocol (stored-objects.ts: StoredFiles, one organization's files,
                stored, claimed and served, refusedFile, and sweepStoredFiles, which lists a bounded part of R2 each run from
                where the last stopped), a lecture's lesson as its header and page rows (lesson-pages.ts: the SQL joins of its
                pages, objects, steps and question stops, and lessonPagesPage and lessonPagesOf, the one paged read learners and
                authors share), the site's limits and every account's quotas (quotas.ts) with the one rule for a setting
                learner groups give (group-settings.ts: groupSetting, the AI assignment's and the quotas'), the sign-in endpoints
                (auth-endpoints.ts: authEndpoints, signInLimits), agent endpoints and the agent session header (agent-endpoints.ts)
  src/access/   who may do what in an organization: the one SQL rule over roles (rule.ts: allowed, knows, personMay), its other
                conditions (conditions.ts: collectionOpen, what of a learning opens, ownWorkPlace), decisions before a route acts (access.ts), the
                routes of organizations and of the platform (routes.ts), the base of repositories (repository.ts), sessions,
                the audit log (audit.ts), what every authored record says of itself (authored.ts) and personal spaces
                (resources.ts)
  src/sign-in/  how people get in: one-time links and joining an organization (links.ts, link-sql.ts, new-account.ts, organization-door.ts), passkeys, sign-in providers
                and their settings (sign-in-providers.ts, site-sign-in.ts, provider-routes.ts), auth and account routes
                (auth-routes.ts, account-routes.ts)
  src/ai/       model handles and the auth headers of the provider registry (model.ts), the AI configuration editors manage
                (settings.ts: keys, profiles, media capabilities, group assignments, allowances, the system prompt), stored keys and the endpoint policy
                (credentials.ts), AI routes, the learner's model and daily allowance (learner-model.ts), the per-account AI burst limit (burst.ts:
                withinAiBurst), media capabilities (capabilities.ts: generateImage, whose refusal imageGenerationRefusal a tutor run
                checks before offering its image tool, and runMediaQueue, which uses p-queue to bound concurrent narration and transcription
                requests. It clears pending tasks at the first failure and waits for active tasks before returning it), speech and
                transcription requests (audio.ts; fish-audio.ts, Fish Audio's; wav.ts, WAV around a provider's raw PCM speech)
  src/catalog/  catalog repository with the latest-release predicate (repository.ts); the one store of graded answers that
                tutor, learning and practice share (attempts.ts: attempts, their items by source and graded answers; the attempt
                predicates, `answerKeyFor`, the one rule for showing an answer key, `openMistake`, the one rule for a mistake, and
                `openMistakes`, the list projection with answers and eligible keys, with the lesson questions it lists, `lessonItems`);
                the one grading engine for every item (grading.ts), question search (search.ts), the one material store of
                both scopes, a collection's and a learner's own, with its passages, the one citation rule and a material's read and
                original (materials.ts: MaterialStore, the saves both scopes share, and Materials; citations.ts:
                citableMaterial), originals uploaded (material-files.ts) and transcribed (material-transcripts.ts), the
                full-text search text of passages and questions (material-text.ts), question images (question-images.ts), the
                routes that read materials and images (reading-routes.ts) and list practice sets (routes.ts), and question
                generation (generation.ts)
  src/tutor/    agent loop and prompt (agent.ts), catalog and mistakes tools with their evidence (catalog-tools.ts), board
                tools (board-tools.ts), streamed runs and traces (run.ts), the one conversation store (conversations.ts: the
                conversation and turn routes, replay, retention cleanup, reports, steer and stop routes; kinds register their
                place rules with `tutorKind`; recent conversations and the one voice route), active run controls (control.ts:
                activeTutorRun), retrieval and citations (materials.ts, quotes.ts: a quotation kept only when its passage says
                it), collisions on the board (board-layout.ts), the tools' JSON Schemas from Zod (tool.ts), skills (skills.ts;
                skill-file.ts, how every path reads a `SKILL.md`; skill-routes.ts, the Tutor skills routes), the staff trial
                (trial.ts), speech
  src/learning/ learnings for learners (repository.ts: overview, lectures with their lessons, question
                stops graded and recorded as the learner's lesson attempt, progress), a learning's mistakes (mistakes.ts: its
                items and the open mistakes list. A Mistake board uses the same open-mistake predicate and projects question and response
                content with source and ordering fields. It lays out the ordered pages within the request's
                subrequest budget and writes the whole board atomically. A further page past the budget returns
                `413 mistake_board_too_large` without creating the board), learner boards, a
                lecture's among them (boards.ts: the one board access rule and the board scope; board-items.ts: a board's items
                as rows, read in pages and written in guarded batches, and the evidence rule for kept tutor items), the routes of a member's own materials (own-material-routes.ts), Mistake boards, studying (study.ts, study-routes.ts: home, a learning, a
                lecture, places, answers and feedback), authoring for staff
                and owners (authoring-store.ts: roles and the one lecture readiness rule; authoring.ts: CRUD, syllabus order and
                publishing; authoring-routes.ts; composing-routes.ts: the lesson's paged read and guarded saves, narration rounds and
                section text; authoring-sources.ts: guarded lesson saves; authoring-input.ts: request schemas MCP tools reuse),
                learners' feedback on lectures, read by the owner (feedback.ts), a lesson's files, images and animations each for objects of its kind (lecture-media.ts), narration prepared in rounds (narration-clips.ts, lecture-narration.ts), the
                bytes of text an account keeps for its text quota (text-use.ts), a Mistake board laid out in cards (card-layout.ts), the learning tutor kind (tutor-kind.ts: a conversation's learning, lecture or
                board, its teaching and readable turns), tutor proposals, the one record of each, applied to boards
                (board-proposals.ts), board images (board-images.ts), every kind's use for the one sweep of stored files (stored-file-uses.ts)
  src/practice/ practice routes, attempts (one engine for practice modes, a learning's mistakes and timed exams). Starts store a
                digest of the normalized inputs and conflict if a retry changes them. An attempt carries its current slot
                while in progress. Its finished review is paged at `GET /practice/attempts/:id/review`. Both reads give
                unreachable slots an explicit `unavailable` state with their position. Exams, repository, the Practice tutor
                kind (tutor-kind.ts: an answered question's conversation and its teaching)
  src/tools/    search, the cited sections the citation sheet opens from a tutor reply, a lesson object or a board item (citations.ts) and generation routes, the Search tutor kind (search-tutor.ts), the registry of every
                kind (tutor-conversations.ts), whose routes the app mounts and whose reports and shown replies the owner's tutor
                reports and the account export read, the staff tutor trial route (tutor-trials.ts), and the account's data export
                of every record kind (account-export.ts, `GET /account/export`). Each tutor reply passes the live conversation read's
                access and evidence checks. D1 applies the page's byte budget to record JSON, with an exception for the
                first record. The cursor uses the shared sort codec (sortCursor, sortCursorOf). The routers mount in app.ts
  src/management/ the manager workspace: people (people-repository.ts, people-routes.ts: accounts, invitations and recovery
                links, status, sessions and deletion, roles, permissions and delegations, learner groups, the audit log), content
                (content-repository.ts, content-routes.ts: collections and their previews, practice-set drafts, materials and
                their documents, exams), the workspace directories (workspace.ts), the staff access both share (staff-repository.ts),
                the site's limits and every account's and group's quotas, owner-only (quota-routes.ts; quotas.ts: an account's
                quotas and use as Users shows them),
                the site's language and sign-in routes (site-routes.ts), and data retention and tutor report routes (data-routes.ts)
  src/mcp/      MCP server and tools (server.ts; app-call.ts, the app's API called in-process with the agent's session; lesson-guide.ts;
                lesson-view.ts, a picture of a draft page taken by Browser Run with a sealed ticket), OAuth consent API (consent.ts), connected agents in Settings (connections.ts)
  schema.sql    D1 schema, all a new deployment starts from (it has no content), with structural checks only (JSON shape, columns
                null together, single-row settings, foreign keys); code lists and limits live in the shared contract and are checked
                at the route; scripts/ catalog SQL (catalog-sql.mjs --course <dir>: a course
                pack, shaped by catalog/learning-pack.ts),
                export-learning.mjs (a site's learning into a pack), operator-link.mjs and account-link.mjs (the SQL and one-time link
                that create or recover an operator, issued as the site issues links) and the local preview (preview-local.mjs,
                which seeds the sample pack or `--course <dir>`, imports and enables the example tutor skills in `tutor-skills/`, and prints
                the preview people's links);
                tests/ two Vitest projects: `unit` (tests/unit/: pure functions in Node, without the Workers or D1) and `workers`, the
                Worker/D1 integration suite, including the course-pack loading test with the sample pack (three lessons in different fields), and a
                stand-in OpenID provider (tests/helpers/identity-provider.ts)
scripts/        deploy-cf.sh (`pnpm check`, then deploy) and third-party-licenses.mjs (the licence list, which refuses any licence
                outside its allowlist: permissive licences and MPL-2.0, never GPL, AGPL, LGPL or other strong copyleft)
tutor-skills/   example tutor skills, one folder per skill with its SKILL.md; a site imports them on the Tutor skills page, and the
                local preview imports them all
```

Worker modules depend only downward: `platform → access → ai → sign-in → catalog → tutor → learning → practice → tools → management → mcp → app`. `pnpm boundaries` (dependency-cruiser, `.dependency-cruiser.cjs`) enforces this order, the separation of frontend features, and the absence of import cycles. Platform imports nothing above it: the AI layer adds `aiMedia` (the site's media capabilities, read once a route needs them) to Hono's context variables, and the session route in sign-in reads the tutor model and the offered capabilities from the AI layer below it. Tools reads an attempt's reviewed question from Practice to authorize a Practice Tutor citation. Practice reads a lecture's guide and cited sections for the Practice Tutor and checks a checkpoint's lecture through the platform visibility predicates. Learning records lesson answers and reads checkpoint attempts and mistakes through the attempt store in `catalog/attempts.ts`; nothing in Learning imports Practice, and Practice reads a learning's items (`learning/mistakes.ts`) to practise its mistakes.

## Where features and settings belong

- **Learner pages** (top navigation; a bottom bar on phones): Exams, Learning, Practice, Practice Records, and Generate or Search when granted. Staff reach the manager workspace from the same header (the account menu on phones). AI help lives inside these pages; behaviours such as study guides or quizzes are tutor skills, not page buttons.
- **Settings** (account menu): preferences of the signed-in account only, grouped as *Sign-in methods* (the account's passkeys and linked Google or Microsoft accounts), *Privacy & data* (save tutor conversations, download my data: every record of the account in one file), *Connected agents* (the MCP address, the account's agents and Disconnect) and *Appearance* (theme and accent, stored on the device). The interface language is chosen from the header's language menu, which signed-out visitors also see.
- **Manager workspace**, grouped in `frontend/src/app/navigation.ts` by what each area governs:
  - *Content*: collections with their materials, practice sets, exams and learnings. A collection's **Learnings** tab lists its staff learnings and opens each in the learning editor at `/manager/learnings/:learningId/edit`; a learner who creates learnings edits their own at `/learning/:learningId/edit`, and both routes render the same editor (`AuthoringView`). Its **Free preview** tab chooses the preview groups and items (`collection_preview_groups`, `collection_preview_items`) and the note on its paid content (`collections.paid_note`), edited with the audience grant; the rest of its published sets, exams and learning modules shows to preview groups as paid content (`PaidContent`: listed with a badge, opened as a notice with the note, never its content).
  - *People*: **Users** (invitations and their one-time links, suspension, recovery links, an account's own daily tutor allowance, its own quotas (owner-only), owner-only account deletion) and **Learner groups** (with each group's quotas, owner-only).
  - *AI*: **Models** (API keys, model profiles, the site default, the system prompt, speech, transcription and images, and the default daily allowance), **Group assignments** (each group's model, priority and daily allowance) and **Tutor skills**.
  - *Data & privacy*: **Tutor run records** retention (owner-only; traces and saved run content, never conversations), **Tutor reports** (owner-only), **Lecture feedback** (owner-only: what learners send from a staff lecture's menu, with where in the lesson they were and without who sent it, at most `lectureFeedbackLimits.perDay` an account a day; `learning/feedback.ts`) and **Audit history**.
  - *Site*: the interface languages offered to visitors, the default language and the content language, and **Sign-in** (the sign-in providers with their encrypted client secrets, whether provider sign-ins may register accounts, the allowed email domains and the learner group registered accounts join), and **Limits** (the largest upload, how much of a board the tutor reads, and the default quotas: stored files and stored text in bytes, own learnings, boards per learning, the longest written answer; resolved per account like the AI allowance); owner-only, stored in D1 and delivered with `GET /auth/session` so they apply before sign-in.
- **Deployment configuration** (Wrangler vars and secrets): what the operator decides per environment, such as allowed provider endpoints and `CONFIG_ENCRYPTION_KEY` (which seals the secrets staff save in D1: AI keys and sign-in client secrets).

Add a new entry where its scope and owner fit; don't attach site-wide policy to a feature page, or account preferences to the manager workspace.
