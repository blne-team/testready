# Develop TestReady

This guide covers running TestReady on your machine, working with a full course, testing and customizing the site.
[AGENTS.md](AGENTS.md) has the rules every change follows, [design/source-map.md](design/source-map.md) shows where things are, and [CONTRIBUTING.md](CONTRIBUTING.md) how to submit
changes.

## Run the local preview

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm preview:local
```

The command prints a one-time link for each person of the sample organization: Olivia, who owns it and operates the
platform, Amira, its administrator, and Lea, who learns. To see the site as anyone else does, such as an author, sign in as
Amira, invite them under **Manage → People** and give them a role. Open a link to create that person's passkey (your device,
browser or password manager stores it). After that, **Sign in** offers the passkeys and signs you in as the person you
choose. Sign out to switch.

In a dev container, forward port 8790 to the same port on your machine and use the localhost URL, which browsers accept
for passkeys.

### Live reload

Run `pnpm dev:local` instead for live frontend updates with the same sign-in. Vite watches frontend changes and updates
the browser while the preview Worker and its in-memory data keep running. Restart the command to apply Worker or
database schema changes. Both commands use port 8790, so stop one with Ctrl+C before starting the other.

### Preview data

Both commands run the preview Workers against an in-memory D1 database and set the site up through its own API, as its
people would: the operator creates the organization, invites its administrator and loads the sample course, and the
administrator invites the learner. The course ([workers/tests/fixtures/course-pack](workers/tests/fixtures/course-pack))
has two practice sets, a study guide, an exam, and a learning of five lessons in different fields. Restarting clears your changes.

`--persist <dir>` keeps the database and stored files in `dir` between runs, and prints the one-time links again until
each person has a passkey.

### AI in the preview

Sign in as the preview owner and open **Manage → AI**. The preview accepts any HTTPS endpoint
by default (set `AI_ALLOWED_ENDPOINTS` in the root `.env` to restrict it, as a deployment does). **Connect a model**
asks for a key, and speech, transcription and images are turned on with one. The preview seals the keys with a key of its own, kept with `--persist` so a persisted site's keys still open.

### An agent in the preview

Both commands accept agents. For Claude Code, run
`claude mcp add --transport http testready-local http://localhost:8790/api/v1/mcp`, then `/mcp` to sign in. The page that
opens needs someone with a passkey, so open one of the printed links first. The agent's `view_page` draws with a browser
that the Workers runtime downloads the first time. In a container, Chrome's sandbox usually cannot start: set `CI=1` for the
command, which runs that browser without it. It only opens the preview's own pages.

### Sign-in providers in the preview

