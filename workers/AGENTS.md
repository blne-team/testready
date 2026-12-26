# Workers

`src/site.ts` is the public Worker: assets, sign-in rate limits, and forwarding `/api/v1/*`. `src/app.ts` is the private application Worker: everything else. Rules for the whole repository are in [../AGENTS.md](../AGENTS.md), and the details behind these in [../design/conventions.md](../design/conventions.md).

## Modules

A module imports only those before it: `platform → access → ai → sign-in → catalog → teaching → learning → practice → management → mcp → assistant → export → app`. `pnpm boundaries` enforces it. When a lower module needs something from a higher one, the shared part moves down. Inside a module each concern has a folder ([source map](../design/source-map.md#workers-workerssrc)): put a new file with its concern, and split a folder that comes to hold several.

## A route

```ts
route('GET', '/groups/:id/members', 'groups.members.read', group, async c =>
  c.json(await groups(c).members(idParam(c, 'id'), idCursor(c.req.query('cursor')) ?? '') satisfies ItemPage<GroupMember>))
```

- Declare access where the route is made: `organizationRoute(method, path, permission, where, handler)` for an organization, whose address names it, and `platformRoute` for accounts and operators (`access/routes.ts`). An organization's route admits an agent as far as its roles and its person's both go, and never where it needs `member`, `records` (a person's own, theirs to take away even while suspended) or what stays with people (`peoplesAlone`).
- A route whose resource is only known from its body, such as a new record's collection, is `guarded`: the statement decides, and `unsaved(c, permission, resource)` says why nothing was saved.
- Read input once, at the route: a strict zod schema through `parsed`, and `idParam`, `numberParam` or `keysetCursor` for the rest. Do not check it again below.
- Type the answer with `satisfies` and a shared contract.
- Answer errors with `fail(c, code, status)`. A new code goes in `hostedErrorCodes`, with its message in `codeMessages` (`frontend/src/app/requests/useRequestTask.ts`).
- What a person may not see answers `not_found`, not a hint that it exists.

## Data

- A repository extends `ScopedRepository`: every statement begins with the organization as `?1` and the session as `?2`, and is never told who the member is. Reads filter and writes guard with `allowed(permission, resource)` (`access/sql/rule.ts`), and what opens in a learning is in `access/sql/conditions.ts`. Nothing but `access/` reads the access tables to decide. A check in TypeScript followed by an unconditional write is a bug.
- Every tenant table and statement carries `organization_id`. `isolation.test.ts` checks every table and calls every route as another organization's owner.
- To create something that can hold access, insert its row in `resources` first, under `allowed`, and its record `WHERE changes() = 1`.
- Ask whether a write happened with `RETURNING` and its rows. D1's `meta.changes` also counts what triggers and cascades change.
- Writes that belong together go in one D1 `batch()`, guarded by the revision the caller read. A later statement follows the one that decided by `changes()`, or by the `write_token` that one wrote, and never by the revision it would have reached: another request may have reached it. Audited changes add `this.audit(…)` to the same batch.
- Bound every read by a named limit. A list that can grow takes `cursor`, answers `nextCursor`, reads `size + 1` rows and splits them with `pageOf`. Only a short "latest few" goes without a cursor.
- Count the rows a statement reads, not those it answers: the Free plan has 5 million a day for the whole site. D1 keeps no statistics, so SQLite may read a whole organization though a better index exists. In a condition asked for each row of a large table, look at `EXPLAIN QUERY PLAN`, name the index (`INDEXED BY`) where it is not taken, and test it with `rowsRead`.
- Content that grows is rows, not one JSON value.
- Ids are UUIDv7 from `newId()`. Validate them with `uuidPattern`.
- `schema.sql` is all a new database starts from. Edit it in place; there is no migration runner. Until a phase starts a new database, a column or table you add also needs its SQL for deployed sites ([how](../DEPLOYMENT.md#update-an-existing-environment)), so say so when you report. It checks structure only; code lists and limits are checked at the route. D1 differs from SQLite (at most 100 parameters a statement, 5 parts in a combined query, 10 levels of cascade), so test on its engine.
- A question's key reaches a learner or a tutor only through `keyShown` (`catalog/questions/attempts.ts`). All grading goes through `gradeResponse`.

## Files, AI and time

- Store a file only through `platform/storage/stored-objects.ts`: a fresh immutable key, the bytes, then the claim in the batch that uses them.
- Call a model only through `ai/`: `learnerModel` applies the site's system prompt and the daily allowance, and `withinAiBurst` the burst limit. Provider requests go to approved endpoints, refuse redirects, and never log keys or content.
- Check access again before a slow result is recorded or released.
- A request on the Free plan has 10 ms of CPU and 50 subrequests. Work that can outgrow that happens in rounds the caller repeats. `cpu-budget.test.ts` holds the heavy paths to it.

## Tests

Integration tests run both Workers in workerd against real D1 (`tests/*.test.ts`); pure functions are tested in Node (`tests/unit/`). A file's tests share one database: load the schema once, let each test make its own records, and never depend on another test. Call the API as a client does, through the helpers in `tests/helpers/`. Assert the refusal as well as the success.

The CPU budget (`cpu-budget.test.ts`) runs last and alone, since its clock goes on while other tests hold the processor.

## Boards

They are the last part of phase 1. Their tables are in `schema.sql`; their code comes with [live boards](../design/platform/board-rooms.md). The design of the rest is in [access](../design/platform/access.md), [organizations](../design/platform/organizations.md) and [models](../design/models/README.md).
