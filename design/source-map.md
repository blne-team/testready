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

**A module has a folder, and each concern in it a folder of its own.** At the top of a module stand only what others enter it by, such as its routes or its `api.ts`, and what all its concerns share. A folder that comes to hold several concerns is split again.

### Shared contracts: `packages/shared/src`

One file per domain, with no import cycles. What the browser and the Worker both must agree on is here and nowhere else: types, request schemas, limits and rules. `index.ts` is what both apps import.

| Folder | What it holds |
| --- | --- |
| `base/` | Units, the platform's bounds, page and body sizes (`limits.ts`, which imports nothing); ids; every error code; the interface languages; why a schema refuses a value; rows sent in batches; bounds of search |
| `access/` | The permission catalogue and what each needs; roles, assignments and what is opened; organizations and members; requests for access; connected agents; what the audit logs record; accounts with their links, passkeys and provider sign-in |
| `settings/` | An organization's settings; quotas; the AI provider registry, keys, profiles and allowances (`hosted-ai.ts`); ways of teaching |
| `content/` | What every authored record says of itself; collections as staff see them; courses as learners find them; learnings and lectures; the one material model; a member's own data |
| `questions/` | The one item model with its scoring (`item.ts`); questions; practice-set drafts and files; attempts and exams |
| `board/` | The one vocabulary of what stands on a page or a board: kinds, schemas, 3D models, plots, drawings, animations. Only what validates or draws objects imports `plot-expression.ts`, which brings mathjs |
| `lesson/` | The lesson format and its replay; saving one in parts; what a valid lesson can still do better; when a step says a phrase; timed motion; a lesson at a moment; its files; a lesson as pictures |
| `assistant/` | The assistant's places, jobs, limits and events; images in a reply; text split into clips, and clips sent for transcription |

### Workers: `workers/src`

`site.ts` is the public Worker: assets, sign-in rate limits, and forwarding. `app.ts` is the application: middleware, routes, OAuth and the daily cleanup. A module imports only those before it in this table, which `pnpm boundaries` enforces.

| Module | Folder | What it does |
| --- | --- | --- |
| `platform/` | `web/` | Requests, errors and bodies (`http.ts`, `request.ts`), sessions (`identity.ts`), and the addresses sign-in and agents use |
| | `storage/` | The one stored-file protocol (`stored-objects.ts`), quotas and what groups give, a lesson's pages in SQL, reads in one round trip |
| | `crypto/` | Digests and sealed secrets |
| `access/` | | Who may do what: decisions before a route acts (`access.ts`), the routes of an organization and of the platform (`routes.ts`), what every repository starts from (`repository.ts`), the audit logs |
| | `sql/` | The one rule over roles (`rule.ts`), its other conditions (`conditions.ts`), and how statements name things |
| | `accounts/` | Whose a session is, and connected agents |
| `ai/` | | An organization's AI and its routes |
| | `text/` | The learner's model and allowance, keys, the burst limit |
| | `media/` | Speech, transcription and images (`capabilities.ts`), with a client per provider |
| `sign-in/` | `links/`, `accounts/`, `providers/` | One-time links and joining an organization; sessions, passkeys and one's account; sign-in providers |
| `catalog/` | | Courses and what is in them (`courses.ts`) |
| | `questions/` | Releases, the one store of graded answers with the rules of each kind of attempt (`attempts.ts`), the one grading engine (`grading.ts`), question images |
| | `materials/` | The one material store with its originals, transcripts, citations and search |
| `teaching/` | | How the assistant teaches, as its organization sets it: ways of teaching, how lessons are timed, and the pictures shown to it |
| `learning/` | `study/` | Home, a learning, a lecture, places and feedback (`study.ts`), courses found and put on Home, what waits, own materials |
| | `authoring/` | Records and publishing (`authoring.ts`, `store.ts`), a lesson's saves and narration (`composing-routes.ts`, `sources.ts`) |
| | `lectures/` | A lecture's files and its narration |
| | `storage/` | What uses each stored file, and a member's text |
| `practice/` | | What is offered (`offers.ts`), how each kind of attempt starts (`origins.ts`), the attempts (`repository.ts`), exams, and a learning's mistakes |
| `management/` | `people/`, `content/`, `organizations/` | People, groups, roles and requests; collections, practice sets, exams and materials with their publication; organizations, their settings and quotas, and sign-in providers for operators |
| `mcp/` | | The API called in-process as a person or an agent (`app-call.ts`), the server, the consent page, and pictures of a draft page |
| | `tools/` | The tools of agents, which the assistant uses too: reading (`look.ts`), preparing (`prepare.ts`), managing (`manage.ts`) and the guide |
| `assistant/` | | The routes of the assistant ([assistant.md](platform/assistant.md)) |
| | `answers/` | What the page shows, how each job is done, the one agent loop (`run.ts`), the Durable Object of each conversation in which it runs (`conversation-run.ts`), and the rule that it gives no answer away (`waiting.ts`) |
| | `conversations/` | What is kept of them, changes with their Undo, and speech |
| `export/` | | A member's own data, page by page |

