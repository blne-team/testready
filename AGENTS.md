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
- **AI:** Vercel AI SDK (`ai`) with official provider adapters for OpenAI, Anthropic, Google, DeepSeek and OpenRouter, `@ai-sdk/openai-compatible` for other endpoints, and Cloudflare Workers AI through the Agents SDK (`agents/models/ai-sdk`). Tool inputs use Zod schemas.
- **Shared contracts:** `packages/shared` (`@testready/shared`) holds browser-visible types, limits and capability predicates.
- **Package management:** one pnpm workspace (`frontend`, `workers`, `packages/shared`) and one lockfile. Both apps import the shared contract as `@testready/shared`; the seed catalog is `@testready/shared/catalog`.

## Source layout

```text
frontend/src/
  main.ts, App.vue
  app/          router, shell (AppShell, StaffWorkspace), session store, HTTP client (hostedRequest, hostedStream), theme, navigation
  features/     catalog, practice, learning, search, generate, manage, ai-settings, account
                Each feature owns its views, composables and api.ts. Features never import other features.
  tutor/        tutor panel, composer, exchange rendering, TutorChat, useTutorConversation (drafts, retries, streamed text)
  ui/           shared presentation: MarkdownText, question rendering, lesson text and media, document text extraction
  ui/components/ generated shadcn-vue components (`pnpm ui:add`); never edited by hand
  i18n/         one module per locale; en.ts defines MessageKey
packages/shared/src/   API contracts: saas.ts, learning.ts, tutor-media.ts, hosted-ai.ts (provider catalogue), study-material.ts, ...
workers/
  src/site.ts   public Worker: assets, login rate limit, HSTS, forwards /api/v1/* to the application Worker
  src/app.ts    application Worker: middleware, error mapping, route mounting, scheduled cleanup
  src/platform/ http helpers, identity and sessions, OIDC, auth routes, route authorization, policy, SQL access predicates
  src/ai/       provider registry and model handles (model.ts), profiles and group routing (settings.ts), credentials, AI routes
  src/catalog/  catalog repository, question search, study-material text, draft questions, question generation
  src/tutor/    agent loop and tools (agent.ts), streamed runs and traces (run.ts), history, retrieval and citations, speech, canvas proposals
  src/learning/ guided and personal spaces, sessions, canvases, lesson media, export
  src/practice/ practice routes, attempts, repository, short-answer grader, Practice Tutor routes and history
  src/tools/    search, citation pages and generation routes
  src/management/ staff routes and repository
  schema.sql    D1 schema; scripts/ seed generator and local preview; tests/ Worker/D1 integration suite
```

Worker modules depend only downward: `platform → ai → catalog → tutor → learning → practice / tools → management → app`. Practice reads Learning's published teaching guides; nothing in Learning imports Practice.

## AI providers and the tutor

- A model profile selects a provider (`hostedAiProviders` in `packages/shared/src/hosted-ai.ts`), an approved endpoint, a credential and a model. `workers/src/ai/model.ts` maps each provider to its official AI SDK adapter; add a provider there and in the shared catalogue, not with endpoint checks.
- Deployments approve exact endpoint base URLs in `AI_ALLOWED_ENDPOINTS`. Provider requests refuse redirects.
- The tutor (`workers/src/tutor/agent.ts`) runs `streamText` with typed tools (calculator, catalog search, study-material search, the learner's recent practice mistakes) for up to two tool rounds. Retrieval and tool results are rechecked against live access before a reply is released or recorded.
- Tutor replies stream as Server-Sent Events: `text` and `reset` events carry the reply as it is generated, then one `reply` event carries the authorized, recorded turn (or one `error` event). Failures before inference keep their HTTP status. The event types live in `packages/shared/src/tutor-media.ts`.
- Tutor skills (`workers/src/tutor/skills.ts`) follow the Agent Skills pattern: the catalogue (name and description) is in the tutor's instructions, and `use_skill` returns a skill's instructions on demand. Add behaviours as skills, not as UI buttons or request modes.
- Every tutor run records a trace (`practice_tutor_runs` or `tutor_runs`). Retention comes from `ai_trace_settings` (managers set the days in AI Config) and the scheduled cleanup applies it. Conversation content (prompt, tool calls and results, reply) is stored in the `content` column only while the learner's `save_ai_conversations` preference is on; the check runs inside the write.
- Media capabilities live in `workers/src/ai/capabilities.ts`: `synthesizeSpeech`, `transcribeAudio` and `createImages` call the AI SDK's `generateSpeech`, `transcribe` and `generateImage` with the provider configured in `AI_CAPABILITIES`. Fish Audio is implemented as AI SDK speech and transcription models in `ai/fish-audio.ts`. The tutor's `generate_image` tool is offered only when an image provider is configured and the learner holds `images.generate`.
- Voice is optional for learners. Read aloud (`speech.use`) and the microphone appear only when the site configures speech or transcription; typing always works.

## Where features and settings belong

- **Learner pages** (top navigation; a bottom bar on phones): Exams, Learning, My practice, Records, and Generate or Search when granted. Staff reach the manager workspace from the same header (the account menu on phones). AI help lives inside these pages; behaviours such as study guides or quizzes are tutor skills, not page buttons.
- **Settings** (account menu): preferences of the signed-in account only, grouped as *Privacy & data* (save AI conversations, export my learning data) and *Appearance* (language among the site's offered languages, theme, accent).
- **Manager workspace**, grouped in `frontend/src/app/navigation.ts` by what each area governs:
  - *Content*: collections and their learning spaces, lessons, materials and practice sets.
  - *People*: accounts and learner groups.
  - *AI*: model profiles, site default, keys and group routing.
  - *Data & privacy*: conversation retention, tutor reports and the audit log.
  - *Site*: the interface languages offered to visitors and the default language (owner-only, stored in D1 and delivered with `GET /auth/session` so it applies before sign-in).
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
- **Minimize Worker calls.** Workers bill per request. Prefer front-end state for UI-only behaviour, avoid polling and repeated fetches, and combine requests where the data is needed together.
- **Uploaded documents are read in the browser** (`ui/documentText.ts`, `ui/pdfText.ts`); only extracted text reaches the Worker.
- **Build pages from the design system.** Compose shadcn-vue components from `ui/components` and lucide icons, styled with theme tokens (`bg-primary`, `text-muted-foreground`). Customize through `ui/theme.css` or a wrapper component, not by editing generated files. `pnpm lint` rejects heroicons, the legacy `btn-*`, `card-*`, `input-outlined` and `workspace-*` classes, inline styles and raw `--md-*` values outside the pages listed as not yet migrated.
- **AI-authored Markdown** renders through `ui/MarkdownText.vue` (markdown-it, KaTeX, highlight.js, Mermaid in strict mode, DOMPurify). Streaming mode skips math and diagrams until the reply is complete.
- **Private learner data stays in memory** in the browser and is cleared on sign-out, account change and session expiry. Local storage holds only locale, theme and cookie consent.