Until you add a provider, the preview offers passkeys only. To try Google or Microsoft sign-in, register a client with
the redirect URI `http://localhost:8790/api/v1/auth/provider/callback` and add it as the preview owner under **Site →
Sign-in** ([Sign-in with Google or Microsoft](DEPLOYMENT.md#sign-in-with-google-or-microsoft)).

## Develop with a course pack

To work with a full course, keep a course pack in a folder of its own outside the repository's tracked files, and pass
the folder to either command:

```sh
pnpm preview:local --course <dir>
pnpm dev:local --course <dir>
```

A course pack holds one collection:

- `index.ts` exports `coursePack`: the collection, its practice sets, materials and exams, in the shape
  [course-pack.ts](workers/scripts/course-pack.ts) defines.
- `learning.json` holds its learning: modules and lectures, each with its whole lesson.

The pack is loaded through the calls the site itself makes, so it passes every check an author's work does. Its
materials carry their text, not their original files, and its lessons cannot show stored images. Deployments never load
a course pack.

## Test

| Check | Command |
| --- | --- |
| Worker tests (unit tests in Node, and Worker/D1 integration tests), all of them or the files named; `--project unit` or `--project workers` runs one project | `pnpm --dir workers test [tests/<file>.test.ts \| tests/unit/<file>.test.ts ...]` |
| Worker type check | `pnpm --dir workers typecheck` |
| Frontend type check | `pnpm --dir frontend run type-check` |
| Design-system guard | `pnpm --dir frontend run lint` |
| Frontend tests (`frontend/tests/*.test.mjs`) | `pnpm --dir frontend run test` |
| Shared contract tests and their type check | `node --test packages/shared/tests/*.test.ts`, `pnpm --filter @testready/shared run typecheck` |
| Journeys in a real browser, for every kind of learner, one kind (`--project`) or one file | `pnpm e2e [--project=laptop] [managing]`, and `pnpm e2e:typecheck` |
| Module boundaries (Worker layers, separate frontend features, no cycles) | `pnpm boundaries` |
| Unused files, exports and dependencies in every package; with `--production`, code only tests use | `pnpm check:unused` |
| Third-party licences match the dependencies (regenerate with `pnpm licenses:report`), and each is on the allowlist (permissive licences and MPL-2.0; no GPL, AGPL, LGPL or other strong or network copyleft licence) | `pnpm check:licenses` |

`pnpm check` runs all of these and the type-checked frontend build. GitHub Actions runs it on every push to `main` and
every pull request ([checks.yml](.github/workflows/checks.yml)), and `scripts/deploy-cf.sh` runs it before it deploys.

The Worker integration tests (every Worker test outside `tests/unit/`) run both Workers in workerd against a fresh D1
database per test file; the unit tests in `tests/unit/` test pure functions in Node, without the Workers, their storage or
the network doubles. A test makes its own organization and people (`workers/tests/helpers/organizations.ts`), signed in with
sessions it creates directly; tests about sign-in itself go through the passkey ceremony with a software authenticator.
The CPU budget runs last and alone, since its clock goes on while other tests hold the processor.

### Browser journeys

`e2e/` holds whole journeys through the built site, against both Workers and a database of their own on port 8791, so a
preview can stay open beside them. They need Chrome. Each journey runs for five learners who differ in screen, pointer,
language, direction, theme, motion and magnification (`playwright.config.ts`).

- A test makes its own people with `arrive`: a real invitation, accepted with a passkey. It never relies on another test's.
- It finds controls by the words that learner reads (`words`), so it also proves the translation.
- `audit` checks a page where the journey stops: language, direction, no sideways scroll, and WCAG 2.2 AA as far as a
  machine can tell. Every test also fails on an uncaught error, a console warning or a request refused unexpectedly.
- A journey is something a person would do from beginning to end. A single rule belongs in a Worker test.

A failed run leaves a trace, a picture and a report in `e2e/.results`.
Their site keeps its database in `TMPDIR` too: where that disk is slow to flush, journeys run past their limits, so point
it at a faster one ([Faster Worker tests](#faster-worker-tests)).

### What to run for a change

Run only the checks for the folders a change touches; run the whole suite at milestones, before a commit that spans
layers, and in CI. A change to a route also needs the tests of the pages that call it, and a type change in the shared
contracts needs both apps' type checks.

| Source | Tests and checks |
| --- | --- |
| `workers/src/platform` | `security`, `isolation`, `stored-files`; `quotas.ts` and `group-settings.ts` also `settings`, `own-materials`, `ai-profiles`; `lesson-pages.ts` also `study`, `authoring`, `lecture-narration`, `cpu-budget`; `stored-objects.ts` also `question-images`, `materials`, `own-materials`; `http.ts` and `request.ts` serve every route: the whole suite |
| `workers/src/access`, `packages/shared/src/access/permissions.ts`, `roles.ts` | `access-rule`, `opening`, `courses`, `study`, `members`, `groups-and-roles`, `isolation`, `mcp` (`agents.ts`); shared `permissions`; browser journey `managing` |
| `workers/src/ai`, `packages/shared/src/settings/hosted-ai.ts` | `ai-profiles`, `ai-capabilities`, `media-queue` (concurrency and failure in workerd), `lecture-narration`, `materials`, `practice`; shared `hostedAiEndpoint` |
| `workers/src/sign-in` | `sign-in`, `members`, `security`, `isolation` |
| `workers/src/catalog` | `courses`, `practice`, `exams`, `mistakes`, `study`, `question-images`, `materials`, `material-search`, `own-materials`, `course-pack`, `unit/material-query`; `material-text.ts` also `cpu-budget` |
| `workers/src/teaching`, `tutor-skills/` | `skills`, `unit/skill-files` (loads every `SKILL.md`), `assistant`; the [cases with a real model](tutor-skills/README.md#evaluate-changes-in-the-repository) |
| `workers/src/learning` | `study`, `courses`, `authoring`, `mistakes`, `lecture-narration`, `own-materials`, `stored-files`, `unit/narration-clips`, `mcp`; `authoring/input.ts` also `cpu-budget` |
| `workers/src/practice` | `practice`, `exams`, `mistakes`, `courses`, `study`, `question-images`, `isolation` |
| `workers/src/management` | `members`, `groups-and-roles`, `opening`, `settings`, `content`, `materials`, `exams`, `isolation` |
| `workers/src/mcp` | `mcp`, `assistant`, `security`, `unit/guide`; browser journey `connecting` |
| `workers/src/assistant`, `packages/shared/src/assistant/assistant.ts` | `assistant`, `unit/gives-away`, `unit/links`; browser journeys `assistant`, `teaching`; the [cases with a real model](tutor-skills/README.md#evaluate-changes-in-the-repository) after a change of `instructions.ts` |
| `workers/src/export` | `export` |
| `workers/src/app.ts`, `workers/src/site.ts` | `security`; every integration test passes through both |
| `workers/schema.sql` | the whole suite |
| `workers/scripts/course-pack.ts` | `course-pack`, and the local site, which loads one |
| `workers/scripts/operator-link.mjs`, `account-link.mjs`, `preview-local.mjs`, `frontend/scripts/preview-dev.mjs` | run the script (`pnpm preview:local` or `pnpm dev:local` for the preview) |
| `frontend/src/app`, `ui` | frontend type check, lint and tests; browser journeys `access`, `finding`, `keyboard`; `ui/documents/documentText.ts` and what it reads with also a DOCX, PDF and audio upload in the preview |
| `frontend/src/assistant` | frontend checks; Worker `assistant`; browser journeys `assistant`, `keyboard`, and look at a lecture with it open on a phone |
| `frontend/src/i18n` | frontend type check (every locale complete), frontend `plurals` |
| `frontend/src/features/account` | frontend checks, frontend `policies`; browser journeys `access`, `connecting`, `studying` (own data); Worker `sign-in`, `mcp`, `export` |
| `frontend/src/features/ai` | frontend checks; Worker `ai-profiles`, `ai-capabilities`, `skills`; the journey `ai`, whose model provider is `e2e/provider.ts` |
| `frontend/src/features/learning` | frontend checks and tests; Worker `study`, `courses`, `authoring`, `mistakes`, `lecture-narration`; browser journeys `studying`, `exploring`, `finding`, `reading`, `teaching` |
| `frontend/src/lesson` | frontend checks, frontend `lessonPlayback`, `boardItems`, `boardSnapshot`, `modelRaster`; browser journeys `studying`, `teaching`; a lecture on desktop and phone in the preview |
| `frontend/src/features/people` | frontend checks; browser journeys `managing`, `access`, `asking`; Worker `members`, `groups-and-roles`, `opening` |
| `frontend/src/features/practice` | frontend checks, frontend `requests` (starting, answering, conflicts); browser journeys `practising`, `keyboard`; Worker `practice`, `exams`, `mistakes` |
| `frontend/src/features/settings` | frontend checks; Worker `settings`; the journey `setting-up` |
| `frontend/src/features/teach` | frontend checks, frontend `materialSave`; Worker `content`, `materials`, `exams`; browser journey `teaching` |
| `packages/shared/src/board/`, `lesson/` | every shared test; frontend `lessonPlayback`, `boardItems`, `boardSnapshot`; Worker `authoring`, `study`, `course-pack`; the frontend build (mathjs only in the chunks that validate or draw objects) |
| `packages/shared/src/content/material.ts`, `speech-clip.ts` | shared `material`; frontend `outlineSections`, `documentText`, `materialText`; Worker `materials`, `own-materials` |
| `packages/shared/src/questions/item.ts`, `draft-question.ts`, `question.ts` | shared `item`, `practiceSetFile`, `lesson`; Worker `practice`, `exams`, `study`, `mistakes`, `course-pack` |
| `packages/shared/src/base/errors.ts` | shared `hostedErrorCodes` |
| `packages/shared/src/base/ids.ts`, `limits.ts`, `batches.ts` | shared `ids`, `batches`, `practiceSetFile`, `lesson`; Worker `cpu-budget`, `materials`, `content` |
| `packages/shared/src/assistant/speech-text.ts` | shared `speech-text`; Worker `unit/narration-clips`, `lecture-narration` |
| `packages/shared/src/settings/quotas.ts`, `settings.ts` | Worker `settings`, `own-materials`, `authoring` |
| other `packages/shared/src` files | both apps' type checks, and the Worker tests of their domain (for example `agents.ts` → `mcp`; `accounts.ts` → `sign-in`; `member-export.ts` → `export`) |

Test files are in `workers/tests/<name>.test.ts` (integration), `workers/tests/unit/<name>.test.ts` (unit),
`packages/shared/tests/<name>.test.ts` and `frontend/tests/<name>.test.mjs`. After moving, adding or
removing modules, exports or dependencies, also run `pnpm boundaries` and `pnpm check:unused`.

### Faster Worker tests

The Worker tests keep each test runtime's local D1 and R2 files in the system temporary folder (`TMPDIR`). On a machine
where that disk is slow to flush (as in some dev containers), point `TMPDIR` at a RAM disk (a `tmpfs` mount) of a few
GB, as in `TMPDIR=<mount> pnpm --dir workers test`; the suite then runs several times faster (measured: 20 database
writes took 624 ms on disk and 3 ms in memory).

## Release a version

Versions are Git tags such as `v0.2.0`. To release one, tag the commit on `main` and push the tag:

```sh
git tag v0.2.0
git push origin v0.2.0
```

[release.yml](.github/workflows/release.yml) runs the checks on the tagged commit, then publishes a GitHub Release that
lists the commits since the previous version tag. Releasing doesn't deploy: deploy the tagged commit with
`scripts/deploy-cf.sh` as [DEPLOYMENT.md](DEPLOYMENT.md#update-an-existing-environment) describes.

## Customize

| Change | Where |
| --- | --- |
| App name and logo path | [product.ts](frontend/src/app/shell/product.ts) |
| Logo source | [testready.svg](assets/brand/testready.svg); update the browser logo and favicons in [frontend/public](frontend/public) |
| Interface text, one module per language | [i18n](frontend/src/i18n) |
| Privacy policy and terms, one folder per language | [policies](frontend/src/features/account/policies) |
| The sample course pack the local preview seeds | [course-pack](workers/tests/fixtures/course-pack) |
| Example tutor skills the local preview imports | [tutor-skills](tutor-skills) |
| Languages offered to visitors, the default language and the content language | An organization's **Manage → Settings → Languages** |
| The largest upload and the default quotas | An organization's **Manage → Settings → Limits** |

To change a label, edit its key in every language module under `frontend/src/i18n`. English (`en.ts`) defines the keys,
and each other module is typed `Messages`, so the type check fails until every language translates a new or renamed key.
Messages use [vue-i18n's syntax](https://vue-i18n.intlify.dev/guide/essentials/syntax): keep placeholders such as
`{name}` in translated values, write `@:{'appName'}` for the product name, and a literal `@`, `{`, `}` or `|` as
`{'@'}`, `{'{'}` and so on. A message that takes a count lists one branch per plural category of its language, separated
by ` | ` in the order zero, one, two, few, many, other (English `one | other`, Russian `one | few | many | other`,
Arabic all six, Chinese, Japanese and Korean a single branch); `{n}` is the count. The English text decides which
messages take a count, and the type check makes callers pass it. The policies are translated for every language too, and
listed in the folder's `index.ts`. Review the policy templates for your deployment.

Edit these files and rebuild to ship the changes.