`schema.sql` is all a new deployment starts from. It checks structure only; code lists and limits live in the shared contract. `scripts/` has the first operator's link, recovery links, the sample course loaded through the site's own calls, the local site, and the tutor's cases with a real model. `tests/` has unit tests in Node, integration tests on workerd, and the CPU budget, which runs last and alone.

### Frontend: `frontend/src`

| Module | Folder | What it holds |
| --- | --- | --- |
| `ui/` | `page/`, `lists/`, `controls/`, `overlays/`, `notices/` | The templates every page stands on, one control for each common action, dialogs and sheets, and what a page says of itself |
| | `text/`, `question/` | Markdown, names from the content, and a question to answer or review |
| | `documents/`, `audio/` | Documents, slides and pictures read in the browser; the one speech output |
| | `components/` | Generated (`pnpm --dir frontend run ui:add`) |
| `app/` | `shell/` | The frame every page stands in: the areas (`areas.ts`), the sidebar, the command menu, phone navigation. `router.ts` stands above it |
| | `access/`, `sign-in/` | Who and where: `session.ts`, `organization.ts`, `pageAccess.ts` with `AccessGate`, roles in words, locked content; the ways to sign in |
| | `requests/` | What an organization's pages read and save, and how long it is kept (`data.ts`), `http.ts`, one request with its message (`useRequestTask.ts`), a record read whole (`paging.ts`), and how a read and a list show |
| | `forms/`, `content/` | An editor's draft and a part of a shared record; what several features show of courses, sets, exams and materials |
| `lesson/` | `player/` | Plays a lesson for everyone, on a page of its own or as a picture |
| | `objects/`, `board/` | One view of each kind of object; the surface under them, with its camera and gestures |
| `assistant/` | `panel/`, `entries/` | The assistant beside every page, and the ways to begin with it. A page says what is open on it with `place.ts` |
| `features/learning/` | `home/`, `explore/`, `course/`, `overview/`, `path/`, `lectures/`, `mistakes/`, `materials/` | What learners see |
| | `authoring/` | The editor of a learning: `learning/`, `syllabus/`, `lecture/` and its `storyboard/` |
| `features/practice/` | `offers/`, `attempt/` | Sets, exams and records, and one page for every attempt |
| `features/teach/` | `courses/`, `records/`, `materials/`, `questions/` | Courses and what is in them, publishing and deleting |
| `features/people/` | `people/`, `groups/`, `roles/`, `requests/` | Whom an organization has, and what they may do |
| `features/settings/`, `features/ai/` | | An organization's settings, by section; its AI (`parts.ts` lists each part, with a folder each) |
| `features/account/` | `entry/`, `settings/`, `agents/`, `policies/` | The front door and joining, one's own account, connected agents, policies |
| `i18n/` | | One complete module per language; `en.ts` is the schema |

Features never import each other. `ui/`, `app/`, `lesson/` and `assistant/` serve them and import none. `scripts/` at the root deploys and lists licences, and `tutor-skills/` has example ways of teaching, which the local site imports.

## Where features and settings belong

- **Learn, Teach and Manage** are the areas of an organization ([pages.md](platform/pages.md)). `app/shell/areas.ts` lists the pages of each and the permissions that open them.
- **What an organization decides** is in Manage: *Settings* (languages, joining, limits, retention, agents, subjects) and *AI* (models, keys, instructions, ways of teaching, allowance, voices and images).
- **What belongs to a person** in every organization is in their account: sign-in methods, connected agents, appearance, and their own data.
- **What an operator decides for each environment** is in Wrangler variables and secrets, such as the allowed provider endpoints and `CONFIG_ENCRYPTION_KEY`, which seals the secrets kept in D1.

Built in the Worker, still without a page: the audit log, a member's and a group's quotas, lecture feedback, the note on closed content, and sign-in providers.
