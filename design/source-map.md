# Source map

Where each part of TestReady lives. Search the code first: this page is for finding the one place that already does something before you add another. [Models](models/README.md#how-the-code-is-organized) shows the modules it leads to.

## Tech stack

- **Frontend:** Vue 3, Vite, Pinia, Vue Router (hash history), Pinia Colada for what pages read and save, vue-i18n (Composition API, messages compiled at run time without `eval`), TypeScript, Tailwind CSS 4, and shadcn-vue components (reka-ui, lucide icons) themed by `ui/theme.css`, whose tokens resolve to the Material You colour roles (`--md-*`, with the dark theme and accent palettes) in `assets/main.css`. Uploads are read in the browser: pdf.js, mammoth and the other importers into sections, tesseract.js for scanned pages, @jvmr/pptx-to-html to draw a presentation's slides (as HTML, sanitized by DOMPurify), lottie-web (its light SVG build, which runs no expressions) to play Lottie animations, three for the shapes and views of a lesson's 3D models (drawn on a plain canvas, loaded with the first model), mediabunny to decode audio and video into speech clips, and hash-wasm for the SHA-256 of a streamed upload.
- **Workers:** Hono on Cloudflare Workers, D1 (SQLite), one private R2 bucket (`FILES`) for every stored file (narration clips, materials' originals, lesson images and animations, question images), KV for agent OAuth state (`OAUTH_KV`), a Durable Object for each conversation with the assistant (`CONVERSATION_RUNS`), rate-limit bindings. TestReady admits people itself: staff-issued one-time links and passkeys through `@simplewebauthn/server` and `@simplewebauthn/browser`, and optional Google, Microsoft or other OpenID Connect sign-in through `openid-client`, with providers an operator manages; it sends no email. `@11ty/gray-matter` parses `SKILL.md`, and `stopword` leaves common words out of a search.
- **Agents (MCP):** `@modelcontextprotocol/sdk` mounted with `@hono/mcp` serves the MCP server; `@cloudflare/workers-oauth-provider` serves OAuth discovery, client registration, tokens and refresh.
- **AI:** `@earendil-works/pi-ai` and `@earendil-works/pi-agent-core` pinned to 1.8.x. The provider registry uses pi's text adapters and model catalogue. Image generation uses pi-image and voice uses guarded HTTP.
- **Shared contracts:** `packages/shared` (`@testready/shared`) holds browser-visible types, request schemas, limits and rules.
- **Package management:** one pnpm workspace (`frontend`, `workers`, `packages/shared`) and one lockfile. Both apps import the shared contract as `@testready/shared`.

## Source layout

### Shared contracts: `packages/shared/src`

One file per domain, with no import cycles. What the browser and the Worker both must agree on is here and nowhere else: types, request schemas, limits and rules.

| Files | What they hold |
| --- | --- |
| `limits.ts`, `ids.ts`, `errors.ts`, `locales.ts`, `schema-issues.ts` | Units, the platform's bounds, page and body sizes (imports nothing); ids; every error code; the interface languages; why a schema refuses a value |
| `permissions.ts`, `roles.ts`, `organizations.ts`, `people.ts`, `access-requests.ts`, `agents.ts`, `audit.ts` | The permission catalogue and what each needs; roles, assignments and what is opened; organizations and members; requests for access; connected agents; what the audit logs record |
| `accounts.ts`, `site.ts` | One-time links, passkeys and provider sign-in; the providers an operator sets up |
| `settings.ts`, `quotas.ts`, `hosted-ai.ts`, `tutor-skills.ts`, `assistant.ts` | An organization's settings; quotas; the AI provider registry, keys, profiles and allowances; ways of teaching; the assistant's places, jobs, limits and events |
| `authored.ts`, `management.ts`, `course.ts`, `courses.ts`, `learning.ts`, `material.ts`, `member-export.ts` | What every authored record says of itself; collections as staff see them; courses as learners find them; learnings and lectures; the one material model; a member's own data |
| `item.ts`, `question.ts`, `draft-question.ts`, `practice.ts`, `search.ts` | The one item model with its scoring; questions; practice-set drafts and files; attempts and exams; bounds of search |
| `board-object.ts`, `board-object-schema.ts`, `board.ts`, `board-model.ts`, `plot.ts`, `plot-expression.ts`, `illustration.ts`, `lottie.ts`, `raster-image.ts` | The one vocabulary of what stands on a page or a board: kinds, schemas, 3D models, plots, drawings, animations. Only what validates or draws objects imports `plot-expression.ts`, which brings mathjs |
| `lesson.ts`, `lesson-saves.ts`, `lesson-checks.ts`, `lesson-moments.ts`, `lesson-motion.ts`, `lesson-scene.ts`, `lesson-media.ts`, `storyboard.ts` | The lesson format and its replay; saving one in parts; what a valid lesson can still do better; when a step says a phrase; timed motion; a lesson at a moment; its files; a lesson as pictures |
| `batches.ts`, `speech-text.ts`, `speech-clip.ts`, `tutor.ts` | Rows sent in batches; text split into clips; clips sent for transcription; images in a reply |

### Workers: `workers/src`

`site.ts` is the public Worker: assets, sign-in rate limits, and forwarding. `app.ts` is the application: middleware, routes, OAuth and the daily cleanup. A module imports only those before it in this table, which `pnpm boundaries` enforces.

| Module | What it does |
| --- | --- |
| `platform/` | Requests, errors and bodies (`http.ts`, `request.ts`), reads in one round trip (`reads.ts`), sessions (`identity.ts`), digests and sealed secrets, quotas and what groups give (`quotas.ts`, `group-settings.ts`), a lesson's pages in SQL (`lesson-pages.ts`), the one stored-file protocol (`stored-objects.ts`) |
| `access/` | Who may do what: the one SQL rule over roles (`rule.ts`), its other conditions (`conditions.ts`), decisions before a route acts (`access.ts`), the routes of an organization and of the platform (`routes.ts`), what every repository starts from (`repository.ts`), connected agents, the audit logs |
| `ai/` | Providers and keys, profiles, the learner's model and allowance, the burst limit, and media: speech, transcription and images (`capabilities.ts`, with a client per provider) |
| `sign-in/` | One-time links, passkeys, sign-in providers, and joining an organization |
| `catalog/` | Courses and what is in them (`courses.ts`), releases (`releases.ts`), the one store of graded answers with the rules of each kind of attempt (`attempts.ts`), the one grading engine (`grading.ts`), the one material store with its originals, transcripts, citations and search, question images |
| `tutor/` | How the assistant teaches, as its organization sets it: ways of teaching (`skills.ts`, `skill-file.ts`, `skill-routes.ts`), and how lessons are timed (`lesson-instructions.ts`) |
| `learning/` | Studying: Home, a learning, a lecture, places and feedback (`study.ts`), courses found and put on Home (`courses.ts`), what waits (`waiting.ts`). Authoring: records and publishing (`authoring.ts`, `authoring-store.ts`), a lesson's saves and narration (`composing-routes.ts`). A lecture's files, own materials, and what uses each stored file (`stored-file-uses.ts`) |
| `practice/` | What is offered (`offers.ts`), how each kind of attempt starts (`origins.ts`), the attempts (`repository.ts`), exams, and a learning's mistakes |
| `management/` | People, groups, roles and requests; settings and quotas; collections, practice sets, exams and materials with their publication; organizations and sign-in providers for operators |
| `mcp/` | The tools of agents, which the assistant uses too: reading (`look.ts`), preparing (`prepare.ts`), managing (`manage.ts`) and the guide. The API called in-process as a person or an agent (`app-call.ts`), the server, the consent page, and pictures of a draft page |
| `assistant/` | The assistant ([assistant.md](platform/assistant.md)): conversations, what the page shows, how each job is done, the one agent loop (`run.ts`), the Durable Object of each conversation in which it runs (`conversation-run.ts`), changes with their Undo, and the rule that it gives no answer away (`waiting.ts`) |
| `export/` | A member's own data, page by page |

`schema.sql` is all a new deployment starts from. It checks structure only; code lists and limits live in the shared contract. `scripts/` has the first operator's link, recovery links, the sample course loaded through the site's own calls, the local site, and the tutor's cases with a real model. `tests/` has unit tests in Node, integration tests on workerd, and the CPU budget, which runs last and alone.

### Frontend: `frontend/src`

| Folder | What it holds |
| --- | --- |
| `app/` | The frame every page stands in. Who and where: `session.ts`, `organization.ts`, `pageAccess.ts` with `AccessGate`. Where to go: `areas.ts`, `router.ts`, the sidebar, the command menu, phone navigation. Shared by features: `data.ts` (what an organization's pages read and save, and how long it is kept), `http.ts`, `useRequestTask.ts` (one request with its message), `paging.ts` (a record read whole), `useDraft.ts`, `attempts.ts`, `courses.ts`, `accessWords.ts` |
| `assistant/` | The assistant beside every page, and what a page tells it (`place.ts`) |
| `features/learning/` | `home/`, `explore/`, `course/`, `path/`, `lectures/` and `materials/` for learners; `lesson/` plays a lesson for everyone; `board/` is the surface under it, with its camera and drawing tools; `objects/` draws each kind of object; `authoring/` is the learning and lecture editor |
| `features/practice/` | Sets, exams, records, and one page for every attempt |
| `features/teach/` | Courses and what is in them: `materials/`, `questions/` (sets and exams), publishing and deleting |
| `features/people/`, `features/settings/`, `features/ai/` | Manage: people, groups, roles and requests; an organization's settings; its AI (`parts.ts` lists each part) |
| `features/account/` | The front door, joining, sign-in methods, connected agents, own data, policies |
| `ui/` | What any page may use: Markdown, questions, icons, documents read in the browser, slides, one control for each common action. `ui/components/` is generated (`pnpm --dir frontend run ui:add`) |
| `i18n/` | One complete module per language; `en.ts` is the schema |

Features never import each other. `scripts/` at the root deploys and lists licences, and `tutor-skills/` has example ways of teaching, which the local site imports.

## Where features and settings belong

- **Learn, Teach and Manage** are the areas of an organization ([pages.md](platform/pages.md)). `areas.ts` lists the pages of each and the permissions that open them.
- **What an organization decides** is in Manage: *Settings* (languages, joining, limits, retention, agents, subjects) and *AI* (models, keys, instructions, ways of teaching, allowance, voices and images).
- **What belongs to a person** in every organization is in their account: sign-in methods, connected agents, appearance, and their own data.
- **What an operator decides for each environment** is in Wrangler variables and secrets, such as the allowed provider endpoints and `CONFIG_ENCRYPTION_KEY`, which seals the secrets kept in D1.

Built in the Worker, still without a page: the audit log, a member's and a group's quotas, lecture feedback, the note on closed content, and sign-in providers.
