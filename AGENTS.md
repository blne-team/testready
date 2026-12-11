# AGENTS.md

Architecture reference for **TestReady**, a multi-user exam-preparation SaaS that runs on Cloudflare.

## Release target

TestReady ships only as a responsive website: a Vue app served by a public Cloudflare Worker, and a private application Worker backed by D1, R2 and KV. Follow the [deployment guide](DEPLOYMENT.md) and the [release checks](SAAS_DESIGN.md#implementation-sequence-and-release-gates).

## Working on hosted features

- Identify the learners, staff roles and groups a feature affects before designing it. Account for their workflows, exam catalog, locale, permissions and configuration. Give participants a usable default and add settings where requirements differ.
- Reuse the existing account, group and collection policies. Define the scope of each setting and how defaults and overlapping group assignments resolve. Enforce access and shared configuration in the application Worker, and keep learner data and provider credentials within their authorized scope.
- Verify workflows with distinct accounts or groups, including the default and restricted cases, and overlapping memberships when a feature resolves group settings. Use the seeded local preview for development.
- Build for production: no special cases keyed on hostnames or vendors, no magic numbers inside handlers, no compatibility shims. Put varying behaviour in typed settings or configuration and named limits in shared contracts. Prefer a maintained library over hand-written infrastructure.
- Read [SAAS_DESIGN.md](SAAS_DESIGN.md) for data ownership, provider routing and deployment, and [AUTHORIZATION_DESIGN.md](AUTHORIZATION_DESIGN.md) for identity, roles, group permissions and collection access. [GLOSSARY.md](GLOSSARY.md) defines the domain terms.

## Tech stack

- **Frontend:** Vue 3, Vite, Pinia, Vue Router (hash history), TypeScript, Tailwind CSS 4, and shadcn-vue components (reka-ui, lucide icons) themed from the Material You tonal palette in `ui/theme.css`.
- **Workers:** Hono on Cloudflare Workers, D1 (SQLite), private R2 buckets for lecture recordings and narration clips (`LECTURE_RECORDINGS`), material documents (`MATERIAL_DOCUMENTS`), board and lecture images (`BOARD_MEDIA`) and practice question images (`QUESTION_MEDIA`), KV for agent OAuth state (`OAUTH_KV`), rate-limit bindings. TestReady admits people itself: staff-issued one-time links and passkeys through `@simplewebauthn/server` and `@simplewebauthn/browser`, and optional Google, Microsoft or other OpenID Connect sign-in through `openid-client`, with providers the owner manages under Site → Sign-in; it sends no email. `markdown-it` turns analyses into plain board text, `@11ty/gray-matter` parses `SKILL.md`, and `stopword` builds passage search terms.
- **Agents (MCP):** `@modelcontextprotocol/sdk` mounted with `@hono/mcp` serves the MCP server; `@cloudflare/workers-oauth-provider` serves OAuth discovery, client registration, tokens and refresh.
- **AI:** `@earendil-works/pi-ai` and `@earendil-works/pi-agent-core` pinned to 1.8.x. The provider registry uses pi's text adapters and model catalogue. Tutor tools use Zod-derived JSON Schemas. Image generation uses pi-image and voice uses guarded HTTP.
- **Shared contracts:** `packages/shared` (`@testready/shared`) holds browser-visible types, limits and capability predicates.
- **Package management:** one pnpm workspace (`frontend`, `workers`, `packages/shared`) and one lockfile. Both apps import the shared contract as `@testready/shared`.

## Source layout

```text
frontend/src/
  main.ts, App.vue
  app/          router, shell (AppShell, StaffWorkspace), session store, HTTP client (hostedRequest, hostedStream, typed error codes),
                useRequestTask (one request at a time with its outcome message), sign-in (SignInOptions, ProviderButtons,
                passkeys.ts, providerSignIn.ts), the practice attempt client and start handoff (attempts.ts, practiceHandoff.ts)
                shared by Practice, lectures and Exams, navigation
  features/     exams, practice, learning, search, generate, manage, ai-settings, tutor-skills, data-privacy, site-settings,
                account (Settings with Sign-in methods and Connected agents, the join page `/join`, the provider sign-in return
                page `/signed-in`, the agent consent page `/connect`, policies)
                Each feature owns its views, composables and api.ts. Features never import other features.
  tutor/        tutor panel, composer, exchange rendering, TutorChat, useTutorConversation (drafts, retries, streamed text)
  ui/           shared presentation: MarkdownText, question rendering, lecture media, document text extraction, theme
  ui/components/ generated shadcn-vue components (`pnpm ui:add`); never edited by hand
  i18n/         one complete module per locale; en.ts defines MessageKey and the others are typed Messages
packages/shared/src/   API contracts: saas.ts (accounts, permissions, agent access, page and body limits), errors.ts (every Worker error
                       code), search.ts, learning.ts, learning-canvas.ts (canvas items and anchors), lecture-deck.ts (slide layouts, narration beats and limits),
                       lecture-recording.ts, tutor-media.ts, hosted-ai.ts (provider catalogue), study-material.ts, ...
workers/
  src/site.ts   public Worker: assets, rate limits on passkey sign-in, one-time links, provider sign-in and agent OAuth, HSTS, strips the agent session header, forwards
                /api/v1/* and the OAuth discovery paths to the application Worker
  src/app.ts    application Worker: middleware, error mapping, route mounting, the OAuth provider, scheduled cleanup
  src/platform/ http helpers and error mapping (http.ts), request plumbing (request.ts: AccountRepository, idParam,
                numberParam, keysetCursor, parsed), audit entries (audit.ts), identity and sessions, one-time account links, passkeys, sign-in providers, auth routes,
                route authorization, policy, SQL access predicates, manager grants (staff-grants.ts), site settings
                (site-languages.ts, site-sign-in.ts, trace-retention.ts), learning visibility (readable learnings and lectures), stored objects (serveStoredObject, sweepBucket),
                agent endpoints and the agent session header
  src/ai/       provider registry and model handles (model.ts), profiles and group routing (settings.ts), credentials, AI routes,
                the learner's model under the daily allowance (learner-model.ts)
  src/catalog/  catalog repository and the latest-release predicate, grading shared by Practice and lecture quizzes (grading.ts),
                question search, study-material passages and citations (materials.ts), passage text (material-text.ts),
                material documents, draft questions, question generation
  src/tutor/    agent loop and tools (agent.ts), streamed runs and traces (run.ts), history, retrieval and citations, steering, speech, board tools
  src/learning/ learnings for learners (repository.ts: overview, lectures, lecture layers, progress), learner boards and
                materials, the per-kind board rules (board-kinds.ts), Mistake boards, lecture quizzes, authoring for staff and
                owners (authoring-store.ts: roles and the one lecture readiness rule; authoring.ts: CRUD, syllabus order and
                publishing; authoring-sources.ts: planner and drafter sources, guarded deck saves; authoring-input.ts: request
                schemas MCP tools reuse), syllabus planner, lecture deck drafter, slide images, sessions, tutor canvas output,
                board images, lecture recordings and keyset-paged export
  src/practice/ practice routes, attempts (one engine for practice modes and timed exams), exams, repository, Practice Tutor routes and history
  src/tools/    search, citation pages and generation routes
  src/management/ staff routes and repository, site language and data retention routes
  src/mcp/      MCP server and tools (server.ts), OAuth consent API (consent.ts), connected agents in Settings (connections.ts)
  schema.sql    D1 schema, all a new deployment starts from (it has no content); scripts/ catalog SQL (catalog-sql.mjs: the test
                fixture, or `--course <dir>` for a course pack kept outside the repository, shaped by catalog/learning-pack.ts),
                export-learning.mjs (a site's learning into a pack), owner-link.mjs and account-link.mjs (the SQL and one-time link
                that create or recover an owner, issued as the site issues links) and the local preview (preview-local.mjs,
                `--course <dir>`, which prints the preview people's links);
                tests/ Worker/D1 integration suite, including the course-pack loading test with its fixture pack, and a
                stand-in OpenID provider (tests/fixtures/identity-provider.ts)
scripts/        deploy-cf.sh (`pnpm check`, then deploy), fetch-ocr-models.mjs (pinned, checksum-verified OCR models)
```

Worker modules depend only downward: `platform → ai → catalog → tutor → learning → practice → tools → management → mcp → app`. Platform imports nothing above it: the AI layer adds `aiMedia` to Hono's context variables and gives the session route its tutor-model lookup. Tools reads an attempt's reviewed question from Practice to authorize a Practice Tutor citation. Practice reads a lecture's guide and cited sections for the Practice Tutor and checks a checkpoint's lecture through the platform visibility predicates. Learning reads its learners' checkpoint attempts in SQL for records and Mistake boards; nothing in Learning imports Practice.

## AI providers and the tutor

- A model profile selects a provider, approved endpoint, credential and model. The provider registry lives in `workers/src/ai/model.ts` and `packages/shared/src/hosted-ai.ts`. Saving or testing a profile requires a successful forced tool call. Learners need an assigned profile or a site default. Generation and short-answer grading each require one Zod-validated result tool.
- Deployments approve exact HTTPS endpoint base URLs in `AI_ALLOWED_ENDPOINTS` ([why not a wildcard](DEPLOYMENT.md#provider-endpoints)). Provider requests refuse redirects.
- The tutor (`workers/src/tutor/agent.ts`) uses pi's Agent to run the calculator, catalog and materials search, recent practice review, skill loading, image generation and board tools. It can continue until the model finishes within the shared step cap, the turn output budget and the learner's remaining daily allowance. Prompts put instructions and guide first, then context and earlier turns, followed by this turn's data and question. Pi places provider cache breakpoints. The Worker checks live access and evidence before recording and releasing the reply.
- Active run controls live in D1. The browser gets the run ID in `X-Tutor-Run` and can post a learner message or stop the run. The Agent claims messages before continuing and receives them through its steering queue. Stop aborts inference. Run completion clears the inbox. Daily usage uses provider counts or the shared bounded estimate for missing counts.
- Tutor streams send `text`, `reset` and `canvas` events, then one `reply` or `error`. Board tools operate on a working copy and limit edits to selected items and items added in the turn. Each board tool result lists collisions between the tutor's items and the rest of the board, so the tutor can tidy its layout. The tutor can place images it generates in the turn (stored with the board) and, on a lecture with a recording, clips that play it from a moment. Learners select part of a board by dragging a box, remove any selection (their items and kept tutor items) in one action, and can upload images. An image counts toward the board's limit while it is on the board or within `boardImageLimits.claimMs` of its upload; keeping or discarding a drawing retires its proposal. The learner can keep or discard the staged drawing, or pin a plain-text note. The server rechecks source access before applying the output.
- Tutor skills are `SKILL.md` documents stored in D1. The manager workspace's **Tutor skills** page imports, exports, edits, enables and tries skills. `ai.config.read` grants read access, and `ai.config.write` grants changes and trials. The prompt lists enabled names and descriptions, and `use_skill` loads the instructions. Reports count skills by ID.
- Every tutor run, of every kind, records a trace in `tutor_runs` through one lifecycle (`tutor/run.ts`); Search and Practice conversation turns share `tutor_turns`, and Learning chats keep their own turns. The owner sets retention under **Data & privacy**. Conversation content and stored steers follow the learner's **Save my tutor conversations** preference. SQL enforces the setting during writes and clears those fields when the learner opts out.
- Media capabilities are configured in `AI_CAPABILITIES`. Fish Audio, OpenAI and Google serve speech and transcription through guarded `fetch`. The `generate_image` tool calls pi-image's `generateImages()` and requires `images.generate`. The session response carries `account.tutorModel` (`{ acceptsImages }`, or null when no model is assigned and AI actions are hidden).
- Voice is optional for learners. Read aloud (`speech.use`) and the microphone appear only when the site configures speech or transcription; typing always works.
- Lecture narration is prepared, not spoken on demand: publishing a lecture (or `POST /learning/authoring/lectures/:id/narration`, the MCP `prepare_narration`) synthesizes each beat the deck lacks once, in the content language and the configured voice, into a clip named by the SHA-256 of provider, model, voice, language and text (`learning/narration-clips.ts`, `learning/lecture-narration.ts`). `LearningLecture.narration` and `LectureDraft.narration` map each slide to its beats' clips; every reader of the lecture plays them, with no `speech.use` grant. A provider failure leaves the lecture unpublished (`narration_failed`); a site without speech publishes without narration.

## Agents through MCP

- People connect agents such as Claude or Codex at `/api/v1/mcp`. An agent acts in its own row of `sessions` (the `agent_*` columns), created when the person allows it on the SPA's consent page (`/#/connect`, backed by `GET`/`POST /api/v1/oauth/consent`). Whatever ends the session ends the connection; **Settings → Connected agents** lists and disconnects them.
- Access is one level, chosen by the person: `learning:author` includes `learning:read`. Each MCP tool calls an application route in-process with the agent's session in `X-TestReady-Agent-Session`, which the public site strips from incoming requests; only routes that declare `{ agent }` admit it, so agents never publish, delete or reach Practice or account settings.
- Audit rows written for an agent carry its name in `manager_audit.agent_name`; connecting and disconnecting record `agent.connected` and `agent.disconnected`. The design is in [SAAS_DESIGN.md](SAAS_DESIGN.md#agents-through-mcp).

## Where features and settings belong

- **Learner pages** (top navigation; a bottom bar on phones): Exams, Learning, My practice, Practice Records, and Generate or Search when granted. Staff reach the manager workspace from the same header (the account menu on phones). AI help lives inside these pages; behaviours such as study guides or quizzes are tutor skills, not page buttons.
- **Settings** (account menu): preferences of the signed-in account only, grouped as *Sign-in methods* (the account's passkeys and linked Google or Microsoft accounts), *Privacy & data* (save tutor conversations, download my Learning and practice data), *Connected agents* (the MCP address, the account's agents and Disconnect) and *Appearance* (language among the site's offered languages, theme, accent).
- **Manager workspace**, grouped in `frontend/src/app/navigation.ts` by what each area governs:
  - *Content*: collections with their materials, practice sets, exams and learnings. A collection's **Learnings** tab lists its staff learnings and opens each in the learning editor (`/learning/:id/edit`), which staff and owners of their own learnings share. Its **Free preview** tab chooses the preview groups and items (`collection_preview_groups`, `collection_preview_items`), edited with the audience grant.
  - *People*: **Users** (invitations and their one-time links, suspension, recovery links, owner-only account deletion) and **Learner groups**.
  - *AI*: **Models** (profiles, site default and keys), **Group assignments** and **Tutor skills**.
  - *Data & privacy*: **Conversation records** retention (owner-only), **Tutor reports** (owner-only) and **Audit history**.
  - *Site*: the interface languages offered to visitors, the default language and the content language, and **Sign-in** (the sign-in providers with their encrypted client secrets, whether provider sign-ins may register accounts, the allowed email domains and the learner group registered accounts join); owner-only, stored in D1 and delivered with `GET /auth/session` so they apply before sign-in.
- **Deployment configuration** (Wrangler vars and secrets): what the operator decides per environment, such as allowed provider endpoints, media capability providers (`AI_CAPABILITIES`), `CONFIG_ENCRYPTION_KEY` (which seals the secrets staff save in D1) and keys.

Add a new entry where its scope and owner fit; don't attach site-wide policy to a feature page, or account preferences to the manager workspace.

## Commands

| Task | Command |
|------|---------|
| Install | `pnpm install` |
| Local preview with sign-in and seeded data | `pnpm dev:local` (port 8790, live frontend reload) or `pnpm preview:local`; open the printed links to create the preview learner's and owner's passkeys; add `--course <dir>` to seed a course pack instead of the test fixture |
| Course pack checks (in the pack, not the repo) | `node --test <dir>/*.test.ts` |
| Frontend type check | `pnpm --dir frontend run type-check` |
| Frontend build | `pnpm --dir frontend run build` |
| Design-system guard | `pnpm --dir frontend run lint` |
| Unused files, exports and dependencies | `pnpm --dir frontend run check:unused` |
| Add a shadcn-vue component | `pnpm --dir frontend run ui:add <component>` |
| Worker type check | `pnpm --dir workers typecheck` |
| Worker/D1 integration tests | `pnpm --dir workers test` |
| Shared contract tests | `node --test packages/shared/tests/*.test.ts` |
| Every release check (what CI and the deploy script run) | `pnpm check` |
| Release a version (CI checks the tag, then publishes a GitHub Release) | `git tag vX.Y.Z && git push origin vX.Y.Z` |
| Deploy | `bash scripts/deploy-cf.sh <app-config> <site-config>` |

For hosted changes, run the Worker integration tests and both type checks; for frontend changes, also the design-system guard and the unused-code check. `.github/workflows/checks.yml` runs every check on pushes to `main` and on pull requests, with the Worker tests split across runners.

## Conventions

- **Authorization lives in the Worker and in SQL.** Routes declare a named operation through `hostedRoute`, and a route the MCP tools call also declares the agent access it admits (`{ agent: 'learning:read' | 'learning:author' }`); every other route refuses agent sessions. Repositories filter reads and condition writes with the predicates in `platform/access-sql.ts`; guarded writes use D1 `batch()` with revision checks, and audited changes add `auditStatement` (`platform/audit.ts`) to the same batch.
- **Input is read once, at the route.** Each body is one strict zod schema read with `parsed(c, schema)`; route and query parameters go through `idParam`, `numberParam` and `keysetCursor` (`platform/request.ts`). Authorization and integrity are checked once, in SQL.
- **Bounded requests and pages.** `hostedRoute` applies `requestBodyLimits.default` to every route that can carry a body; a route that accepts more names its own `requestBodyLimit`. Page sizes and search counts come from the shared limits (`pageLimits`, `searchLimits`, `learningExportLimits`); read `size + 1` rows and split them with `pageOf`. A paged list takes the `cursor` query value and answers `nextCursor`, null on its last page. Error responses use a code from `hostedErrorCodes` (`packages/shared/src/errors.ts`).
- **Ids are UUIDv7.** Create record and request ids with `newId()` from `@testready/shared` (the `uuid` package's `v7()`), in the browser, the Worker, seeds and tests. Ids sort by creation time, so lists in creation order page by id alone; lists ordered by `updated_at` keep `(updated_at, id)`. Validate ids with the shared `uuidPattern`, which accepts any RFC 9562 version.
- **One content language.** Study content is never translated. Exams, lectures, practice sets and materials are written in the site's content language (`SiteLanguages.contentLocale`, set on the Languages page); content elements bind `i18n.content` for `lang` and direction. Only the interface chrome is translated, and tutor replies, speech and transcription follow the learner's interface language.
- **Minimize Worker calls.** Workers bill per request. Prefer front-end state for UI-only behaviour, avoid polling and repeated fetches, and combine requests where the data is needed together.
- **Uploaded documents are parsed in the browser** (`ui/documentText.ts`, `ui/pdfText.ts`); the Worker receives their text. The only files it stores are in private R2: a material's original PDF (`MATERIAL_DOCUMENTS`), lecture recordings and narration clips (`LECTURE_RECORDINGS`), board and lecture images (`BOARD_MEDIA`) and practice question images (`QUESTION_MEDIA`). Each is served through `serveStoredObject` after an access check and swept by `sweepBucket` once nothing names it.
- **Build pages from the design system.** Compose shadcn-vue components from `ui/components` and lucide icons, styled with theme tokens (`bg-primary`, `text-muted-foreground`). A domain concept (exam, learning, lecture, board, material, collection, practice set and so on) always takes its icon from `ui/domainIcons.ts`, so each concept looks the same everywhere and no two share one. Customize through `ui/theme.css` or a wrapper component, not by editing generated files. `pnpm lint` rejects heroicons, the legacy `btn-*`, `card-*`, `input-outlined` and `workspace-*` classes, inline styles and raw `--md-*` values.
- **AI-authored Markdown** renders through `ui/MarkdownText.vue` (markdown-it, KaTeX, highlight.js, Mermaid in strict mode, DOMPurify). Streaming mode skips math and diagrams until the reply is complete.
- **Private learner data stays in memory** in the browser and is cleared on sign-out, account change and session expiry. Local storage holds only locale, theme and accent, and nothing uses session storage; the only cookies are the Worker's HttpOnly passkey-ceremony, provider sign-in, session and agent-consent cookies. The privacy policies (`features/account/policies`) say so in every locale.
