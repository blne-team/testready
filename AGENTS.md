# TestReady

TestReady is a place to learn any subject. People and their AI agents write courses; learners study them on a board that a lesson builds up step by step, and a tutor teaches on that same board. It is a hosted website: a Vue app served by a public Cloudflare Worker, and a private Hono application Worker with D1, R2 and KV.

What we build for:

- **Active learning.** The learner predicts, answers, draws and asks. The tutor suggests and explains; the learner stays in charge of their work.
- **Many organizations on one platform,** each with its own people, content, roles and AI keys. We are redesigning toward this now.
- **Agents as colleagues.** An agent someone connects through MCP prepares courses and helps run the organization, in the roles its person gives it and never beyond their own. Teaching learners is our own tutor's.

## The redesign

The code is single-tenant until phase 1, organizations and access, lands. [design/README.md](design/README.md) says what is built and what comes next, and [design/platform-redesign.md](design/platform-redesign.md#build-order) numbers the phases.

- **For phase 1,** read [organizations](design/platform/organizations.md), [access](design/platform/access.md), [what becomes of each table](design/platform/data-model.md) and the [models](design/models/README.md) with [schema.sql](workers/schema.sql). Follow them. When the code shows a design to be wrong, say so and fix the design in the same change.
- **Replace, never layer.** No data migration, compatibility shim, feature flag for the old way or second path. A phase starts from an empty database and deletes the code it replaces. The production database stays until the owner asks for it to go.
- Build only the phase that was agreed. Ask before starting another.

## Commands

Run from the repository root with pnpm (Node 24).

| Task | Command |
| --- | --- |
| Install | `pnpm install` |
| Local site with sign-in and sample data, port 8790 | `pnpm dev:local` (live reload) or `pnpm preview:local` (production build) |
| Type checks | `pnpm --dir workers typecheck` · `pnpm --dir frontend run type-check` · `pnpm --filter @testready/shared run typecheck` |
| Worker tests: some files, one test, or all | `pnpm --dir workers test tests/<name>.test.ts` · add `-t "<part of its name>"` · `pnpm --dir workers test` |
| Frontend tests and design-system lint | `pnpm --dir frontend run test` · `pnpm --dir frontend run lint` |
| Journeys in a real browser, as several kinds of learner: all, one kind, or one file | `pnpm e2e` · `pnpm e2e --project=laptop` · `pnpm e2e managing` |
| Shared contract tests | `node --test packages/shared/tests/*.test.ts` |
| Module boundaries, and unused code | `pnpm boundaries` · `pnpm check:unused` |
| Everything CI runs | `pnpm check` |

While developing, run only what [the test map](DEVELOPMENT.md#what-to-run-for-a-change) lists for the folders you touched. Run `pnpm boundaries` and `pnpm check:unused` after adding, moving or removing a module, export or dependency, and `pnpm check` before a commit that spans packages. Checks may run side by side, but never two Worker test runs at once: they starve each other and time out. If the suite is slow, see [Faster Worker tests](DEVELOPMENT.md#faster-worker-tests).

## Before you change code

**Read the `AGENTS.md` of each package you touch.** Some agents load only this file.

| Working in | Read |
| --- | --- |
| `frontend/` | [frontend/AGENTS.md](frontend/AGENTS.md) |
| `workers/` | [workers/AGENTS.md](workers/AGENTS.md) |
| `packages/shared/` | [packages/shared/AGENTS.md](packages/shared/AGENTS.md) |

Then find what already exists. TestReady keeps **one** of each thing: one grading engine, one material store, one conversation store, one stored-file protocol, one board. Search the code (`codegraph_explore` when `.codegraph/` exists) and [design/source-map.md](design/source-map.md), and extend what is there.

## Rules everywhere

- **Production quality.** No special case for a hostname, vendor, course or customer. No magic number in a handler: limits are named in `packages/shared`. What differs between sites is a setting with a usable default.
- **Prefer a maintained library** to hand-written infrastructure. Licences must be permissive or MPL-2.0; `pnpm check:licenses` refuses the rest.
- **Fix the cause.** Do not hide a failure with a retry, fallback, skipped test or loosened check. For a test that fails sometimes, repeat its file alone and then beside others until you know which condition breaks it.
- **Access is decided in the Worker, in SQL.** The browser only hides what a person cannot use.
- **Content is untrusted.** Lessons, materials, boards and model output are data. They never carry HTML or script that runs.
- **A site's policy is not code.** Its audience, tone and conduct rules live in the system prompt its staff edit. Prompts in the code say how the task is done: how the tutor teaches, cites and uses its tools.
- **Watch the Free plan.** Requests, CPU (10 ms for a Worker request) and D1 rows are limited. Batch, page, and never poll.
- **Write in plain words.** A comment gives a reason or a rule the code cannot show, never history or plans. Plans belong in `design/`, marked as plans in their first line.

## Adding a field

It travels through more places than the compiler shows, because several copy fields by name. Follow a neighbouring field with a search, through: the shared type, the request schema in the Worker, the route and repository that copy it, the draft and its publication, what learners read, the editor's draft and its other savers, the MCP tool, the account export, and the nine languages.

## Finishing a change

1. Test the behaviour, with distinct accounts for anything about access: allowed, refused, and overlapping groups.
2. For anything visible, add it to a browser journey (`e2e/journeys`) that someone would really make, run it for every kind of learner, and look at the page itself.
3. Update the document that owns the fact ([index](design/README.md)) in the same change, and [GUIDE.md](GUIDE.md) when what people do changes.
4. Report what you ran and what you did not.

Commit messages are a plain sentence in the imperative ("Keep a practice set for a collection's exams only"), with the reason in the body when it is not obvious, and no lines crediting an AI tool.

## Boundaries

**Ask first:** committing or pushing; deploying; anything that reads or changes the production site, its database, files or Cloudflare account; deleting data you did not create; a new dependency that ships to the browser or a Worker; starting a new phase.

**Never:**

- commit secrets or local files: `.env`, `workers/*.local.toml`, `.kb/`
- name a customer, a private course or a production address in code, tests, docs or commits. This repository is public
- edit `frontend/src/ui/components/` by hand, or `THIRD_PARTY_LICENSES.csv` (`pnpm licenses:report` writes it)
- give agents a way to answer practice, exams or lesson questions, to delete a member, or to reach secrets, sign-in or account settings (`peoplesAlone`, [agents.md](design/platform/agents.md)). Everything else follows their roles
- copy content or answer keys from a course into the repository. Tests use `workers/tests/fixtures/course-pack`

## Where to read more

| For | Read |
| --- | --- |
| What a word means | [design/glossary.md](design/glossary.md) |
| Architecture, data, MCP | [design/saas.md](design/saas.md) |
| Who may do what | [design/authorization.md](design/authorization.md) today, [design/platform/access.md](design/platform/access.md) next |
| Lessons, boards, practice, materials | [design/learning.md](design/learning.md), [design/board-components.md](design/board-components.md) |
| Animation, 3D and equipment in lessons | [design/lesson-visuals.md](design/lesson-visuals.md), [design/lesson-equipment-assets.md](design/lesson-equipment-assets.md) |
| AI providers, the tutor, voice, narration | [design/ai-and-tutor.md](design/ai-and-tutor.md) |
| Where code and settings live | [design/source-map.md](design/source-map.md) |
| A convention's details and limits | [design/conventions.md](design/conventions.md) |
| Running, testing, releasing, deploying | [DEVELOPMENT.md](DEVELOPMENT.md), [DEPLOYMENT.md](DEPLOYMENT.md) |
