# AGENTS.md

Architecture reference for **TestReady**, a multi-user exam-preparation SaaS that runs on Cloudflare.

## Release target

TestReady ships only as a responsive website: a Vue app served by a public Cloudflare Worker, and a private application Worker backed by D1 and R2. Follow the [deployment instructions](README.md#deploy-testready-on-cloudflare) and the [release checks](SAAS_DESIGN.md#implementation-sequence-and-release-gates).

## Working on hosted features

- Identify the learners, staff roles and groups a feature affects before designing it. Account for their workflows, exam catalog, locale, permissions and configuration. Give participants a usable default and add settings where requirements differ.
- Reuse the existing account, group and collection policies. Define the scope of each setting and how defaults and overlapping group assignments resolve. Enforce access and shared configuration in the application Worker, and keep learner data and provider credentials within their authorized scope.
- Verify workflows with distinct accounts or groups, including the default and restricted cases, and overlapping memberships when a feature resolves group settings. Use the seeded local preview for development.
- Build for production: no special cases keyed on hostnames or vendors, no magic numbers inside handlers, no compatibility shims. Put varying behaviour in typed settings or configuration and named limits in shared contracts. Prefer a maintained library over hand-written infrastructure.
- Read [SAAS_DESIGN.md](SAAS_DESIGN.md) for data ownership, provider routing and deployment, and [AUTHORIZATION_DESIGN.md](AUTHORIZATION_DESIGN.md) for identity, roles, group permissions and collection access. [GLOSSARY.md](GLOSSARY.md) defines the domain terms.

## Tech stack

- **Frontend:** Vue 3, Vite, Pinia, Vue Router (hash history), TypeScript, Tailwind CSS 4, and shadcn-vue components (reka-ui, lucide icons) themed from the Material You tonal palette in `ui/theme.css`.
- **Workers:** Hono on Cloudflare Workers, D1 (SQLite), R2 for lesson media, rate-limit bindings, Cloudflare Access as the OIDC provider through `openid-client`.
- **AI:** `@earendil-works/pi-ai` and `@earendil-works/pi-agent-core` pinned to 1.8.x. The provider registry uses pi's text adapters and model catalogue. Tutor tools use Zod-derived JSON Schemas. Image generation uses pi-image and voice uses guarded HTTP.
- **Shared contracts:** `packages/shared` (`@testready/shared`) holds browser-visible types, limits and capability predicates.
- **Package management:** one pnpm workspace (`frontend`, `workers`, `packages/shared`) and one lockfile. Both apps import the shared contract as `@testready/shared`; the seed catalog is `@testready/shared/catalog`.

## Source layout

```text
frontend/src/
  main.ts, App.vue
  app/          router, shell (AppShell, StaffWorkspace), session store, HTTP client (hostedRequest, hostedStream, typed error codes),
                useRequestTask (one request at a time with its outcome message), theme, navigation
  features/     catalog, practice, learning, search, generate, manage, ai-settings, data-privacy, site-settings, account
                Each feature owns its views, composables and api.ts. Features never import other features.
  tutor/        tutor panel, composer, exchange rendering, TutorChat, useTutorConversation (drafts, retries, streamed text)
  ui/           shared presentation: MarkdownText, question rendering, lesson text and media, document text extraction
  ui/components/ generated shadcn-vue components (`pnpm ui:add`); never edited by hand
  i18n/         one module per locale; en.ts defines MessageKey
packages/shared/src/   API contracts: saas.ts (accounts, permissions, page and body limits), errors.ts (every Worker error code), search.ts,
                       learning.ts, tutor-media.ts, hosted-ai.ts (provider catalogue), study-material.ts, ...
workers/
  src/site.ts   public Worker: assets, login rate limit, HSTS, forwards /api/v1/* to the application Worker
  src/app.ts    application Worker: middleware, error mapping, route mounting, scheduled cleanup
  src/platform/ http helpers, identity and sessions, OIDC, auth routes, route authorization, policy, SQL access predicates
  src/ai/       provider registry and model handles (model.ts), profiles and group routing (settings.ts), credentials, AI routes
  src/catalog/  catalog repository and the latest-release predicate, question search, study-material passages and citations
                (materials.ts), passage text (material-text.ts), draft questions, question generation
  src/tutor/    agent loop and tools (agent.ts), streamed runs and traces (run.ts), history, retrieval and citations, steering, speech, board tools
  src/learning/ guided and personal spaces (hierarchy.ts: visibility by outline, branch or single space), sessions, canvases,
                lesson media, keyset-paged export
  src/practice/ practice routes, attempts, repository, short-answer grader, Practice Tutor routes and history
  src/tools/    search, citation pages and generation routes
  src/management/ staff routes and repository, site language and data retention routes
  schema.sql    D1 schema; scripts/ seed generator and local preview; tests/ Worker/D1 integration suite
scripts/        deploy-cf.sh (release checks, then deploy), fetch-ocr-models.mjs (pinned, checksum-verified OCR models)
```

Worker modules depend only downward: `platform → ai → catalog → tutor → learning → practice / tools → management → app`. Practice reads Learning's published teaching guides; nothing in Learning imports Practice.

## AI providers and the tutor

- A model profile selects a provider, approved endpoint, credential and model. The provider registry lives in `workers/src/ai/model.ts` and `packages/shared/src/hosted-ai.ts`. Saving or testing a profile requires a successful forced tool call. Learners need an assigned profile or a site default. Generation and short-answer grading each require one Zod-validated result tool.
- Deployments approve exact HTTPS endpoint base URLs in `AI_ALLOWED_ENDPOINTS`. A wildcard lets anyone holding `ai.config.write` route learner data to any public HTTPS endpoint. Provider requests refuse redirects.
- The tutor (`workers/src/tutor/agent.ts`) uses pi's Agent to run the calculator, catalog and materials search, recent practice review, skill loading, image generation and board tools. It can continue until the model finishes within the shared step cap, the turn output budget and the learner's remaining daily allowance. Prompts put instructions and guide first, then context and earlier turns, followed by this turn's data and question. Pi places provider cache breakpoints. The Worker checks live access and evidence before recording and releasing the reply.
- Active run controls live in D1. The browser gets the run ID in `X-Tutor-Run` and can post a learner message or stop the run. The Agent claims messages before continuing and receives them through its steering queue. Stop aborts inference. Run completion clears the inbox. Daily usage uses provider counts or the shared bounded estimate for missing counts.
- Tutor streams send `text`, `reset` and `canvas` events, then one `reply` or `error`. Board tools operate on a working copy and limit edits to selected items and items added in the turn. The learner can keep or discard the staged drawing, or pin a plain-text note. The server rechecks source access before applying the output.
- Tutor skills are `SKILL.md` documents stored in D1. The manager workspace's **Tutor skills** page imports, exports, edits, enables and tries skills. `ai.config.read` grants read access, and `ai.config.write` grants changes and trials. The prompt lists enabled names and descriptions, and `use_skill` loads the instructions. Reports count skills by ID.
- Every tutor run records a trace (`practice_tutor_runs` or `tutor_runs`). The owner sets retention under **Data & privacy**. Conversation content and stored steers follow the learner's **Save my tutor conversations** preference. SQL enforces the setting during writes and clears those fields when the learner opts out.
- Media capabilities are configured in `AI_CAPABILITIES`. Fish Audio, OpenAI and Google serve speech and transcription through guarded `fetch`. The `generate_image` tool calls pi-image's `generateImages()` and requires `images.generate`. The session response includes whether the assigned model accepts image input.
- Voice is optional for learners. Read aloud (`speech.use`) and the microphone appear only when the site configures speech or transcription; typing always works.

## Where features and settings belong

- **Learner pages** (top navigation; a bottom bar on phones): Exams, Learning, My practice, Records, and Generate or Search when granted. Staff reach the manager workspace from the same header (the account menu on phones). AI help lives inside these pages; behaviours such as study guides or quizzes are tutor skills, not page buttons.
- **Settings** (account menu): preferences of the signed-in account only, grouped as *Privacy & data* (save AI conversations, export my learning data) and *Appearance* (language among the site's offered languages, theme, accent).
- **Manager workspace**, grouped in `frontend/src/app/navigation.ts` by what each area governs:
  - *Content*: collections and their learning spaces, lessons, materials and practice sets.
  - *People*: accounts (including owner-only account deletion) and learner groups.
  - *AI*: model profiles, site default, keys and group routing.
  - *Data & privacy*: conversation retention (owner-only), tutor reports and the audit log.
  - *Site*: the interface languages offered to visitors, the default language and the content language (owner-only, stored in D1 and delivered with `GET /auth/session` so it applies before sign-in).
- **Deployment configuration** (Wrangler vars and secrets): what the operator decides per environment, such as allowed provider endpoints, media capability providers (`AI_CAPABILITIES`) and keys.

Add a new entry where its scope and owner fit; don't attach site-wide policy to a feature page, or account preferences to the manager workspace.

## Commands

| Task | Command |
|------|---------|
| Install | `pnpm install` |
| Local preview with sign-in and seeded data | `pnpm dev:local` (port 8790, live frontend reload) or `pnpm preview:local` |
| Frontend type check | `pnpm --dir frontend run type-check` |
| Frontend build | `pnpm --dir frontend run build` |
| Design-system guard | `pnpm --dir frontend run lint` |
| Unused files, exports and dependencies | `pnpm --dir frontend run check:unused` |
| Add a shadcn-vue component | `pnpm --dir frontend run ui:add <component>` |
| Worker type check | `pnpm --dir workers typecheck` |
| Worker/D1 integration tests | `pnpm --dir workers test` |
| Shared contract tests | `node --test packages/shared/tests/*.test.ts` |
| Deploy | `bash scripts/deploy-cf.sh <app-config> <site-config>` |

For hosted changes, run the Worker integration tests and both type checks; for frontend changes, also the design-system guard and the unused-code check.

## Conventions

- **Authorization lives in the Worker and in SQL.** Routes declare a named operation through `hostedRoute`. Repositories filter reads and condition writes with the predicates in `platform/access-sql.ts`; guarded writes use D1 `batch()` with revision checks.
- **Bounded requests and pages.** `hostedRoute` applies `requestBodyLimits.default` to every route that can carry a body; a route that accepts more names its own `requestBodyLimit`. Page sizes and search counts come from the shared limits (`pageLimits`, `searchLimits`, `learningExportLimits`); read `size + 1` rows and split them with `pageOf`. Error responses use a code from `hostedErrorCodes` (`packages/shared/src/errors.ts`).
- **Ids are UUIDv7.** Create record and request ids with `newId()` from `@testready/shared` (the `uuid` package's `v7()`), in the browser, the Worker, seeds and tests. Ids sort by creation time, so lists in creation order page by id alone; lists ordered by `updated_at` keep `(updated_at, id)`. The Worker's `uuid` validator accepts any RFC 9562 version.
- **One content language.** Study content is never translated. Exams, lessons, practice sets and materials are written in the site's content language (`SiteLanguages.contentLocale`, set on the Languages page); content elements bind `i18n.content` for `lang` and direction. Only the interface chrome is translated, and tutor replies, speech and transcription follow the learner's interface language.
- **Minimize Worker calls.** Workers bill per request. Prefer front-end state for UI-only behaviour, avoid polling and repeated fetches, and combine requests where the data is needed together.
- **Uploaded documents are read in the browser** (`ui/documentText.ts`, `ui/pdfText.ts`); only extracted text reaches the Worker.
- **Build pages from the design system.** Compose shadcn-vue components from `ui/components` and lucide icons, styled with theme tokens (`bg-primary`, `text-muted-foreground`). Customize through `ui/theme.css` or a wrapper component, not by editing generated files. `pnpm lint` rejects heroicons, the legacy `btn-*`, `card-*`, `input-outlined` and `workspace-*` classes, inline styles and raw `--md-*` values outside the pages listed as not yet migrated.
- **AI-authored Markdown** renders through `ui/MarkdownText.vue` (markdown-it, KaTeX, highlight.js, Mermaid in strict mode, DOMPurify). Streaming mode skips math and diagrams until the reply is complete.
- **Private learner data stays in memory** in the browser and is cleared on sign-out, account change and session expiry. Local storage holds only locale, theme and cookie consent.
