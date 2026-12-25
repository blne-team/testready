# Workers

`src/site.ts` is the public Worker: assets, sign-in rate limits, and forwarding `/api/v1/*`. `src/app.ts` is the private application Worker: everything else. Rules for the whole repository are in [../AGENTS.md](../AGENTS.md), and the details behind these in [../design/conventions.md](../design/conventions.md).

## Modules

A module imports only those before it: `platform → access → ai → sign-in → catalog → tutor → learning → practice → tools → management → mcp → app`. `pnpm boundaries` enforces it. When a lower module needs something from a higher one, the higher one registers it (`tutorKind`), or the shared part moves down.

## A route

```ts
route('GET', '/lectures/:id/checks', 'learning.author', read, async c => {
  const pages = await sources(c).lessonPages(param(c, 'id'), positionCursor(c.req.query('cursor')) ?? beforeFirstPage)
  return pages ? c.json({ revision: pages.revision, problems: lessonProblems(pages), nextCursor: pages.nextCursor } satisfies LessonChecks) : notFound(c)
})
```

- Declare access through `hostedRoute`: a manager permission, a learner operation, or `public`, `session`, `owner`, `workspace`, `learning.author`. Those are routes not moved yet, which admit no agent. A route of an organization (`organizationRoute`) admits one as far as its roles and its person's both go, and never where it needs `member` or what stays with people (`peoplesAlone`).
- Read input once, at the route: a strict zod schema through `parsed`, and `idParam`, `numberParam` or `keysetCursor` for the rest. Do not check it again below.
- Type the answer with `satisfies` and a shared contract.
- Answer errors with `fail(c, code, status)`. A new code goes in `hostedErrorCodes`, with its message in `codeMessages` (`frontend/src/app/useRequestTask.ts`).
- What a person may not see answers `not_found`, not a hint that it exists.

## Data

- A repository filters reads and conditions writes with the shared predicates: `platform/access-sql.ts`, `platform/learning-visibility.ts` for what a learner may study, and `boardAccess` in `learning/boards.ts`. A check in TypeScript followed by an unconditional write is a bug.
- Writes that belong together go in one D1 `batch()`, guarded by the revision the caller read. Audited changes add `auditStatement` to the same batch.
- Bound every read by a named limit. A list that can grow takes `cursor`, answers `nextCursor`, reads `size + 1` rows and splits them with `pageOf`. Only a short "latest few" goes without a cursor.
- Content that grows is rows, not one JSON value.
- Ids are UUIDv7 from `newId()`. Validate them with `uuidPattern`.
- `schema.sql` is all a new database starts from. Edit it in place; there is no migration runner. Until a phase starts a new database, a column or table you add also needs its SQL for deployed sites ([how](../DEPLOYMENT.md#update-an-existing-environment)), so say so when you report. It checks structure only; code lists and limits are checked at the route. D1 differs from SQLite (at most 100 parameters a statement, 5 parts in a combined query, 10 levels of cascade), so test on its engine.
- A question's key reaches a learner or a tutor only through `answerKeyFor`. All grading goes through `gradeResponse`.

## Files, AI and time

- Store a file only through `platform/stored-objects.ts`: a fresh immutable key, the bytes, then the claim in the batch that uses them.
- Call a model only through `ai/`: `learnerModel` applies the site's system prompt and the daily allowance, and `withinAiBurst` the burst limit. Provider requests go to approved endpoints, refuse redirects, and never log keys or content.
- Check access again before a slow result is recorded or released.
- A request on the Free plan has 10 ms of CPU and 50 subrequests. Work that can outgrow that happens in rounds the caller repeats. `cpu-budget.test.ts` holds the heavy paths to it.

## Tests

Integration tests run both Workers in workerd against real D1 (`tests/*.test.ts`); pure functions are tested in Node (`tests/unit/`). A file's tests share one database: load the schema once, let each test make its own records, and never depend on another test. Call the API as a client does, through the helpers in `tests/helpers/`. Assert the refusal as well as the success.

## Phase 1 of the redesign

It has started, on a branch. `schema.sql` is the new schema, so an area works only once it has moved. Its tests wait in `waiting` in `vitest.config.ts` until then, and the phase is done when that list is empty.

To move an area, change it where it is:

- Start from its pages: [pages.md](../design/platform/pages.md) says what each must read and save, and the rules every call keeps.
- Routes of an organization use `organizationRoute(method, path, permission, where, handler)` and those of an account or operators `platformRoute` (`access/routes.ts`). The organization comes from the address.
- A route whose resource is only known from its body, such as a new record's collection, is `guarded`: the statement decides, and `unsaved(c, permission, resource)` says why nothing was saved.
- To create something that can hold access, insert its row in `resources` first, under `allowed`, and its record `WHERE changes() = 1`.
- A repository extends `ScopedRepository`: every statement begins with the organization as `?1` and the session as `?2`, and is never told who the member is. Reads filter and writes guard with `allowed(permission, resource)`. Nothing but `access/` reads the access tables to decide.
- Every tenant table and statement carries `organization_id`. `isolation.test.ts` checks every table and calls every route as another organization's owner.
- Ask whether a write happened with `RETURNING` and its rows. D1's `meta.changes` also counts what triggers and cascades change.
- Bring the area's tests off the waiting list, on `tests/helpers/organizations.ts`, and delete the old predicates with their last use.

The design is in [access](../design/platform/access.md), [organizations](../design/platform/organizations.md) and [models](../design/models/README.md).
